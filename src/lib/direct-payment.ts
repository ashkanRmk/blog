export function normalizeDigits(value: string): string {
  return value.replace(/[۰-۹٠-٩]/g, digit => String(digit.charCodeAt(0) & 15));
}

export function parseDirectPaymentAmount(input: unknown): number | null {
  const clean = typeof input === "string" ? normalizeDigits(input.trim()).replace(/[,٬]/g, "") : "";
  const value = typeof input === "number" ? input : /^\d+$/.test(clean) ? Number(clean) : NaN;
  return Number.isSafeInteger(value) && value >= 1_000 && value <= 100_000_000 ? value : null;
}

export function normalizeIranianMobile(input: unknown): string | null {
  if (input === undefined || input === null || input === "") return "";
  if (typeof input !== "string") return null;
  const clean = normalizeDigits(input).replace(/[\s()-]/g, "");
  if (!clean) return "";
  const match = /^(?:\+98|0098|98|0)?(9\d{9})$/.exec(clean);
  return match ? `0${match[1]}` : null;
}

export function directPaymentPresetUrl(base: URL, preset: string): URL {
  const target = new URL("/pay", base);
  const slash = preset.indexOf("/");
  const amount = parseDirectPaymentAmount(slash < 0 ? preset : preset.slice(0, slash));
  if (amount === null) return target;
  target.searchParams.set("preset_amount", String(amount));
  if (slash >= 0) target.searchParams.set("preset_description", preset.slice(slash + 1).trim().slice(0, 255));
  return target;
}
