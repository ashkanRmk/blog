import type { APIRoute } from "astro";
import { withBookingLock } from "@lib/server/booking-lock";
import type { BookingRecord } from "@lib/server/booking-types";
import { finalizePaidBooking, logPayment, releaseHeldSlots } from "@lib/server/bookings";
import { pbGetOne, pbUpdate } from "@lib/server/pocketbase";
import { usesConsultGateway } from "@lib/server/consult-payment";
import { verifyPayment } from "@lib/server/zibal";

export const GET: APIRoute = async ({ url, redirect }) => {
  const trackId = url.searchParams.get("trackId")?.trim() ?? "";
  const success = url.searchParams.get("success")?.trim() ?? "";
  const orderId = url.searchParams.get("orderId")?.trim() ?? "";
  const gatewayStatus = url.searchParams.get("status")?.trim() ?? "";

  if (!orderId || !/^[a-z0-9]{10,32}$/i.test(orderId)) {
    return redirect("/booking/result", 302);
  }

  let booking: BookingRecord;
  try {
    booking = await pbGetOne<BookingRecord>("bookings", orderId);
  } catch (error) {
    console.error(`Payment callback for unknown booking ${orderId}:`, error);
    return redirect("/booking/result", 302);
  }

  const resultUrl = `/booking/result?order=${encodeURIComponent(booking.id)}`;

  try {
    await logPayment(booking.id, "callback", { trackId, success, status: gatewayStatus });

    await withBookingLock(booking.id, async () => {
      // Everything below works on a fresh read taken inside the lock, so a
      // concurrent sweep/inquiry/second-callback cannot act on stale state.
      const fresh = await pbGetOne<BookingRecord>("bookings", booking.id);

      // Double callback / refresh after a completed payment.
      if (fresh.status === "paid") {
        return;
      }

      // Fail closed: the callback is unauthenticated, so nothing is allowed to
      // mutate state unless the caller presents the exact trackId this booking
      // was registered with at the gateway.
      if (usesConsultGateway(fresh.zibal_track_id) || !fresh.zibal_track_id || !trackId || trackId !== fresh.zibal_track_id) {
        console.error(`Track id mismatch for booking ${fresh.id}: got "${trackId}"`);
        return;
      }

      const markFailed = async () => {
        await releaseHeldSlots(fresh.id);
        if (fresh.status === "pending") {
          await pbUpdate("bookings", fresh.id, { status: "failed" });
        }
      };

      if (success !== "1") {
        await markFailed();
        return;
      }

      const verification = await verifyPayment(trackId, fresh);
      await logPayment(fresh.id, "verify", verification.raw);

      if (!verification.ok) {
        await markFailed();
        return;
      }

      if (verification.amountRial !== null && verification.amountRial !== fresh.amount_toman * 10) {
        console.error(
          `Amount mismatch for booking ${fresh.id}: verify returned ${verification.amountRial}, expected ${fresh.amount_toman * 10}`
        );
        await logPayment(fresh.id, "verify", {
          flag: "amount_mismatch",
          expectedRial: fresh.amount_toman * 10,
          receivedRial: verification.amountRial,
        });
        await markFailed();
        return;
      }

      await finalizePaidBooking(fresh, verification.refNumber);
    });

    return redirect(resultUrl, 302);
  } catch (error) {
    // The result page reads the booking's current state from PocketBase, so
    // even if finalization died halfway the user lands on an accurate status.
    console.error(`Payment callback processing failed for booking ${booking.id}:`, error);
    return redirect(resultUrl, 302);
  }
};
