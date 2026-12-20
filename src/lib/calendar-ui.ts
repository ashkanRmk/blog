import { jalaliParts } from "./jalali";

// Shared client-side primitives for the two Jalali month grids: the public
// booking wizard (availability-driven) and the admin time picker (unrestricted).
// Keeping the month arithmetic and the cell classes in one place is what stops
// the two calendars from drifting apart visually.

const DAY_MS = 86_400_000;
// Iran abolished DST in 2022 — Tehran is fixed UTC+03:30 year-round.
const TEHRAN_OFFSET_MS = 12_600_000;

export const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-black/40 dark:focus-visible:ring-white/40";
export const DAY_BASE = `relative flex aspect-square flex-col items-center justify-center rounded-lg text-base leading-none ${FOCUS_RING}`;
export const DAY_MUTED = `${DAY_BASE} text-black/25 dark:text-white/25`;
export const DAY_AVAILABLE = `${DAY_BASE} bg-black/[0.04] font-medium text-black transition-colors hover:bg-black/10 dark:bg-white/[0.07] dark:text-white dark:hover:bg-white/[0.14]`;
export const DAY_SELECTED = `${DAY_BASE} bg-black font-bold text-white shadow-sm dark:bg-white dark:text-black`;
// Today gets a tinted cell plus an «امروز» caption instead of a border.
export const DAY_TODAY_TINT = "bg-black/[0.06] dark:bg-white/[0.10]";
export const CHIP_BASE = `min-h-11 rounded-md border px-2 text-sm transition-colors ${FOCUS_RING}`;
export const CHIP_IDLE = `${CHIP_BASE} border-black/15 text-black hover:bg-black/5 dark:border-white/20 dark:text-white dark:hover:bg-white/5`;
export const CHIP_SELECTED = `${CHIP_BASE} border-transparent bg-black font-bold text-white dark:bg-white dark:text-black`;

// Noon of the Tehran day the instant falls in. Anchoring on noon keeps every
// day-stepping loop clear of DST-style edges in the Intl formatters.
export function tehranDayNoon(date: Date): Date {
  const dayIndex = Math.floor((date.getTime() + TEHRAN_OFFSET_MS) / DAY_MS);
  return new Date(dayIndex * DAY_MS + DAY_MS / 2 - TEHRAN_OFFSET_MS);
}

// Noon of the first day of the Jalali month the instant falls in.
export function monthAnchor(date: Date): Date {
  const noon = tehranDayNoon(date);
  const { jd } = jalaliParts(noon);
  return new Date(noon.getTime() - (jd - 1) * DAY_MS);
}

export function monthKey(date: Date): string {
  const { jy, jm } = jalaliParts(date);
  return `${jy}-${jm}`;
}

// «امروز» caption used inside a day cell.
export function todayCaption(): HTMLSpanElement {
  const caption = document.createElement("span");
  caption.className = "pointer-events-none mt-0.5 text-[10px] font-normal leading-none opacity-70";
  caption.textContent = "امروز";
  return caption;
}
