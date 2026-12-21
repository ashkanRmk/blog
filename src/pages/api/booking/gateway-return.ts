import type { APIRoute } from "astro";
import { withBookingLock } from "@lib/server/booking-lock";
import type { BookingRecord } from "@lib/server/booking-types";
import { reconcileConsultBooking } from "@lib/server/bookings";
import { CONSULT_PAYMENT_COOKIE, usesConsultGateway, validConsultOrder } from "@lib/server/consult-payment";
import { pbGetOne } from "@lib/server/pocketbase";

const redirect = (location: string) => new Response(null, {
  status: 303, headers: { location, "cache-control": "no-store", "referrer-policy": "no-referrer" },
});

export const GET: APIRoute = async ({ cookies }) => {
  const id = cookies.get(CONSULT_PAYMENT_COOKIE)?.value;
  if (!validConsultOrder(id)) return redirect("/consult/book");

  let booking: BookingRecord;
  try {
    booking = await pbGetOne<BookingRecord>("bookings", id);
  } catch {
    return redirect("/consult/book");
  }
  if (!usesConsultGateway(booking.zibal_track_id)) return redirect("/consult/book");
  try {
    await withBookingLock(id, async () => {
      const current = await pbGetOne<BookingRecord>("bookings", id);
      await reconcileConsultBooking(current);
    });
  } catch {
    // The signed webhook can retry independently; the result page shows the current state.
    console.error("Consultation payment could not be verified on return");
  }
  return redirect("/booking/result?order=" + encodeURIComponent(id));
};
