import { getEnv, requireEnv } from "./env";
import { SESSION_TYPE_LABELS, clientDisplayName } from "./booking-types";
import type { BookingRecord, BookingSlotRecord } from "./booking-types";
import { TEHRAN_TIME_ZONE } from "./tehran-time";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const CALENDAR_API = "https://www.googleapis.com/calendar/v3";

export type BusyInterval = {
  start: Date;
  end: Date;
};

let cachedAccessToken: { token: string; expiresAt: number } | null = null;

export function isGoogleConfigured(): boolean {
  return Boolean(getEnv("GOOGLE_CLIENT_ID") && getEnv("GOOGLE_CLIENT_SECRET") && getEnv("GOOGLE_REFRESH_TOKEN"));
}

function calendarId(): string {
  return getEnv("GOOGLE_CALENDAR_ID") ?? "primary";
}

// Performs the refresh-token grant. This is the exact call that fails with
// invalid_grant once a refresh token is revoked, so the health check uses it.
async function requestAccessToken(): Promise<string> {
  const params = new URLSearchParams({
    client_id: requireEnv("GOOGLE_CLIENT_ID"),
    client_secret: requireEnv("GOOGLE_CLIENT_SECRET"),
    refresh_token: requireEnv("GOOGLE_REFRESH_TOKEN"),
    grant_type: "refresh_token",
  });

  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: params.toString(),
  });

  const data = (await response.json()) as { access_token?: string; expires_in?: number; error?: string };
  if (!response.ok || !data.access_token) {
    throw new Error(`Google token refresh failed (${response.status}): ${data.error ?? "unknown error"}`);
  }

  cachedAccessToken = {
    token: data.access_token,
    expiresAt: Date.now() + Math.max((data.expires_in ?? 3600) - 60, 60) * 1000,
  };
  return cachedAccessToken.token;
}

async function getAccessToken(): Promise<string> {
  if (cachedAccessToken && cachedAccessToken.expiresAt > Date.now()) {
    return cachedAccessToken.token;
  }
  return requestAccessToken();
}

export type GoogleHealth =
  | { state: "unconfigured" }
  | { state: "ok" }
  | { state: "error"; message: string };

let healthCache: { checkedAt: number; result: GoogleHealth } | null = null;
const HEALTH_TTL_MS = 5 * 60_000;

// Live probe for the admin page. Deliberately performs a real token grant
// (not the cached access token) so a revoked refresh token is detected, and
// caches the verdict for a few minutes so page reloads don't hammer Google.
export async function checkGoogleHealth(): Promise<GoogleHealth> {
  if (!isGoogleConfigured()) {
    return { state: "unconfigured" };
  }

  if (healthCache && Date.now() - healthCache.checkedAt < HEALTH_TTL_MS) {
    return healthCache.result;
  }

  let result: GoogleHealth;
  try {
    await requestAccessToken();
    result = { state: "ok" };
  } catch (error) {
    console.error("Google Calendar health check failed:", error);
    result = { state: "error", message: error instanceof Error ? error.message : String(error) };
  }

  healthCache = { checkedAt: Date.now(), result };
  return result;
}

export async function freeBusy(timeMin: Date, timeMax: Date): Promise<BusyInterval[]> {
  if (!isGoogleConfigured()) {
    return [];
  }

  const token = await getAccessToken();
  const id = calendarId();

  const response = await fetch(`${CALENDAR_API}/freeBusy`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      timeMin: timeMin.toISOString(),
      timeMax: timeMax.toISOString(),
      items: [{ id }],
    }),
  });

  if (!response.ok) {
    throw new Error(`Google freeBusy failed (${response.status}): ${await response.text()}`);
  }

  const data = (await response.json()) as {
    calendars?: Record<string, { busy?: { start: string; end: string }[]; errors?: unknown[] }>;
  };

  const calendar = data.calendars?.[id];
  if (calendar?.errors && calendar.errors.length > 0) {
    throw new Error(`Google freeBusy returned calendar errors: ${JSON.stringify(calendar.errors)}`);
  }

  return (calendar?.busy ?? [])
    .map((interval) => ({ start: new Date(interval.start), end: new Date(interval.end) }))
    .filter((interval) => !Number.isNaN(interval.start.getTime()) && !Number.isNaN(interval.end.getTime()));
}

function buildEventDescription(booking: BookingRecord): string {
  const lines = [
    `نام: ${clientDisplayName(booking)}`,
    `ایمیل: ${booking.email}`,
    `تلگرام: ${booking.telegram_id}`,
    `نوع جلسه: ${SESSION_TYPE_LABELS[booking.type] ?? booking.type}`,
    `موضوع جلسه: ${booking.description}`,
  ];

  if (booking.zibal_ref_number) {
    lines.push(`شماره پیگیری پرداخت: ${booking.zibal_ref_number}`);
  }

  return lines.join("\n");
}

export async function createMeetEvent(
  booking: BookingRecord,
  slot: Pick<BookingSlotRecord, "id" | "start_utc" | "end_utc">
): Promise<{ eventId: string; meetLink: string }> {
  if (!isGoogleConfigured()) {
    throw new Error("Google Calendar credentials are not configured");
  }

  const token = await getAccessToken();
  const id = calendarId();

  const url = new URL(`${CALENDAR_API}/calendars/${encodeURIComponent(id)}/events`);
  url.searchParams.set("conferenceDataVersion", "1");
  // Google emails the invite (with the Meet link) to the attendee for us.
  url.searchParams.set("sendUpdates", "all");

  const response = await fetch(url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      summary: `مشاوره خصوصی 🧑🏻‍💻 | ${clientDisplayName(booking)} - اشکان رحمانی`,
      description: buildEventDescription(booking),
      // PocketBase serializes dates with a space separator; Google needs RFC 3339.
      start: { dateTime: new Date(slot.start_utc).toISOString(), timeZone: TEHRAN_TIME_ZONE },
      end: { dateTime: new Date(slot.end_utc).toISOString(), timeZone: TEHRAN_TIME_ZONE },
      attendees: [{ email: booking.email }],
      conferenceData: {
        createRequest: {
          // Slot record id keeps conference creation idempotent across retries.
          requestId: slot.id,
          conferenceSolutionKey: { type: "hangoutsMeet" },
        },
      },
    }),
  });

  const data = (await response.json()) as { id?: string; hangoutLink?: string; error?: { message?: string } };
  if (!response.ok || !data.id) {
    throw new Error(`Google event creation failed (${response.status}): ${data.error?.message ?? "unknown error"}`);
  }

  return { eventId: data.id, meetLink: data.hangoutLink ?? "" };
}
