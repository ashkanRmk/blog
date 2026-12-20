// Iran abolished DST in 2022 — Tehran is fixed UTC+03:30 year-round.
export const TEHRAN_OFFSET_MS = 12_600_000;
export const TEHRAN_TIME_ZONE = "Asia/Tehran";

export type WeekdayKey = "sat" | "sun" | "mon" | "tue" | "wed" | "thu" | "fri";

// Index matches JS Date#getUTCDay() (0 = Sunday).
const WEEKDAY_KEYS: WeekdayKey[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

export type TehranParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
};

export function tehranWallToUtc(year: number, month: number, day: number, hour = 0, minute = 0): Date {
  return new Date(Date.UTC(year, month - 1, day, hour, minute) - TEHRAN_OFFSET_MS);
}

export function utcToTehranParts(date: Date): TehranParts {
  const shifted = new Date(date.getTime() + TEHRAN_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
  };
}

export function tehranWeekday(date: Date): WeekdayKey {
  const shifted = new Date(date.getTime() + TEHRAN_OFFSET_MS);
  return WEEKDAY_KEYS[shifted.getUTCDay()];
}

export function parseHHmm(value: string): { hour: number; minute: number } | null {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  if (!match) {
    return null;
  }

  return { hour: Number(match[1]), minute: Number(match[2]) };
}

// PocketBase stores/filters datetimes as "YYYY-MM-DD HH:mm:ss.sssZ" (space separator).
export function toPbDate(date: Date): string {
  return date.toISOString().replace("T", " ");
}
