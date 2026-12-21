import type { APIContext } from "astro";
import { withBookingLock } from "./booking-lock";
import { SESSION_TYPE_LABELS, type BookingRecord, type SessionTypeKey } from "@lib/server/booking-types";
import {
  SlotConflictError,
  holdSlots,
  finalizePaidBooking,
  logPayment,
  priceForType,
  releaseHeldSlots,
  sweepExpiredHolds,
} from "@lib/server/bookings";
import { freeBusy } from "@lib/server/google-calendar";
import { pbCreate, PbRequestError, pbUpdate } from "@lib/server/pocketbase";
import { rateLimit, requestIp } from "@lib/server/rate-limit";
import { isOnRuleGrid, loadActiveRules, loadBookingConfig, loadPbBusyIntervals, overlapsBusy } from "@lib/server/slots";
import { toPbDate } from "@lib/server/tehran-time";
import { requestPayment, siteUrl, startUrl } from "@lib/server/zibal";

import { CONSULT_PAYMENT_COOKIE, CONSULT_RETURN_PATH, consultGatewayEnabled, startConsultPayment } from "./consult-payment";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const EMAIL_ERROR = "لطفاً یک آدرس ایمیل معتبر وارد کنین. دعوت‌نامهٔ جلسه به همین ایمیل ارسال می‌شه.";

const SESSION_TYPES: SessionTypeKey[] = ["single", "immediate", "b2b"];

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function badRequest(message: string) {
  return json(400, { message });
}

type CreateBookingBody = {
  type?: unknown;
  slots?: unknown;
  full_name?: unknown;
  company_name?: unknown;
  email?: unknown;
  telegram_id?: unknown;
  description?: unknown;
};

