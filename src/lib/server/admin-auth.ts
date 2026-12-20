import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { requireEnv } from "./env";

export const ADMIN_COOKIE_NAME = "admin_session";

const SESSION_MAX_AGE_SECONDS = 7 * 24 * 3600;

function sign(expUnix: number): string {
  // Keying on the password digest too means rotating ADMIN_PASSWORD (or
  // SESSION_SECRET) immediately invalidates every issued cookie.
  const key = createHash("sha256").update(requireEnv("SESSION_SECRET")).update(requireEnv("ADMIN_PASSWORD")).digest("hex");
  return createHmac("sha256", key).update(String(expUnix)).digest("hex");
}

export function createAdminCookieValue(): { value: string; maxAge: number } {
  const exp = Math.floor(Date.now() / 1000) + SESSION_MAX_AGE_SECONDS;
  return { value: `${exp}.${sign(exp)}`, maxAge: SESSION_MAX_AGE_SECONDS };
}

export function verifyAdminCookie(value: string | undefined): boolean {
  if (!value) {
    return false;
  }

  const [expText, signature] = value.split(".");
  const exp = Number(expText);
  if (!Number.isInteger(exp) || exp * 1000 < Date.now() || !signature) {
    return false;
  }

  const expected = new Uint8Array(Buffer.from(sign(exp), "hex"));
  const provided = new Uint8Array(Buffer.from(signature, "hex"));

  return expected.length === provided.length && timingSafeEqual(expected, provided);
}

export function checkAdminPassword(password: string): boolean {
  // Hashing both sides normalizes length so timingSafeEqual never throws.
  const digest = (value: string) => new Uint8Array(createHash("sha256").update(value).digest());
  return timingSafeEqual(digest(password), digest(requireEnv("ADMIN_PASSWORD")));
}
