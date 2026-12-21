import { createHmac, timingSafeEqual } from "node:crypto";
import type { BookingRecord } from "./booking-types";
import { getEnv, requireEnv } from "./env";

const tag = "gateway:";
const idPattern = /^[a-z0-9]{15}$/;
const orderPattern = /^[a-z0-9]{15}$/;
const tokenPattern = /^[A-Za-z0-9_-]{32,128}$/;
const statuses = new Set(["Pending","Expired","Cancelled","Failed","PaymentDetected","RequiresReview","Paid"]);
export const CONSULT_PAYMENT_COOKIE = "consult_checkout";
export const CONSULT_RETURN_PATH = "/api/booking/gateway-return";
export const validConsultOrder = (id: unknown): id is string => typeof id === "string" && orderPattern.test(id);
export const usesConsultGateway = (track: string | undefined) => Boolean(track?.startsWith(tag));
export function consultGatewayEnabled(host: string) {
  const api = getEnv("CONSULT_PAYMENT_API");
  return getEnv("CONSULT_PAYMENT_ENABLED") === "1" && (host === "rahmani.dev" ||
    (!!api && /^http:\/\/127\.0\.0\.1:\d+$/.test(api)));
}

export function consultPayable(track: string | undefined) {
  const parts = track?.startsWith(tag) ? track.slice(tag.length).split(":") : [];
  if (parts.length !== 2 || !idPattern.test(parts[0]) || !/^[1-9]\d{0,12}$/.test(parts[1])) return null;
  const value = Number(parts[1]);
  return Number.isSafeInteger(value) && value % 10 === 0 ? value : null;
}

export function consultPaymentId(track: string | undefined) {
  const parts = track?.startsWith(tag) ? track.slice(tag.length).split(":") : [];
  return idPattern.test(parts[0] ?? "") && (parts.length === 1 || consultPayable(track) !== null) ? parts[0] : null;
}

export type MerchantPayment = {
  paymentId: string; orderId: string; currency: "IRR"; original: number;
  payable: number; expires: number; status: string; evidence?: string;
  reconciled?: number; detected?: number; paidAt?: number; trackingCode?: string; checkoutUrl?: string;
};

async function request(path: string, body?: object): Promise<MerchantPayment> {
  const base = new URL(requireEnv("CONSULT_PAYMENT_API"));
  if (base.protocol !== "https:" && !(base.protocol === "http:" && base.hostname === "127.0.0.1")) {
    throw new Error("Invalid consultation payment API configuration");
  }
  if (base.username || base.password) throw new Error("Invalid consultation payment API configuration");
  const response = await fetch(new URL("/api/payments/v1/" + path, base), {
    method: body ? "POST" : "GET",
    redirect: "error",
    signal: AbortSignal.timeout(8000),
    headers: { "X-Payment-Key": requireEnv("CONSULT_PAYMENT_KEY"), "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`Consultation gateway returned HTTP ${response.status}`);
  return response.json();
}
export class ConsultPaymentMismatch extends Error {}

function validate(p: MerchantPayment, booking: BookingRecord, paymentId?: string) {
  if (!p || !idPattern.test(p.paymentId) || (paymentId && p.paymentId !== paymentId) ||
      p.orderId !== booking.id || p.currency !== "IRR" || p.original !== booking.amount_toman * 10 ||
      !Number.isSafeInteger(p.payable) || p.payable < 1000 || p.payable % 10 !== 0 ||
      p.payable > p.original || p.original - p.payable > 990 ||
      (paymentId && p.payable !== (consultPayable(booking.zibal_track_id) ?? p.original)) ||
      !Number.isSafeInteger(p.expires) || p.expires <= 0 || !statuses.has(p.status)) {
    throw new ConsultPaymentMismatch("Consultation payment binding mismatch");
  }
}

export async function startConsultPayment(booking: BookingRecord, description: string) {
  const returnUrl = new URL(requireEnv("CONSULT_PAYMENT_RETURN_URL"));
  if (returnUrl.href !== "https://rahmani.dev" + CONSULT_RETURN_PATH) throw new Error("Invalid consultation return URL");
  const p = await request("create", { orderId: booking.id, amount: booking.amount_toman * 10,
    currency: "IRR", description, returnUrl: returnUrl.href });
  validate(p, booking);
  if (p.status !== "Pending" || p.expires <= Date.now() || !p.checkoutUrl) throw new Error("No pending checkout returned");
  const checkout = new URL(p.checkoutUrl);
  if (checkout.origin !== "https://pay.devsquad.ir" || checkout.pathname !== "/" ||
      checkout.search || checkout.username || checkout.password || !tokenPattern.test(checkout.hash.slice(1))) {
    throw new Error("Invalid consultation checkout URL");
  }
  return { binding: tag + p.paymentId + (p.payable === p.original ? "" : ":" + p.payable), checkoutUrl: checkout.href, expires: p.expires, payable: p.payable };
}

export async function verifyConsultPayment(booking: BookingRecord) {
  const paymentId = consultPaymentId(booking.zibal_track_id);
  if (!paymentId) throw new ConsultPaymentMismatch("Missing consultation payment binding");
  const p = await request(paymentId + "/verify");
  validate(p, booking, paymentId);
  return p;
}

export function isConfirmedConsultPayment(p: MerchantPayment, booking: BookingRecord) {
  if (p.status !== "Paid" || p.trackingCode !== "PAY-" + p.paymentId) return false;
  if (p.evidence === "bank_record" && Number.isSafeInteger(p.reconciled) && (p.reconciled ?? 0) > 0) return true;
  if (p.evidence !== "merchant_sms_policy" || consultPayable(booking.zibal_track_id) !== p.payable ||
      p.payable >= p.original) return false;
  const created = Date.parse(booking.created);
  return Number.isFinite(created) && Number.isSafeInteger(p.detected) && Number.isSafeInteger(p.paidAt) &&
    p.detected! >= created && p.paidAt! >= p.detected! && p.paidAt! < p.expires;
}

export function authenticateConsultEvent(raw: Buffer, provided: string | null) {
  const key = getEnv("CONSULT_PAYMENT_SIGNING_SECRET");
  if (!key || key.length < 32 || !provided || !/^[0-9a-f]{64}$/.test(provided)) return false;
  const expected = createHmac("sha256", key).update(Uint8Array.from(raw)).digest();
  return timingSafeEqual(Uint8Array.from(expected), Uint8Array.from(Buffer.from(provided, "hex")));
}

export async function boundedConsultBody(req: Request) {
  const limit = 8192;
  if (Number(req.headers.get("content-length")) > limit || !req.body) return null;
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, size);
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
}
