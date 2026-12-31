// Run separately from the web app. Input is a JSON array of legacy comment rows.
import { readFileSync } from "node:fs";

const { PB_URL, PB_MIGRATION_TOKEN } = process.env;
if (!PB_URL || !PB_MIGRATION_TOKEN) throw new Error("Set PB_URL and a temporary PB_MIGRATION_TOKEN");

const aliases = new Map([
  ["which_language_should_learn", "which-language-should-learn"],
  ["programming_terms", "programming-terms"],
  ["sweet_python", "sweet-python"],
  ["uni_projects", "uni-projects"],
  ["تفریح-با-گیت", "fun-with-git"],
]);

function legacyId(value) {
  if (!Number.isSafeInteger(value) || value <= 0 || value >= 1e14) throw new Error("Invalid legacy ID");
  return "s" + String(value).padStart(14, "0");
}

const rows = JSON.parse(readFileSync(0, "utf8"));
const comments = rows.map(row => ({
  id: legacyId(row.id),
  legacy_id: row.id,
  legacy_slug: row.post_slug,
  post_slug: aliases.get(decodeURIComponent(row.post_slug)) ?? row.post_slug,
  created_at: new Date(row.created_at).toISOString().replace("T", " "),
  name: row.name,
  email: row.email ?? "",
  body: row.body,
  parent: row.parent == null ? "" : legacyId(row.parent),
}));

// Insert parents first, even when the export is unordered. Reject cycles before writing.
const byId = new Map(comments.map(comment => [comment.id, comment]));
if (byId.size !== comments.length) throw new Error("Duplicate legacy ID");
const levels = [];
for (const comment of comments) {
  let depth = 0;
  let current = comment;
  while (current.parent) {
    current = byId.get(current.parent);
    if (!current || current.post_slug !== comment.post_slug || ++depth >= comments.length) {
      throw new Error("Invalid reply chain for " + comment.id);
    }
  }
  (levels[depth] ??= []).push(comment);
}

async function api(path, body, method = body ? "POST" : "GET") {
  const response = await fetch(new URL("/api/collections" + path, PB_URL), {
    method,
    headers: { authorization: PB_MIGRATION_TOKEN, "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  if (response.status === 404 && path === "/blog_comments" && !body) return null;
  if (!response.ok) {
    const error = await response.json();
    throw new Error(path + " " + response.status + ": " + error.message + " " + JSON.stringify(error.data));
  }
  return response.json();
}

const service = await api("/blog_service_accounts");
if (service.type !== "auth") throw new Error("Missing blog service auth collection");
const rule = '@request.auth.collectionId = "' + service.id + '"';
const collection = await api("/blog_comments") ?? await api("", {
  id: "blogcomments001",
  name: "blog_comments",
  type: "base",
  listRule: rule,
  viewRule: rule,
  createRule: rule,
  updateRule: null,
  deleteRule: null,
  fields: [
    { name: "post_slug", type: "text", required: true, max: 255 },
    { name: "created_at", type: "date", required: true },
    { name: "name", type: "text", required: true, max: 80 },
    { name: "email", type: "text", max: 120 },
    { name: "body", type: "text", required: true, max: 10000 },
    { name: "legacy_id", type: "number", onlyInt: true },
    { name: "legacy_slug", type: "text", max: 255 },
  ],
  indexes: [
    "CREATE INDEX idx_blog_comments_thread ON blog_comments (post_slug, created_at, id)",
    "CREATE UNIQUE INDEX idx_blog_comments_source ON blog_comments (legacy_id) WHERE legacy_id > 0",
  ],
});
if (collection.listRule !== rule || collection.viewRule !== rule || collection.createRule !== rule ||
    collection.updateRule !== null || collection.deleteRule !== null) {
  throw new Error("Unexpected blog_comments access rules");
}

// A self-relation can only be added once the collection exists.
if (collection.id !== "blogcomments001") throw new Error("Unexpected collection ID");
let parent = collection.fields.find(field => field.name === "parent");
if (!parent) {
  const updated = await api("/blog_comments", {
    fields: [...collection.fields, { name: "parent", type: "relation", collectionId: collection.id, maxSelect: 1 }],
  }, "PATCH");
  parent = updated.fields.find(field => field.name === "parent");
}
if (parent?.collectionId !== collection.id || parent.maxSelect !== 1) {
  throw new Error("Unexpected parent relation");
}

async function readBack() {
  const records = new Map();
  for (let page = 1; ; page++) {
    const result = await api("/blog_comments/records?sort=id&perPage=200&page=" + page);
    for (const record of result.items) records.set(record.id, record);
    if (page >= result.totalPages) return records;
  }
}

function verify(expected, actual) {
  for (const key of Object.keys(expected)) {
    if (actual?.[key] !== expected[key]) throw new Error("Mismatch at " + expected.id + "." + key);
  }
}

const existing = await readBack();
for (const comment of comments) {
  if (existing.has(comment.id)) verify(comment, existing.get(comment.id));
}
let inserted = 0;
for (const level of levels) {
  const pending = level.filter(comment => !existing.has(comment.id));
  for (let i = 0; i < pending.length; i += 4) {
    await Promise.all(pending.slice(i, i + 4).map(async comment => {
      verify(comment, await api("/blog_comments/records", comment));
      inserted++;
    }));
  }
}
const saved = await readBack();
for (const comment of comments) verify(comment, saved.get(comment.id));
console.log({ inserted, verified: comments.length, replies: comments.filter(c => c.parent).length,
  posts: new Set(comments.map(c => c.post_slug)).size, total: saved.size });
