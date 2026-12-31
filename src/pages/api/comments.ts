import type { APIRoute } from "astro";
import { getEntry } from "astro:content";
import { pbCreate, pbGetOne, pbList, PbRequestError } from "@lib/server/pocketbase";
import type { Comment } from "../../types/comments";

const collection = "blog_comments";

async function publishedPost(slug: string) {
  if (!/^[a-z0-9_/-]{1,255}$/i.test(slug)) return false;
  const post = await getEntry("blog", slug);
  return post && !post.data.draft;
}

function unavailable(error: unknown) {
  console.error("Comment storage failed", error instanceof PbRequestError ? error.status : "unavailable");
  return new Response(null, { status: 503 });
}

export const GET: APIRoute = async ({ url }) => {
  const slug = url.searchParams.get("post_slug") ?? "";
  if (!(await publishedPost(slug))) return new Response(null, { status: 404 });

  try {
    const records = await pbList<Comment>(collection, {
      filter: `post_slug = "${slug}"`,
      sort: "created_at,id",
    });
    // Only these fields may be returned to readers. PocketBase stores email privately.
    const comments = records.map(({ id, created_at, name, post_slug, body, parent }) => ({
      id, created_at: new Date(created_at).toISOString(), name, post_slug, body, parent: parent || null,
    }));
    return Response.json(comments, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return unavailable(error);
  }
};

export const POST: APIRoute = async ({ request }) => {
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
    return new Response(null, { status: 415 });
  }
  const input = await request.json().catch(() => null);
  const name = typeof input?.name === "string" ? input.name.trim() : "";
  const email = typeof input?.email === "string" ? input.email.trim() : "";
  const body = typeof input?.body === "string" ? input.body.trim() : "";
  const slug = input?.post_slug;
  const parent = input?.parent ?? null;
  if (
    !name || name.length > 80 || !body || body.length > 1000 ||
    email.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    typeof slug !== "string" ||
    (parent !== null && (typeof parent !== "string" || !/^[a-z0-9]{15}$/.test(parent)))
  ) {
    return new Response(null, { status: 400 });
  }
  if (!(await publishedPost(slug))) return new Response(null, { status: 404 });

  try {
    if (parent) {
      const target = await pbGetOne<Comment>(collection, parent);
      if (target.post_slug !== slug) return new Response(null, { status: 400 });
    }
    await pbCreate(collection, {
      name, email, body, post_slug: slug, parent: parent ?? "", created_at: new Date().toISOString(),
    });
    return new Response(null, { status: 201 });
  } catch (error) {
    if (error instanceof PbRequestError && parent && error.status === 404) {
      return new Response(null, { status: 400 });
    }
    return unavailable(error);
  }
};
