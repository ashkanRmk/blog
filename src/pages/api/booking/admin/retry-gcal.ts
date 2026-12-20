import type { APIRoute } from "astro";
import { ADMIN_COOKIE_NAME, verifyAdminCookie } from "@lib/server/admin-auth";
import { withBookingLock } from "@lib/server/booking-lock";
import type { BookingRecord, BookingSlotRecord } from "@lib/server/booking-types";
import { createCalendarEventForSlot } from "@lib/server/bookings";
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
    const body = (await request.json()) as { slotId?: unknown };
    const slotId = typeof body.slotId === "string" ? body.slotId : "";
    if (!slotId) {
      return json(400, { message: "شناسه جلسه نامعتبر است." });
    }

    const slot = await pbGetOne<BookingSlotRecord>("booking_slots", slotId);
    const booking = await pbGetOne<BookingRecord>("bookings", slot.booking);

    if (booking.status !== "paid" || slot.state !== "booked") {
      return json(400, { message: "فقط برای جلسه‌های پرداخت‌شده می‌شود رویداد تقویم ساخت." });
    }

    const ok = await withBookingLock(booking.id, () => createCalendarEventForSlot(booking, slot));
    if (!ok) {
      return json(502, { message: "ساخت رویداد Google Calendar ناموفق بود. لاگ سرور را ببینید." });
    }

    return json(200, { ok: true });
  } catch (error) {
    console.error("retry-gcal failed:", error);
    return json(500, { message: "خطای غیرمنتظره در ساخت رویداد تقویم." });
  }
};
