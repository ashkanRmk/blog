import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("the configured blog service role does not fall back to superuser", async () => {
  const code = await readFile(new URL("../src/lib/server/pocketbase.ts", import.meta.url), "utf8");
  assert.match(code, /PB_SERVICE_EMAIL/);
  assert.match(code, /PB_SERVICE_PASSWORD/);
  assert.match(code, /blog_service_accounts\/auth-with-password/);
  assert.match(code, /if \(serviceEmail \|\| servicePassword\)/);
  assert.match(code, /allowSelfSigned:\s*false/);
});