function cleanText(value: unknown, maxLength: number): string {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

export async function createBooking(context: APIContext, complimentary = false) {
  const { request } = context;

  let clientIp = "unknown";
  try {
    clientIp = requestIp(request, context.clientAddress);
  } catch {
    clientIp = requestIp(request);
  }

  // Booking creation holds slots for the pending TTL, so keep unauthenticated
  // slot-squatting expensive: a handful of attempts per IP per window.
  if (!rateLimit(`booking-create:${clientIp}`, 8, 10 * 60_000)) {
    return new Response(JSON.stringify({ message: "تعداد درخواست‌ها زیاد است. لطفا چند دقیقه بعد دوباره تلاش کنین." }), {
      status: 429,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  }

  let body: CreateBookingBody;
  try {
    const input = await request.json();
    if (!input || typeof input !== "object" || Array.isArray(input)) return badRequest("درخواست نامعتبر است.");
    body = input as CreateBookingBody;
  } catch {
    return badRequest("درخواست نامعتبر است.");
  }

  const type = complimentary ? "single" : body.type as SessionTypeKey;
  if (!SESSION_TYPES.includes(type)) {
    return badRequest("نوع جلسه معتبر نیست.");
  }

  const fullName = cleanText(body.full_name, 120);
  const companyName = cleanText(body.company_name, 120);
  const email = cleanText(body.email, 200);
  const telegramRaw = cleanText(body.telegram_id, 64);
  const description = cleanText(body.description, 1500);

  if (type === "b2b") {
    if (!companyName) {
      return badRequest("لطفا نام شرکت یا کسب‌وکارتون رو وارد کنین.");
    }
  } else if (!fullName) {
    return badRequest("لطفا نام و نام خانوادگی رو وارد کنین.");
  }

  if (!email || !EMAIL_PATTERN.test(email)) {
    return json(400, { field: "email", message: EMAIL_ERROR });
  }

  // No format check on purpose: people paste usernames, t.me links or phone
  // numbers, and any of those is fine for reaching them.
  if (!telegramRaw) {
    return badRequest("لطفا آیدی تلگرامتون رو وارد کنین.");
  }
  const telegramId = telegramRaw;

  if (!description) {
    return badRequest("لطفا یه توضیح کوتاه درباره موضوع جلسه بنویسین.");
  }

  const slotInputs = Array.isArray(body.slots) ? body.slots : [];
  const slotTimes = new Set<number>();
  for (const value of slotInputs) {
    if (typeof value !== "string") {
      return badRequest("زمان انتخاب‌شده معتبر نیست.");
    }
    const time = new Date(value).getTime();
    if (Number.isNaN(time)) {
      return badRequest("زمان انتخاب‌شده معتبر نیست.");
    }
    slotTimes.add(time);
  }
  const slots = [...slotTimes].sort((a, b) => a - b).map((time) => new Date(time));

  if (type === "immediate") {
    if (slots.length !== 0) {
      return badRequest("برای جلسه فوری نیازی به انتخاب زمان نیست.");
    }
  } else if (slots.length !== 1) {
    return badRequest("لطفا یک زمان برای جلسه انتخاب کنین.");
  }

  try {
    try {
      await sweepExpiredHolds();
    } catch (error) {
      console.error("Expired-hold sweep failed:", error);
    }

    const config = await loadBookingConfig();
    const durationMs = config.session_duration_min * 60_000;

    if (slots.length > 0) {
      const rules = await loadActiveRules();
      const now = new Date();

      for (const slot of slots) {
        if (!isOnRuleGrid(config, rules, slot, now)) {
          return badRequest("یکی از زمان‌های انتخابی دیگه در دسترس نیست. لطفا زمان دیگه‌ای انتخاب کنین.");
        }
      }

      const rangeStart = slots[0];
      const rangeEnd = new Date(slots[slots.length - 1].getTime() + durationMs);

      const pbBusy = await loadPbBusyIntervals(rangeStart, rangeEnd);
      const takenByPb = slots.find((slot) => overlapsBusy(slot.getTime(), slot.getTime() + durationMs, pbBusy));
      if (takenByPb) {
        return json(409, {
          message: "این زمان به‌تازگی رزرو شد. لطفا زمان دیگری انتخاب کنید.",
          takenSlot: takenByPb.toISOString(),
        });
      }

      try {
        const busy = await freeBusy(rangeStart, rangeEnd);
        const takenByCalendar = slots.find((slot) => overlapsBusy(slot.getTime(), slot.getTime() + durationMs, busy));
        if (takenByCalendar) {
          return json(409, {
            message: "این زمان به‌تازگی رزرو شد. لطفا زمان دیگری انتخاب کنید.",
            takenSlot: takenByCalendar.toISOString(),
          });
        }
      } catch (error) {
        // Payment must not depend on Google uptime; the owner can move a rare clash himself.
        console.error("Google freeBusy re-check failed during booking creation:", error);
      }
    }

    const amountToman = complimentary ? 0 : priceForType(config, type);
    if (!complimentary && (!Number.isInteger(amountToman) || amountToman <= 0)) {
      console.error(`Refusing to create booking with invalid amount ${amountToman} (type ${type}) — check booking_config prices.`);
      return json(500, { message: "پیکربندی قیمت‌ها نامعتبر است. لطفا بعدا تلاش کنین." });
    }

    const booking = await pbCreate<BookingRecord>("bookings", {
      type,
      full_name: fullName,
      company_name: companyName,
      email,
      telegram_id: telegramId,
      description,
      amount_toman: amountToman,
      status: "pending",
      expires_at: toPbDate(new Date(Date.now() + config.pending_ttl_min * 60_000)),
    });

    if (slots.length > 0) {
      try {
        await holdSlots(booking.id, slots, durationMs);
      } catch (error) {
        await pbUpdate("bookings", booking.id, { status: "canceled" });
        if (error instanceof SlotConflictError) {
          return json(409, {
            message: "این زمان به‌تازگی رزرو شد. لطفا زمان دیگری انتخاب کنید.",
            takenSlot: error.takenSlot,
          });
        }
        throw error;
      }
    }

    if (complimentary) {
      await withBookingLock(booking.id, () => finalizePaidBooking(booking, null));
      return json(200, { resultUrl: `/booking/result?order=${encodeURIComponent(booking.id)}` });
    }

    if (type !== "b2b" && consultGatewayEnabled(request.headers.get("host")?.split(":")[0] ?? context.url.hostname)) {
      try {
        const payment = await startConsultPayment(booking, SESSION_TYPE_LABELS[type]);
        await pbUpdate("bookings", booking.id, {
          zibal_track_id: payment.binding,
          expires_at: toPbDate(new Date(payment.expires)),
        });
        context.cookies.set(CONSULT_PAYMENT_COOKIE, booking.id, {
          path: CONSULT_RETURN_PATH, httpOnly: true, secure: true, sameSite: "lax", maxAge: 86400,
        });
        return json(200, { paymentUrl: payment.checkoutUrl });
      } catch {
        // A transport error can happen after the gateway has created a payment.
        // No checkout link was issued; preserve the hold until the normal sweep.
        console.error("Consultation gateway checkout could not be started");
        return json(502, { message: "اتصال به درگاه پرداخت ممکن نشد. لطفا چند دقیقه بعد دوباره تلاش کنین." });
      }
    }

    let payment;
    try {
      payment = await requestPayment({
        amountRial: amountToman * 10,
        orderId: booking.id,
        callbackUrl: `${siteUrl()}/api/booking/callback`,
        description: `${SESSION_TYPE_LABELS[type]} - ${type === "b2b" ? companyName : fullName}`,
      });
    } catch (error) {
      console.error("Zibal payment request failed:", error);
      await releaseHeldSlots(booking.id);
      await pbUpdate("bookings", booking.id, { status: "failed" });
      return json(502, { message: "اتصال به درگاه پرداخت ممکن نشد. لطفا چند دقیقه بعد دوباره تلاش کنین." });
    }

    await pbUpdate("bookings", booking.id, { zibal_track_id: payment.trackId });
    await logPayment(booking.id, "request", payment.raw);

    return json(200, { paymentUrl: startUrl(payment.trackId) });
  } catch (error) {
    if (error instanceof PbRequestError && error.status === 400 && error.data?.data?.email) {
      return json(400, { field: "email", message: EMAIL_ERROR });
    }
    console.error("Booking creation failed:", error instanceof PbRequestError ? error.message : error);
    return json(500, { message: "ثبت رزرو با خطا مواجه شد. لطفا دوباره تلاش کنین." });
  }
}
