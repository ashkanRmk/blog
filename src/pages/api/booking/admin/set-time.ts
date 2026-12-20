import type { APIRoute } from "astro";
import { ADMIN_COOKIE_NAME, verifyAdminCookie } from "@lib/server/admin-auth";
import { withBookingLock } from "@lib/server/booking-lock";
import type { BookingRecord, BookingSlotRecord } from "@lib/server/booking-types";
import { createCalendarEventForSlot, listBookingSlots } from "@lib/server/bookings";
import { PbRequestError, pbCreate, pbGetOne } from "@lib/server/pocketbase";
import { loadBookingConfig } from "@lib/server/slots";
import { parseHHmm, tehranWallToUtc, utcToTehranParts } from "@lib/server/tehran-time";

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

// Admin-only: pin a day and time onto a paid booking that has none yet (a جلسه
// فوری coordinated over Telegram, or a session whose slot was lost), then create
// its Google Calendar event so the client gets an invite with a Meet link.
//
// Unlike /api/booking/create this DELIBERATELY bypasses every availability rule
// — min lead hours, booking window, weekday/working-hour rules, and both the
// PocketBase and Google busy checks — because the owner has already agreed the
// time with the client out-of-band and may legitimately need a Friday at 03:00.
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!verifyAdminCookie(cookies.get(ADMIN_COOKIE_NAME)?.value)) {
    return json(401, { message: "دسترسی غیرمجاز." });
  }

  try {
    const body = (await request.json()) as { bookingId?: unknown; date?: unknown; time?: unknown };

    const bookingId = typeof body.bookingId === "string" ? body.bookingId : "";
    const dateText = typeof body.date === "string" ? body.date.trim() : "";
    const timeText = typeof body.time === "string" ? body.time.trim() : "";

    if (!bookingId) {
      return json(400, { message: "شناسه رزرو نامعتبر است." });
    }

    const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateText);
    const time = parseHHmm(timeText);
    if (!dateMatch || !time) {
      return json(400, { message: "روز یا ساعت انتخاب‌شده نامعتبر است." });
    }

    const year = Number(dateMatch[1]);
    const month = Number(dateMatch[2]);
    const day = Number(dateMatch[3]);
    const start = tehranWallToUtc(year, month, day, time.hour, time.minute);
    // Reject a date the calendar could never have produced (e.g. 2026-02-31,
    // which Date.UTC silently rolls over into March) by checking the round trip.
    const roundTrip = Number.isNaN(start.getTime()) ? null : utcToTehranParts(start);
    if (!roundTrip || roundTrip.year !== year || roundTrip.month !== month || roundTrip.day !== day) {
      return json(400, { message: "روز انتخاب‌شده نامعتبر است." });
    }

    return await withBookingLock(bookingId, async () => {
      const booking = await pbGetOne<BookingRecord>("bookings", bookingId);

      if (booking.status !== "paid") {
        return json(400, { message: "فقط برای رزروهای پرداخت‌شده می‌شود زمان جلسه تعیین کرد." });
      }

      // Also what makes this a set-once action: an existing time must be changed
      // in Google Calendar by hand, so we never orphan an event here.
      const existing = await listBookingSlots(bookingId);
      if (existing.some((slot) => slot.state === "held" || slot.state === "booked" || slot.state === "conflict")) {
        return json(409, { message: "این جلسه از قبل زمان داره. صفحه رو رفرش کن." });
      }

      const config = await loadBookingConfig();
      const end = new Date(start.getTime() + config.session_duration_min * 60_000);

      let slot: BookingSlotRecord;
      try {
        slot = await pbCreate<BookingSlotRecord>("booking_slots", {
          booking: bookingId,
          start_utc: start.toISOString(),
          end_utc: end.toISOString(),
          state: "booked",
          gcal_status: "pending",
        });
      } catch (error) {
        // The partial unique index on booking_slots.start_utc (held/booked) is a
        // DB constraint we cannot bypass. It only trips on an *exact* start
        // match, so an overlapping-but-offset time is accepted on purpose.
        if (error instanceof PbRequestError && error.status === 400) {
          return json(409, {
            message: "این ساعت دقیقا با یه جلسه دیگه تداخل داره؛ یک دقیقه جابه‌جاش کن.",
          });
        }
        throw error;
      }

      const gcalOk = await createCalendarEventForSlot(booking, slot);

      // The slot itself is saved either way, so a Google hiccup must not read as
      // total failure — the card gets its «تلاش دوباره» button instead.
      return json(200, {
        ok: true,
        gcalOk,
        message: gcalOk
          ? undefined
          : "زمان جلسه ثبت شد، ولی ساخت رویداد Google Calendar ناموفق بود. با دکمه «تلاش دوباره» روی همون جلسه دوباره امتحان کن.",
      });
    });
  } catch (error) {
    console.error("set-time failed:", error);
    return json(500, { message: "خطای غیرمنتظره در تعیین زمان جلسه." });
  }
};
