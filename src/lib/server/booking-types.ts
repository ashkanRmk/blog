import type { WeekdayKey } from "./tehran-time";

export type SessionTypeKey = "single" | "immediate" | "b2b";
export type BookingStatus = "pending" | "paid" | "failed" | "canceled" | "expired";
export type SlotState = "held" | "booked" | "released" | "conflict";
export type GcalStatus = "pending" | "created" | "failed" | "skipped";

export const SESSION_TYPE_KEYS: SessionTypeKey[] = ["single", "immediate", "b2b"];

export const SESSION_TYPE_LABELS: Record<SessionTypeKey, string> = {
  single: "جلسه مشاوره",
  immediate: "جلسه فوری",
  b2b: "مشاوره B2B",
};

export type BookingConfig = {
  id: string;
  session_duration_min: number;
  min_lead_hours: number;
  booking_window_days: number;
  pending_ttl_min: number;
  price_single_toman: number;
  price_immediate_toman: number;
  price_b2b_toman: number;
};

export type AvailabilityRule = {
  id: string;
  weekday: WeekdayKey;
  start_time: string;
  end_time: string;
  active: boolean;
};

export type BookingRecord = {
  id: string;
  created: string;
  type: SessionTypeKey;
  full_name: string;
  company_name: string;
  email: string;
  telegram_id: string;
  description: string;
  amount_toman: number;
  status: BookingStatus;
  zibal_track_id: string;
  zibal_ref_number: string;
  paid_at: string;
  expires_at: string;
};

export type BookingSlotRecord = {
  id: string;
  created: string;
  booking: string;
  start_utc: string;
  end_utc: string;
  state: SlotState;
  gcal_status: GcalStatus;
  gcal_event_id: string;
  meet_link: string;
};

export function clientDisplayName(booking: Pick<BookingRecord, "type" | "full_name" | "company_name">): string {
  return booking.type === "b2b" ? booking.company_name : booking.full_name;
}
