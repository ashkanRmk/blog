import type { AvailabilityRule, BookingConfig, BookingSlotRecord } from "./booking-types";
import { freeBusy, type BusyInterval } from "./google-calendar";
import { pbFirst, pbList } from "./pocketbase";
import { parseHHmm, tehranWallToUtc, tehranWeekday, toPbDate, utcToTehranParts } from "./tehran-time";

const DAY_MS = 86_400_000;

export async function loadBookingConfig(): Promise<BookingConfig> {
  const config = await pbFirst<BookingConfig>("booking_config");
  if (!config) {
    throw new Error("The booking_config record is missing in PocketBase");
  }
  return config;
}

export async function loadActiveRules(): Promise<AvailabilityRule[]> {
  return pbList<AvailabilityRule>("availability_rules", { filter: "active = true" });
}

export function bookingWindow(config: BookingConfig, now = new Date()): { minStart: Date; windowEnd: Date } {
  return {
    minStart: new Date(now.getTime() + config.min_lead_hours * 3_600_000),
    windowEnd: new Date(now.getTime() + config.booking_window_days * DAY_MS),
  };
}

// Deterministic grid of bookable starts (UTC) generated from the weekly Tehran-wall-clock
// rules. Every consumer (availability, create-time validation) derives instants from this
// same function, so identical slots always serialize to identical stored values.
export function generateRuleGrid(
  config: BookingConfig,
  rules: AvailabilityRule[],
  minStartUtc: Date,
  windowEndUtc: Date
): Date[] {
  const durationMs = config.session_duration_min * 60_000;
  if (durationMs <= 0 || windowEndUtc.getTime() <= minStartUtc.getTime()) {
    return [];
  }

  const startParts = utcToTehranParts(minStartUtc);
  let dayStartUtc = tehranWallToUtc(startParts.year, startParts.month, startParts.day);

  const starts = new Set<number>();

  while (dayStartUtc.getTime() < windowEndUtc.getTime()) {
    const weekday = tehranWeekday(dayStartUtc);
    const dayParts = utcToTehranParts(dayStartUtc);

    for (const rule of rules) {
      if (rule.weekday !== weekday) {
        continue;
      }

      const start = parseHHmm(rule.start_time);
      const end = parseHHmm(rule.end_time);
      if (!start || !end) {
        continue;
      }

      let slotStart = tehranWallToUtc(dayParts.year, dayParts.month, dayParts.day, start.hour, start.minute).getTime();
      const rangeEnd = tehranWallToUtc(dayParts.year, dayParts.month, dayParts.day, end.hour, end.minute).getTime();

      while (slotStart + durationMs <= rangeEnd) {
        if (slotStart >= minStartUtc.getTime() && slotStart < windowEndUtc.getTime()) {
          starts.add(slotStart);
        }
        slotStart += durationMs;
      }
    }

    // Tehran offset is fixed (no DST), so stepping by 24h stays on Tehran midnight.
    dayStartUtc = new Date(dayStartUtc.getTime() + DAY_MS);
  }

  return [...starts].sort((a, b) => a - b).map((time) => new Date(time));
}

// Interval-based (not exact-start) so that bookings made under an older grid
// (e.g. after the owner changes session_duration_min or rule times) still block
// every new slot they overlap.
export async function loadPbBusyIntervals(fromUtc: Date, toUtc: Date): Promise<BusyInterval[]> {
  const filter = `(state = "booked" || (state = "held" && booking.expires_at >= @now)) && start_utc < "${toPbDate(toUtc)}" && end_utc > "${toPbDate(fromUtc)}"`;
  const rows = await pbList<BookingSlotRecord>("booking_slots", { filter });

  const intervals: BusyInterval[] = [];
  for (const row of rows) {
    const start = new Date(row.start_utc);
    const end = new Date(row.end_utc);
    if (!Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime())) {
      intervals.push({ start, end });
    }
  }
  return intervals;
}

export function overlapsBusy(slotStart: number, slotEnd: number, busy: BusyInterval[]): boolean {
  return busy.some((interval) => slotStart < interval.end.getTime() && slotEnd > interval.start.getTime());
}

export type AvailabilityResult = {
  config: BookingConfig;
  gcalChecked: boolean;
  slots: Date[];
};

export async function getAvailableSlots(now = new Date()): Promise<AvailabilityResult> {
  const config = await loadBookingConfig();
  const rules = await loadActiveRules();
  const { minStart, windowEnd } = bookingWindow(config, now);

  const grid = generateRuleGrid(config, rules, minStart, windowEnd);
  if (grid.length === 0) {
    return { config, gcalChecked: true, slots: [] };
  }

  const pbBusy = await loadPbBusyIntervals(minStart, windowEnd);

  let googleBusy: BusyInterval[] = [];
  let gcalChecked = true;
  try {
    googleBusy = await freeBusy(minStart, windowEnd);
  } catch (error) {
    // Availability must not depend on Google uptime; create-time re-check covers the gap.
    console.error("Google freeBusy failed while listing slots:", error);
    gcalChecked = false;
  }

  const durationMs = config.session_duration_min * 60_000;
  const slots = grid.filter((slot) => {
    const startMs = slot.getTime();
    const endMs = startMs + durationMs;
    return !overlapsBusy(startMs, endMs, pbBusy) && !overlapsBusy(startMs, endMs, googleBusy);
  });

  return { config, gcalChecked, slots };
}

// Create-time validation: never trust client instants — recompute the grid and check membership.
export function isOnRuleGrid(
  config: BookingConfig,
  rules: AvailabilityRule[],
  instant: Date,
  now = new Date()
): boolean {
  const { minStart, windowEnd } = bookingWindow(config, now);
  if (instant.getTime() < minStart.getTime() || instant.getTime() >= windowEnd.getTime()) {
    return false;
  }

  const dayParts = utcToTehranParts(instant);
  const dayStart = tehranWallToUtc(dayParts.year, dayParts.month, dayParts.day);
  const dayEnd = new Date(dayStart.getTime() + DAY_MS);

  const from = new Date(Math.max(minStart.getTime(), dayStart.getTime()));
  const to = new Date(Math.min(windowEnd.getTime(), dayEnd.getTime()));

  return generateRuleGrid(config, rules, from, to).some((slot) => slot.getTime() === instant.getTime());
}
