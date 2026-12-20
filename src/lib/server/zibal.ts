import { randomBytes } from "node:crypto";
import type { BookingRecord } from "./booking-types";
import { getEnv, requireEnv } from "./env";

const ZIBAL_API = "https://gateway.zibal.ir";

export type ZibalMode = "mock" | "sandbox" | "live";

export function zibalMode(): ZibalMode {
  const mode = (getEnv("ZIBAL_MODE") ?? "mock").toLowerCase();
  if (mode !== "mock" && mode !== "sandbox" && mode !== "live") {
    throw new Error(`Invalid ZIBAL_MODE: ${mode} (expected mock | sandbox | live)`);
  }

  if (mode === "mock" && process.env.NODE_ENV === "production" && getEnv("ZIBAL_ALLOW_MOCK") !== "1") {
    throw new Error("ZIBAL_MODE=mock is disabled in production; set ZIBAL_ALLOW_MOCK=1 to allow test payments");
  }

  return mode;
}

function merchant(): string {
  return zibalMode() === "sandbox" ? "zibal" : requireEnv("ZIBAL_MERCHANT");
}

export function siteUrl(): string {
  return requireEnv("SITE_URL").replace(/\/+$/, "");
}

async function zibalPost<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const response = await fetch(`${ZIBAL_API}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    throw new Error(`Zibal ${path} responded with HTTP ${response.status}`);
  }

  return (await response.json()) as T;
}

export async function requestPayment(input: {
  amountRial: number;
  orderId: string;
  callbackUrl: string;
  description: string;
  mobile?: string;
}): Promise<{ trackId: string; raw: unknown }> {
  if (zibalMode() === "mock") {
    const trackId = `mock-${input.orderId}-${randomBytes(4).toString("hex")}`;
    return { trackId, raw: { mock: true, trackId } };
  }

  const data = await zibalPost<{ trackId?: number; result?: number; message?: string }>("/v1/request", {
    merchant: merchant(),
    amount: input.amountRial,
    callbackUrl: input.callbackUrl,
    orderId: input.orderId,
    description: input.description,
    ...(input.mobile ? { mobile: input.mobile } : {}),
  });

  if (data.result !== 100 || !data.trackId) {
    throw new Error(`Zibal payment request rejected: result=${data.result} message=${data.message}`);
  }

  return { trackId: String(data.trackId), raw: data };
}

export function startUrl(trackId: string, flow: "booking" | "pay" = "booking"): string {
  if (zibalMode() === "mock") {
    return `${siteUrl()}/${flow}/mock-gateway?trackId=${encodeURIComponent(trackId)}`;
  }

  return `${ZIBAL_API}/start/${encodeURIComponent(trackId)}`;
}

export type ZibalVerifyResult = {
  ok: boolean;
  result: number;
  amountRial: number | null;
  refNumber: string | null;
  raw: unknown;
};

export async function verifyPayment(trackId: string, booking: Pick<BookingRecord, "id" | "amount_toman">): Promise<ZibalVerifyResult> {
  if (zibalMode() === "mock") {
    return {
      ok: true,
      result: 100,
      amountRial: booking.amount_toman * 10,
      refNumber: `MOCK-${booking.id}`,
      raw: { mock: true },
    };
  }

  const data = await zibalPost<{ result?: number; amount?: number; refNumber?: number; message?: string }>(
    "/v1/verify",
    {
      merchant: merchant(),
      trackId: Number(trackId),
    }
  );

  const result = data.result ?? -1;
  return {
    // 100 = verified now, 201 = already verified (double callback / refresh) — both are success.
    ok: result === 100 || result === 201,
    result,
    amountRial: typeof data.amount === "number" ? data.amount : null,
    refNumber: data.refNumber !== undefined && data.refNumber !== null ? String(data.refNumber) : null,
    raw: data,
  };
}

export async function inquiry(trackId: string): Promise<{ paid: boolean; raw: unknown }> {
  if (zibalMode() === "mock") {
    // Mock payments that never hit the callback are treated as unpaid.
    return { paid: false, raw: { mock: true } };
  }

  const data = await zibalPost<{ result?: number; status?: number }>("/v1/inquiry", {
    merchant: merchant(),
    trackId: Number(trackId),
  });

  // status 1 = paid & verified, 2 = paid & not yet verified.
  const paid = data.result === 100 && (data.status === 1 || data.status === 2);
  return { paid, raw: data };
}
