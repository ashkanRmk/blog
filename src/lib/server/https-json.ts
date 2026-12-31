import http from "node:http";
import https from "node:https";

type HttpsJsonOptions = {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  headers?: Record<string, string>;
  timeoutMs?: number;
  allowSelfSigned?: boolean;
};

export type HttpsJsonResponse<T = unknown> = {
  status: number;
  json: T | null;
  text: string;
};

function isSelfSignedTlsError(error: unknown) {
  if (!(error instanceof Error)) {
    return false;
  }

  const code = (error as Error & { code?: string }).code;
  const causeCode = (error as Error & { cause?: { code?: string } }).cause?.code;
  return code === "DEPTH_ZERO_SELF_SIGNED_CERT" || causeCode === "DEPTH_ZERO_SELF_SIGNED_CERT";
}

function performRequest<T>(url: string, options: HttpsJsonOptions, rejectUnauthorized: boolean) {
  return new Promise<HttpsJsonResponse<T>>((resolve, reject) => {
    const body = options.body === undefined ? null : JSON.stringify(options.body);
    const headers: Record<string, string> = {
      accept: "application/json",
      ...options.headers,
    };

    if (body !== null) {
      headers["content-type"] = "application/json";
      headers["content-length"] = String(Buffer.byteLength(body));
    }

    const target = new URL(url);
    // Plain http is only useful for a local PocketBase during development.
    const transport = target.protocol === "http:" ? http : https;

    const request = transport.request(
      target,
      {
        method: options.method ?? "GET",
        headers,
        rejectUnauthorized,
      },
      (response) => {
        let responseText = "";

        // Decode across chunk boundaries so split UTF-8 characters stay intact.
        response.setEncoding("utf8");
        response.on("data", (chunk: string) => {
          responseText += chunk;
        });

        response.on("end", () => {
          let json: T | null = null;
          try {
            json = responseText.length > 0 ? (JSON.parse(responseText) as T) : null;
          } catch {
            json = null;
          }

          resolve({
            status: response.statusCode ?? 500,
            json,
            text: responseText,
          });
        });
      }
    );

    request.on("error", reject);
    request.setTimeout(options.timeoutMs ?? 10000, () => {
      request.destroy(new Error(`Request to ${url} timed out`));
    });

    if (body !== null) {
      request.write(body);
    }
    request.end();
  });
}

// pocket.devsquad.ir sometimes presents a self-signed chain (see api/meeting-comments.ts);
// retry once without verification only for that specific failure.
export async function httpsJson<T = unknown>(url: string, options: HttpsJsonOptions = {}): Promise<HttpsJsonResponse<T>> {
  try {
    return await performRequest<T>(url, options, true);
  } catch (error) {
    if (options.allowSelfSigned === false || !isSelfSignedTlsError(error)) {
      throw error;
    }
    return performRequest<T>(url, options, false);
  }
}
