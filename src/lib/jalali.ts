import { formatNumber } from "./utils";

// Display-only helpers for the booking flow: Jalali (Shamsi) calendar labels in
// Tehran time. Safe on both server and client (Intl only).

const TEHRAN_TIME_ZONE = "Asia/Tehran";

export type JalaliParts = {
  jy: number;
  jm: number;
  jd: number;
};

// Numeric Jalali parts (Latin digits) — never string-split a formatted value,
// the Persian formatter injects era tokens ("AP") depending on locale.
export function jalaliParts(date: Date): JalaliParts {
  const parts = new Intl.DateTimeFormat("en-US-u-ca-persian", {
    year: "numeric",
    month: "numeric",
    day: "numeric",
    timeZone: TEHRAN_TIME_ZONE,
  }).formatToParts(date);

  const read = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value ?? "0");

  return { jy: read("year"), jm: read("month"), jd: read("day") };
}

export function jalaliDayKey(date: Date): string {
  const { jy, jm, jd } = jalaliParts(date);
  return `${jy}-${jm}-${jd}`;
}

// "پنجشنبه، ۱۵ مرداد ۱۴۰۵"
export function formatJalaliDate(date: Date): string {
  const parts = new Intl.DateTimeFormat("fa-IR-u-ca-persian", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: TEHRAN_TIME_ZONE,
  }).formatToParts(date);

  const read = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";

  return `${read("weekday")}، ${read("day")} ${read("month")} ${read("year")}`;
}

// "۱۵ مرداد" — short label for chips and summaries.
export function formatJalaliDayMonth(date: Date): string {
  const parts = new Intl.DateTimeFormat("fa-IR-u-ca-persian", {
    day: "numeric",
    month: "long",
    timeZone: TEHRAN_TIME_ZONE,
  }).formatToParts(date);

  const read = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";

  return `${read("day")} ${read("month")}`;
}

// "مرداد ۱۴۰۵"
export function formatJalaliMonthTitle(date: Date): string {
  const parts = new Intl.DateTimeFormat("fa-IR-u-ca-persian", {
    month: "long",
    year: "numeric",
    timeZone: TEHRAN_TIME_ZONE,
  }).formatToParts(date);

  const read = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";

  return `${read("month")} ${read("year")}`;
}

// "۱۸:۳۰" — 24h Tehran wall clock.
export function formatTehranTime(date: Date): string {
  return new Intl.DateTimeFormat("fa-IR", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: TEHRAN_TIME_ZONE,
  }).format(date);
}

// Gregorian "YYYY-MM-DD" of the Tehran day the instant falls in. Used to hand a
// picked day to the server as plain wall-clock text, so the client never has to
// do timezone arithmetic itself.
export function tehranDateKey(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: TEHRAN_TIME_ZONE,
  }).format(date);
}

// Saturday = 0 … Friday = 6 (Iranian week order, matches the calendar grid columns).
export function weekdayIndexTehran(date: Date): number {
  const weekday = new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    timeZone: TEHRAN_TIME_ZONE,
  }).format(date);

  const order = ["Sat", "Sun", "Mon", "Tue", "Wed", "Thu", "Fri"];
  return Math.max(order.indexOf(weekday), 0);
}

// "۲٬۵۰۰٬۰۰۰"
export function formatToman(value: number): string {
  return formatNumber(Math.round(value).toLocaleString("en-US").replaceAll(",", "٬"));
}
