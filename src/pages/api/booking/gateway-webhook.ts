import type { APIRoute } from "astro";
import { withBookingLock } from "@lib/server/booking-lock";
import type { BookingRecord } from "@lib/server/booking-types";
import { reconcileConsultBooking } from "@lib/server/bookings";
import { authenticateConsultEvent, boundedConsultBody, consultPaymentId, ConsultPaymentMismatch, validConsultOrder } from "@lib/server/consult-payment";
import { pbGetOne } from "@lib/server/pocketbase";

const respond = (status: number) => new Response(null, { status, headers: { "cache-control": "no-store" } });

export const POST: APIRoute = async ({ request }) => {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return respond(415);

  try {
    const body = await boundedConsultBody(request);
    if (!body) return respond(413);
    if (!authenticateConsultEvent(body, request.headers.get("x-payment-signature"))) return respond(401);
    let event: { merchantOrderId?: unknown; paymentId?: unknown };
    try {
      event = JSON.parse(body.toString("utf8"));
    } catch {
      return respond(400);
    }
    const orderId = event?.merchantOrderId;
    const paymentId = event?.paymentId;
    if (!validConsultOrder(orderId) || typeof paymentId !== "string" || !/^[a-z0-9]{15}$/.test(paymentId)) return respond(400);
    await withBookingLock(orderId, async () => {
      const booking = await pbGetOne<BookingRecord>("bookings", orderId);
      if (consultPaymentId(booking.zibal_track_id) !== paymentId) throw new ConsultPaymentMismatch();
      await reconcileConsultBooking(booking);
    });
    return respond(204);
  } catch (error) {
    if (error instanceof ConsultPaymentMismatch) return respond(409);
    console.error("Consultation payment webhook did not complete");
    return respond(503);
  }
};
