import type { APIRoute } from "astro";
import { withBookingLock } from "@lib/server/booking-lock";
import { getDirectPayment, validCode, validTrack } from "@lib/server/direct-payments";
import { pbUpdate } from "@lib/server/pocketbase";
import { toPbDate } from "@lib/server/tehran-time";
import { verifyPayment } from "@lib/server/zibal";

export const GET: APIRoute = async ({ url, redirect }) => {
  const code = url.searchParams.get("orderId") ?? "";
  const track = url.searchParams.get("trackId") ?? "";
  if (!validCode(code) || !validTrack(track)) return redirect("/pay/fail", 303);
  const result = (kind: "success" | "fail") => redirect(`/pay/${kind}?code=${encodeURIComponent(code)}`, 303);
  try {
    return await withBookingLock(`pay:${code}`, async () => {
      const payment = await getDirectPayment(code);
      if (!payment || payment.zibal_track_id !== track) return redirect("/pay/fail", 303);
      if (payment.status === "paid") return result("success");
      if (url.searchParams.get("success") !== "1") {
        // A cancellation hint cannot permanently block a later verified payment.
        return result("fail");
      }
      const verified = await verifyPayment(track, payment);
      if (!verified.ok || verified.amountRial !== payment.amount_toman * 10) return result("fail");
      await pbUpdate("direct_payments", code, {
        status: "paid", paid_at: toPbDate(new Date()), zibal_ref_number: verified.refNumber ?? "",
      });
      return result("success");
    });
  } catch {
    return result("fail");
  }
};
