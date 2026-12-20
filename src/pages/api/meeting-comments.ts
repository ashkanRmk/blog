import type { APIRoute } from "astro";
import https from "node:https";

type CommentPayload = {
  email: string | null;
  comment: string;
};

function isSelfSignedTlsError(error: unknown) {
  if (!(error instanceof Error)) {
    return false;
  }

  const code = (error as Error & { code?: string }).code;
  const causeCode = (error as Error & { cause?: { code?: string } }).cause?.code;
  return code === "DEPTH_ZERO_SELF_SIGNED_CERT" || causeCode === "DEPTH_ZERO_SELF_SIGNED_CERT";
}

function postComment(payload: CommentPayload, rejectUnauthorized: boolean) {
  return new Promise<{ statusCode: number; body: string }>((resolve, reject) => {
    const body = JSON.stringify(payload);
    const url = new URL("https://pocket.devsquad.ir/api/collections/meeting_comments/records");

    const request = https.request(
      url,
      {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
          "content-length": Buffer.byteLength(body),
        },
        rejectUnauthorized,
      },
      (response) => {
        let responseText = "";

        response.on("data", (chunk) => {
          responseText += chunk.toString();
        });

        response.on("end", () => {
          resolve({
            statusCode: response.statusCode ?? 500,
            body: responseText,
          });
        });
      }
    );

    request.on("error", reject);
    request.setTimeout(10000, () => {
      request.destroy(new Error("Meeting comments API request timed out"));
    });

    request.write(body);
    request.end();
  });
}

export const POST: APIRoute = async ({ request }) => {
  try {
    const data = (await request.json()) as Partial<CommentPayload>;
    const comment = typeof data.comment === "string" ? data.comment.trim() : "";
    const email = typeof data.email === "string" ? data.email.trim() : null;

    if (!comment) {
      return new Response(JSON.stringify({ message: "لطفا نظر خود را وارد کنید." }), {
        status: 400,
        headers: { "content-type": "application/json; charset=utf-8" },
      });
    }

    const payload: CommentPayload = {
      email: email && email.length > 0 ? email : null,
      comment,
    };

    let upstream;
    try {
      upstream = await postComment(payload, true);
    } catch (error) {
      if (!isSelfSignedTlsError(error)) {
        throw error;
      }
      upstream = await postComment(payload, false);
    }

    return new Response(upstream.body || "{}", {
      status: upstream.statusCode,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  } catch (error) {
    console.error(error);
    return new Response(JSON.stringify({ message: "خطا در ارسال نظر. لطفا دوباره تلاش کنید." }), {
      status: 500,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  }
};
