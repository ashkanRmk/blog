import { getEnv, requireEnv } from "./env";
import { httpsJson } from "./https-json";

type PbAuthResponse = {
  token?: string;
};

type PbListResponse<T> = {
  page: number;
  totalPages: number;
  items: T[];
};

type PbErrorBody = {
  message?: string;
  data?: Record<string, { code?: string; message?: string } | undefined>;
};

export class PbRequestError extends Error {
  status: number;
  data: PbErrorBody | null;

  constructor(status: number, data: PbErrorBody | null, context: string) {
    super(`PocketBase request failed (${status}) at ${context}: ${data?.message ?? "unknown error"}`);
    this.name = "PbRequestError";
    this.status = status;
    this.data = data;
  }

  isUniqueViolation(field: string): boolean {
    return this.status === 400 && this.data?.data?.[field]?.code === "validation_not_unique";
  }
}

function pbBaseUrl(): string {
  return (getEnv("PB_URL") ?? "https://pocket.devsquad.ir").replace(/\/+$/, "");
}

const TOKEN_RENEWAL_SKEW_MS = 60_000;
let cachedToken: { value: string; expiresAt: number } | null = null;
let authenticationInFlight: Promise<string> | null = null;

// PocketBase's list rules can return HTTP 200 with no records for an expired
// token. Read the server-issued JWT expiration for cache scheduling only;
// PocketBase still validates authentication and permissions on every request.
function tokenExpiry(token: string): number {
  try {
    const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
    const expiry = typeof payload.exp === "number" ? payload.exp * 1000 : NaN;
    if (Number.isFinite(expiry) && expiry > Date.now()) return expiry;
  } catch { /* malformed credentials must not enter the cache */ }
  throw new Error("PocketBase returned a token without a valid future expiration");
}

function serviceCredentials(): { identity: string; password: string } | null {
  const serviceEmail = getEnv("PB_SERVICE_EMAIL");
  const servicePassword = getEnv("PB_SERVICE_PASSWORD");
  if (serviceEmail || servicePassword) {
    return { identity: requireEnv("PB_SERVICE_EMAIL"), password: requireEnv("PB_SERVICE_PASSWORD") };
  }
  if (process.env.NODE_ENV === "production") throw new Error("Missing required PocketBase service credentials");
  return null;
}

async function authenticate(body: { identity: string; password: string }): Promise<string> {
  const path = "/api/collections/blog_service_accounts/auth-with-password";
  const response = await httpsJson<PbAuthResponse>(`${pbBaseUrl()}${path}`, {
    method: "POST",
    body,
    allowSelfSigned: false,
  });
  if (response.status !== 200 || !response.json?.token) {
    throw new PbRequestError(response.status, response.json as PbErrorBody | null, path);
  }
  const token = response.json.token;
  cachedToken = { value: token, expiresAt: tokenExpiry(token) };
  return token;
}

async function serviceToken(credentials: { identity: string; password: string }): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + TOKEN_RENEWAL_SKEW_MS) {
    return cachedToken.value;
  }
  if (!authenticationInFlight) {
    authenticationInFlight = authenticate(credentials).finally(() => { authenticationInFlight = null; });
  }
  return authenticationInFlight;
}

async function pbRequest<T>(
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  options: { body?: unknown; query?: Record<string, string> } = {},
  allowReauth = true
): Promise<T> {
  const credentials = serviceCredentials();
  const token = credentials ? await serviceToken(credentials) : null;

  const url = new URL(`${pbBaseUrl()}${path}`);
  for (const [key, value] of Object.entries(options.query ?? {})) {
    url.searchParams.set(key, value);
  }

  const response = await httpsJson<T>(url.toString(), {
    method,
    body: options.body,
    headers: token ? { authorization: token } : undefined,
    allowSelfSigned: false,
  });

  if ((response.status === 401 || response.status === 403) && token) {
    if (cachedToken?.value === token) cachedToken = null;
    if (allowReauth) {
      return pbRequest<T>(method, path, options, false);
    }
  }

  if (response.status >= 400) {
    throw new PbRequestError(response.status, response.json as PbErrorBody | null, `${method} ${path}`);
  }

  return response.json as T;
}

type PbListOptions = {
  filter?: string;
  sort?: string;
  expand?: string;
  perPage?: number;
};

export async function pbList<T>(collection: string, options: PbListOptions = {}): Promise<T[]> {
  const items: T[] = [];
  let page = 1;

  for (;;) {
    const query: Record<string, string> = {
      page: String(page),
      perPage: String(options.perPage ?? 200),
      skipTotal: "0",
    };
    if (options.filter) query.filter = options.filter;
    if (options.sort) query.sort = options.sort;
    if (options.expand) query.expand = options.expand;

    const response = await pbRequest<PbListResponse<T>>("GET", `/api/collections/${collection}/records`, { query });
    items.push(...(response.items ?? []));

    if (page >= (response.totalPages ?? 1) || (response.items ?? []).length === 0) {
      return items;
    }
    page += 1;
  }
}

export async function pbFirst<T>(collection: string, filter?: string): Promise<T | null> {
  const items = await pbList<T>(collection, { filter, perPage: 1 });
  return items[0] ?? null;
}

export async function pbGetOne<T>(collection: string, id: string, expand?: string): Promise<T> {
  return pbRequest<T>("GET", `/api/collections/${collection}/records/${encodeURIComponent(id)}`, {
    query: expand ? { expand } : undefined,
  });
}

export async function pbCreate<T>(collection: string, data: Record<string, unknown>): Promise<T> {
  return pbRequest<T>("POST", `/api/collections/${collection}/records`, { body: data });
}

export async function pbUpdate<T>(collection: string, id: string, data: Record<string, unknown>): Promise<T> {
  return pbRequest<T>("PATCH", `/api/collections/${collection}/records/${encodeURIComponent(id)}`, { body: data });
}
