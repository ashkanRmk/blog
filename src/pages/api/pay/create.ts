import type { APIRoute } from "astro";
import { normalizeIranianMobile, parseDirectPaymentAmount } from "@lib/direct-payment";
import type { DirectPayment } from "@lib/server/direct-payments";
import { pbCreate, pbUpdate } from "@lib/server/pocketbase";
import { rateLimit, requestIp } from "@lib/server/rate-limit";
import { requestPayment, siteUrl, startUrl } from "@lib/server/zibal";

export const POST: APIRoute = async (context) => {
  const { request } = context;
  let ip: string;
  try { ip = requestIp(request, context.clientAddress); } catch { ip = requestIp(request); }
  if (!rateLimit(`direct-pay:${ip}`, 10, 10 * 60_000)) {
    return Response.json({ message: "درخواست‌های زیادی ارسال شد. چند دقیقه بعد دوباره امتحان کنید." }, { status: 429 });
  }
  const input = await request.json().catch(() => null);
  const amount = parseDirectPaymentAmount(input?.amount_toman);
  const phone = normalizeIranianMobile(input?.phone);
  const description = typeof input?.description === "string" ? input.description.trim() : "";
  if (amount === null || phone === null || description.length > 255 || (input?.description != null && typeof input.description !== "string")) {
    return Response.json({ message: "مبلغ، توضیحات یا شمارهٔ موبایل معتبر نیست." }, { status: 400 });
  }
  try {
    const order = await pbCreate<DirectPayment>("direct_payments", { amount_toman: amount, description, phone, status: "pending" });
    try {
      const payment = await requestPayment({
        amountRial: amount * 10, orderId: order.id, callbackUrl: `${siteUrl()}/api/pay/callback`,
        description: description || "پرداخت مستقیم هپی دولوپر", mobile: phone,
      });
      await pbUpdate("direct_payments", order.id, { zibal_track_id: payment.trackId });
      return Response.json({ paymentUrl: startUrl(payment.trackId, "pay") });
    } catch {
      await pbUpdate("direct_payments", order.id, { status: "failed" });
      return Response.json({ message: "اتصال به درگاه پرداخت ممکن نشد. دوباره امتحان کنید." }, { status: 502 });
    }
  } catch {
    return Response.json({ message: "ثبت درخواست پرداخت ممکن نشد. دوباره امتحان کنید." }, { status: 500 });
  }
};
