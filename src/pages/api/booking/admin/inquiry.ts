import type { APIRoute } from "astro";
import { ADMIN_COOKIE_NAME, verifyAdminCookie } from "@lib/server/admin-auth";
import { withBookingLock } from "@lib/server/booking-lock";
import type { BookingRecord } from "@lib/server/booking-types";
import { reconcileExpiredBooking } from "@lib/server/bookings";
import { pbGetOne } from "@lib/server/pocketbase";

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

export const POST: APIRoute = async ({ request, cookies }) => {
  if (!verifyAdminCookie(cookies.get(ADMIN_COOKIE_NAME)?.value)) {
    return json(401, { message: "دسترسی غیرمجاز." });
  }

  try {
    const body = (await request.json()) as { bookingId?: unknown };
    const bookingId = typeof body.bookingId === "string" ? body.bookingId : "";
    if (!bookingId) {
      return json(400, { message: "شناسه رزرو نامعتبر است." });
    }

    const booking = await pbGetOne<BookingRecord>("bookings", bookingId);
    if (!booking.zibal_track_id) {
      return json(400, { message: "این رزرو شناسه پرداخت ندارد." });
    }

    // Same reconciliation as the lazy sweep: consults Zibal, finalizes if paid,
    // releases only when the hold TTL has actually passed — so clicking the
    // button while a customer is still on the gateway cannot cancel their payment.
    const status = await withBookingLock(booking.id, () => reconcileExpiredBooking(booking.id));

    if (status === "pending") {
      return json(200, {
        status,
        message: "پرداخت هنوز تایید نشده و مهلت رزرو هم تمام نشده؛ کمی بعد دوباره استعلام کنید.",
      });
    }

    return json(200, { status });
  } catch (error) {
    console.error("Payment inquiry failed:", error);
    return json(500, { message: "استعلام پرداخت ناموفق بود." });
  }
};
