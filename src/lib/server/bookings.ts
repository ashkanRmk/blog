import { withBookingLock } from "./booking-lock";
import type { BookingConfig, BookingRecord, BookingSlotRecord, SessionTypeKey } from "./booking-types";
import { createMeetEvent, isGoogleConfigured } from "./google-calendar";
import { PbRequestError, pbCreate, pbGetOne, pbList, pbUpdate } from "./pocketbase";
import { toPbDate } from "./tehran-time";
import { inquiry, verifyPayment } from "./zibal";

import { isConfirmedConsultPayment, usesConsultGateway, verifyConsultPayment } from "./consult-payment";

export class SlotConflictError extends Error {
  takenSlot: string;

  constructor(takenSlot: string) {
    super(`Slot is no longer available: ${takenSlot}`);
    this.name = "SlotConflictError";
    this.takenSlot = takenSlot;
  }
}

export function priceForType(config: BookingConfig, type: SessionTypeKey): number {
  switch (type) {
    case "single":
      return config.price_single_toman;
    case "immediate":
      return config.price_immediate_toman;
    case "b2b":
      return config.price_b2b_toman;
  }
}

export async function logPayment(bookingId: string, stage: "request" | "callback" | "verify" | "inquiry", payload: unknown) {
  try {
    await pbCreate("payment_logs", { booking: bookingId, stage, payload });
  } catch (error) {
    // The audit trail must never break the payment flow itself.
    console.error(`Failed to write payment log (${stage}) for booking ${bookingId}:`, error);
  }
}

export async function listBookingSlots(bookingId: string): Promise<BookingSlotRecord[]> {
  return pbList<BookingSlotRecord>("booking_slots", {
    filter: `booking = "${bookingId}"`,
    sort: "start_utc",
  });
}

export async function releaseHeldSlots(bookingId: string) {
  const slots = await pbList<BookingSlotRecord>("booking_slots", {
    filter: `booking = "${bookingId}" && state = "held"`,
  });

  for (const slot of slots) {
    await pbUpdate("booking_slots", slot.id, { state: "released" });
  }
}

async function releaseSlotRecords(slots: BookingSlotRecord[]) {
  for (const slot of slots) {
    try {
      await pbUpdate("booking_slots", slot.id, { state: "released" });
    } catch (rollbackError) {
      console.error("Failed to roll back held slot:", rollbackError);
    }
  }
}

// Defense in depth for instances where the partial unique index is missing or
// misconfigured: after writing our holds, look for another active slot on the
// same instant. A deterministic tie-break (created, then id) makes exactly one
// of two racers lose, so the pair can never both keep the slot.
async function findLostRace(slot: BookingSlotRecord): Promise<boolean> {
  const rivals = await pbList<BookingSlotRecord>("booking_slots", {
    filter: `id != "${slot.id}" && start_utc = "${toPbDate(new Date(slot.start_utc))}" && (state = "held" || state = "booked")`,
  });

  return rivals.some((rival) => {
    const rivalTime = Date.parse(rival.created);
    const ourTime = Date.parse(slot.created);
    if (rivalTime !== ourTime) {
      return rivalTime < ourTime;
    }
    return rival.id < slot.id;
  });
}

// Creates held slot rows for a pending booking. The partial unique index on
// booking_slots.start_utc (state in held/booked) is the DB-level race guard:
// a concurrent hold on the same instant makes the insert fail, in which case
// everything inserted so far is rolled back to "released".
export async function holdSlots(bookingId: string, instants: Date[], durationMs: number): Promise<BookingSlotRecord[]> {
  const created: BookingSlotRecord[] = [];

  for (const instant of instants) {
    try {
      const record = await pbCreate<BookingSlotRecord>("booking_slots", {
        booking: bookingId,
        start_utc: instant.toISOString(),
        end_utc: new Date(instant.getTime() + durationMs).toISOString(),
        state: "held",
        gcal_status: "pending",
      });
      created.push(record);
    } catch (error) {
      await releaseSlotRecords(created);

      if (error instanceof PbRequestError && error.status === 400) {
        throw new SlotConflictError(instant.toISOString());
      }
      throw error;
    }
  }

  for (const slot of created) {
    let lost = false;
    try {
      lost = await findLostRace(slot);
    } catch (error) {
      console.error("Post-write slot conflict check failed:", error);
    }

    if (lost) {
      await releaseSlotRecords(created);
      throw new SlotConflictError(new Date(slot.start_utc).toISOString());
    }
  }

  return created;
}

