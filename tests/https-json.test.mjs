import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { httpsJson } from "../src/lib/server/https-json.ts";

test("PocketBase JSON preserves Persian characters split across network chunks", async t => {
  const record = { name: "خواننده", body: "دیدگاه فارسی" };
  const bytes = Buffer.from(JSON.stringify(record));
  const split = bytes.indexOf(record.body) + 1;
  const server = createServer(async (_request, response) => {
    response.write(bytes.subarray(0, split));
    await delay(30);
    response.end(bytes.subarray(split));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());

  const result = await httpsJson(`http://127.0.0.1:${server.address().port}/comments`);
  assert.deepEqual(result.json, record);
});
