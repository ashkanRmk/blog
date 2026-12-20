import type { APIRoute } from "astro";
import { createBooking } from "@lib/server/booking-create";

export const POST: APIRoute = (context) => createBooking(context, true);