// An "immediate" booking simply has no slots at this point (its time is agreed
// on Telegram afterwards and set from /sessions/list), so no type check is
// needed here: any slot that exists deserves a real calendar event.
async function createCalendarEventsForBooking(booking: BookingRecord) {
  const slots = await listBookingSlots(booking.id);

  for (const slot of slots) {
    if (slot.state !== "booked") {
      continue;
    }

    if (slot.gcal_status === "created" && slot.gcal_event_id) {
      continue;
    }

    await createCalendarEventForSlot(booking, slot);
  }
}

export async function createCalendarEventForSlot(booking: BookingRecord, slot: BookingSlotRecord): Promise<boolean> {
  // Re-read the slot so concurrent/retried finalizations never insert a second
  // Google event for the same session (events.insert is not idempotent).
  const freshSlot = await pbGetOne<BookingSlotRecord>("booking_slots", slot.id);
  if (freshSlot.gcal_status === "created" && freshSlot.gcal_event_id) {
    return true;
  }

  if (!isGoogleConfigured()) {
    console.error(`Google Calendar is not configured; marking slot ${slot.id} as gcal failed for later retry.`);
    await pbUpdate("booking_slots", slot.id, { gcal_status: "failed" });
    return false;
  }

  try {
    const { eventId, meetLink } = await createMeetEvent(booking, freshSlot);
    await pbUpdate("booking_slots", slot.id, {
      gcal_status: "created",
      gcal_event_id: eventId,
      meet_link: meetLink,
    });
    return true;
  } catch (error) {
    console.error(`Google event creation failed for slot ${slot.id}:`, error);
    try {
      await pbUpdate("booking_slots", slot.id, { gcal_status: "failed" });
    } catch (updateError) {
      console.error("Failed to mark slot gcal_status=failed:", updateError);
    }
    return false;
  }
}

// Marks a booking as paid, promotes its slots to "booked" and creates calendar
// events. Callers MUST hold the booking lock (withBookingLock) — that plus the
// re-fetch below is what makes double callbacks / sweep races idempotent.
export async function finalizePaidBooking(booking: BookingRecord, refNumber: string | null): Promise<BookingRecord> {
  const fresh = await pbGetOne<BookingRecord>("bookings", booking.id);

  const updated =
    fresh.status === "paid"
      ? fresh
      : await pbUpdate<BookingRecord>("bookings", booking.id, {
          status: "paid",
          paid_at: toPbDate(new Date()),
          zibal_ref_number: refNumber ?? fresh.zibal_ref_number ?? "",
        });

  const slots = await listBookingSlots(booking.id);
  for (const slot of slots) {
    if (slot.state === "booked" || slot.state === "conflict") {
      continue;
    }

    try {
      await pbUpdate("booking_slots", slot.id, { state: "booked" });
    } catch (error) {
      // A released hold whose instant was re-sold in the meantime violates the
      // unique index here. The payment already happened, so keep the booking
      // paid and flag the slot for manual resolution on /sessions/list.
      if (error instanceof PbRequestError && error.status === 400) {
        console.error(`Slot ${slot.id} conflicts with a newer booking; flagging for manual resolution.`);
        await pbUpdate("booking_slots", slot.id, { state: "conflict" });
        continue;
      }
      throw error;
    }
  }

  await createCalendarEventsForBooking(updated);
  return updated;
}

