import type { APIRoute } from "astro";
import { getAvailableSlots } from "@lib/server/slots";

export const GET: APIRoute = async () => {
  try {
    const { config, gcalChecked, slots } = await getAvailableSlots();

    return new Response(
      JSON.stringify({
        durationMin: config.session_duration_min,
        minLeadHours: config.min_lead_hours,
        windowDays: config.booking_window_days,
        gcalChecked,
        slots: slots.map((slot) => slot.toISOString()),
      }),
      {
        status: 200,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
        },
      }
    );
  } catch (error) {
    console.error("Failed to load available slots:", error);
    return new Response(JSON.stringify({ message: "دریافت زمان‌های خالی ممکن نشد. لطفا دوباره تلاش کنید." }), {
      status: 500,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  }
};
