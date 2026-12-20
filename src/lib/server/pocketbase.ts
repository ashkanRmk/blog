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

let cachedToken: string | null = null;

// Superuser credentials are required as soon as the collections are locked
// (which they must be — see docs/BOOKING.md). Without them we still try
// unauthenticated so a half-configured instance fails loudly at the request
// level instead of at import time.
function hasAdminCredentials(): boolean {
  return Boolean(getEnv("PB_ADMIN_EMAIL") && getEnv("PB_ADMIN_PASSWORD"));
}

async function authenticate(): Promise<string> {
  const identity = requireEnv("PB_ADMIN_EMAIL");
  const password = requireEnv("PB_ADMIN_PASSWORD");
  const body = { identity, password };

  // PocketBase >= 0.23 exposes superusers as an auth collection; older versions use /api/admins.
  for (const path of ["/api/collections/_superusers/auth-with-password", "/api/admins/auth-with-password"]) {
    const response = await httpsJson<PbAuthResponse>(`${pbBaseUrl()}${path}`, {
      method: "POST",
      body,
    });

    if (response.status === 200 && response.json?.token) {
      cachedToken = response.json.token;
      return cachedToken;
    }

    if (response.status !== 404) {
      throw new PbRequestError(response.status, response.json as PbErrorBody | null, path);
    }
  }

  throw new Error("PocketBase superuser auth endpoint not found");
}

async function pbRequest<T>(
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  options: { body?: unknown; query?: Record<string, string> } = {},
  allowReauth = true
): Promise<T> {
  let token: string | null = null;
  if (hasAdminCredentials()) {
    token = cachedToken ?? (await authenticate());
  } else {
    console.warn(
      "PB_ADMIN_EMAIL/PB_ADMIN_PASSWORD are not set — talking to PocketBase unauthenticated. Lock the collections and set the credentials."
    );
  }

  const url = new URL(`${pbBaseUrl()}${path}`);
  for (const [key, value] of Object.entries(options.query ?? {})) {
    url.searchParams.set(key, value);
  }

  const response = await httpsJson<T>(url.toString(), {
    method,
    body: options.body,
    headers: token ? { authorization: token } : undefined,
  });

  if ((response.status === 401 || response.status === 403) && token) {
    cachedToken = null;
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