// Caller holds the existing booking lock. Verify current state instead of
// trusting the webhook's delivery order or a browser-provided success flag.
export async function reconcileConsultBooking(booking: BookingRecord): Promise<BookingRecord["status"]> {
  const payment = await verifyConsultPayment(booking);
  if (isConfirmedConsultPayment(payment, booking)) {
    if (booking.status !== "paid" || (await listBookingSlots(booking.id)).some(slot => slot.state === "held")) {
      await finalizePaidBooking(booking, payment.trackingCode ?? null);
    }
    return "paid";
  }
  if (booking.status !== "pending") return booking.status;
  if (payment.status === "Cancelled" || payment.status === "Failed" || payment.status === "Expired") {
    const status = payment.status === "Cancelled" ? "canceled" : payment.status === "Failed" ? "failed" : "expired";
    await releaseHeldSlots(booking.id);
    await pbUpdate("bookings", booking.id, { status });
    return status;
  }
  // Unreconciled detections and reviews are not payments or proof of no funds.
  return "pending";
}

// Reconcile one expired pending booking: finalize it as paid if Zibal says the
// user actually paid (lost callback), otherwise release its holds and expire it.
// Caller must hold the booking lock. Returns the booking's final status.
export async function reconcileExpiredBooking(bookingId: string): Promise<BookingRecord["status"] | null> {
  const booking = await pbGetOne<BookingRecord>("bookings", bookingId);
  if (usesConsultGateway(booking.zibal_track_id)) return reconcileConsultBooking(booking);
  if (booking.status !== "pending") {
    return booking.status;
  }

  const expiresAt = booking.expires_at ? Date.parse(booking.expires_at) : 0;
  if (Number.isFinite(expiresAt) && expiresAt > Date.now()) {
    // Not actually expired (e.g. the customer is still on the gateway) — leave it alone.
    return "pending";
  }

  if (booking.zibal_track_id) {
    const result = await inquiry(booking.zibal_track_id);
    await logPayment(bookingId, "inquiry", result.raw);

    if (result.paid) {
      const verification = await verifyPayment(booking.zibal_track_id, booking);
      await logPayment(bookingId, "verify", verification.raw);

      const amountOk = verification.amountRial === null || verification.amountRial === booking.amount_toman * 10;
      if (verification.ok && amountOk) {
        await finalizePaidBooking(booking, verification.refNumber);
        return "paid";
      }

      // Money seems to have moved but verification disagrees — never release
      // the slots automatically; leave pending for manual review.
      console.error(`Inquiry reports paid but verify failed for booking ${bookingId}; leaving pending.`);
      return "pending";
    }
  }

  await releaseHeldSlots(bookingId);
  await pbUpdate("bookings", bookingId, { status: "expired" });
  return "expired";
}

// Lazy replacement for a cron job: called at the top of booking creation.
// Frees slots held by pending bookings whose hold TTL has passed — unless a
// Zibal inquiry reveals the user actually paid (callback lost), in which case
// the booking is finalized as paid instead. Also covers slotless (immediate)
// bookings, which hold nothing but still need payment reconciliation.
export async function sweepExpiredHolds() {
  const candidates = new Set<string>();

  const expiredSlots = await pbList<BookingSlotRecord>("booking_slots", {
    filter: `state = "held" && booking.expires_at < @now && booking.expires_at != ""`,
  });
  for (const slot of expiredSlots) {
    candidates.add(slot.booking);
  }

  const stalePending = await pbList<BookingRecord>("bookings", {
    filter: `status = "pending" && expires_at < @now && expires_at != ""`,
  });
  for (const booking of stalePending) {
    candidates.add(booking.id);
  }

  for (const bookingId of candidates) {
    try {
      await withBookingLock(bookingId, () => reconcileExpiredBooking(bookingId));
    } catch (error) {
      console.error(`Failed to sweep expired booking ${bookingId}:`, error);
    }
  }
}
