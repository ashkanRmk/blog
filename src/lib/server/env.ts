// Runtime configuration lookup for server-only code.
//
// Production (node adapter) gets real environment variables via process.env.
// The Astro dev server instead loads `.env` into import.meta.env, so check both
// — that way the same names work with `pnpm dev` and in Docker.
function readRaw(name: string): unknown {
  const fromProcess = typeof process !== "undefined" ? process.env?.[name] : undefined;
  if (typeof fromProcess === "string") {
    return fromProcess;
  }

  return (import.meta.env as Record<string, unknown>)[name];
}

export function getEnv(name: string): string | undefined {
  const value = readRaw(name);
  if (typeof value !== "string") {
    return undefined;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function requireEnv(name: string): string {
  const value = getEnv(name);
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return value;
}
