import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { test } from "node:test";

const host = "127.0.0.1";
const ephemeral = async () => {
  const probe = createServer();
  probe.listen(0, host);
  await once(probe, "listening");
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));
  return port;
};

test("built recovery app: payment, cancellations, bookable slots and existing paid bookings", {timeout: 30_000}, async t => {
  const records = new Map();
  const bucket = name => {
    if (!records.has(name)) records.set(name, new Map());
    return records.get(name);
  };
  let nextId = 0;
  let paymentWrites = 0;
  const config = {
    session_duration_min: 60, min_lead_hours: 1, booking_window_days: 5, pending_ttl_min: 15,
    price_single_toman: 200000, price_b2b_toman: 600000, price_immediate_toman: 400000,
  };
  const rules = ["sun","mon","tue","wed","thu","fri","sat"].map(weekday => ({weekday, start_time: "09:00", end_time: "16:00"}));
  const pb = createServer(async (req, res) => {
    const url = new URL(req.url, "http://fixture");
    const [, name, key] = /^\/api\/collections\/([a-z_]+)\/records(?:\/([a-z0-9]+))?$/.exec(url.pathname) ?? [];
    const reply = (status, data) => {
      res.writeHead(status, {"content-type": "application/json"});
      res.end(JSON.stringify(data));
    };
    if (url.pathname === "/api/collections/blog_service_accounts/auth-with-password") {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const data = JSON.parse(Buffer.concat(chunks).toString());
      return req.method === "POST" && data.identity === "fixture@example.invalid" && data.password === "fixture-only"
        ? reply(200, {token:"fixture-scoped-token"}) : reply(400, {});
    }
    if (req.headers.authorization !== "fixture-scoped-token") return reply(403, {});
    if (!name) return reply(404, {message: "unexpected fixture URL"});
    const rows = bucket(name);
    if (req.method === "GET" && key) return rows.has(key) ? reply(200, rows.get(key)) : reply(404, {});
    if (req.method === "GET") {
      const filter = url.searchParams.get("filter") ?? "";
      let items = [...rows.values()];
      if (name === "booking_config") items = [config];
      if (name === "availability_rules") items = rules;
      if (name === "bookings" && filter.includes("expires_at <=")) items = [];
      if (name === "booking_slots") {
        const booking = /booking = "([^"]+)"/.exec(filter)?.[1];
        const rival = /id != "([^"]+)"/.exec(filter)?.[1];
        if (booking) items = items.filter(item => item.booking === booking);
        else if (rival) items = items.filter(item => item.id !== rival && item.start_utc === rows.get(rival)?.start_utc && item.state !== "released");
        else items = items.filter(item => item.state === "booked" || item.state === "held");
      }
      return reply(200, {items, page: 1, totalPages: 1});
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const data = JSON.parse(Buffer.concat(chunks).toString());
    if (req.method === "POST") {
      if (name === "booking_slots" && [...rows.values()].some(item => item.start_utc === data.start_utc && item.state !== "released")) return reply(400, {});
      const id = (++nextId).toString(36).padStart(15, "a");
      const item = {id, created: new Date().toISOString(), ...data};
      rows.set(id, item);
      return reply(200, item);
    }
    if (req.method === "PATCH" && rows.has(key)) {
      if (name === "direct_payments" && data.status === "paid") paymentWrites++;
      const item = {...rows.get(key), ...data};
      rows.set(key, item);
      return reply(200, item);
    }
    return reply(404, {});
  });
  pb.listen(0, host);
  await once(pb, "listening");
  t.after(() => new Promise(resolve => pb.close(resolve)));
  const port = await ephemeral();
  const base = `http://${host}:${port}`;
  const child = spawn(process.execPath, ["dist/server/entry.mjs"], {
    env: { PATH: process.env.PATH, NODE_ENV: "production", PB_SERVICE_EMAIL: "fixture@example.invalid", PB_SERVICE_PASSWORD: "fixture-only", HOST: host, PORT: String(port), SITE_URL: base,
      PB_URL: `http://${host}:${pb.address().port}`, ZIBAL_MODE: "mock", ZIBAL_ALLOW_MOCK: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", chunk => { log += chunk; });
  child.on("error", err => { log += String(err); });
  t.after(() => { child.kill(); if (t.signal.aborted) console.error(log); });
  const get = path => fetch(new URL(path, base), {redirect: "manual", signal: AbortSignal.timeout(6000)});
  const post = (path, body) => fetch(new URL(path, base), {
    method: "POST", headers: {"content-type": "application/json"},
    body: JSON.stringify(body), signal: AbortSignal.timeout(6000),
  });
  for (let i=0; ;i++) {
    try { if ((await get("/links")).ok) break; } catch {}
    if (i === 50 || child.exitCode !== null) assert.fail("App did not start: " + log);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  for (const [path, content] of [["/pay", "پرداخت آنلاین"], ["/links", "kollab.ir"], ["/book", "رزرو بدون پرداخت"],
    ["/consult/book", "رزرو جلسه مشاوره"], ["/b2b/book", "data-booking-root"]]) {
    const page = await get(path);
    assert.equal(page.status, 200, path);
    assert.ok((await page.text()).includes(content), path);
  }

  const preset = await get("/pay/5000/demo");
  assert.equal(preset.status, 302);
  assert.equal(preset.headers.get("location"), "/pay?preset_amount=5000&preset_description=demo");
  assert.equal((await post("/api/pay/create", {amount_toman: 999})).status, 400);
  const started = await post("/api/pay/create", {amount_toman: "۱۲٬۰۰۰", description: "fixture", phone: "+989123456789"});
  assert.equal(started.status, 200, await started.clone().text());
  const { paymentUrl } = await started.json();
  const gateway = await get(paymentUrl);
  assert.equal(gateway.status, 200);
  assert.match(await gateway.text(), /پرداخت موفق \(تست\)/);
  const order = [...bucket("direct_payments").values()][0];
  assert.equal(order.phone, "09123456789");
  assert.equal(order.status, "pending");
  const callback = `/api/pay/callback?orderId=${order.id}&trackId=${order.zibal_track_id}`;
  assert.equal((await get(`/pay/success?code=${order.id}`)).headers.get("location"), "/pay/fail");
  assert.equal((await get(callback + "00&success=1")).headers.get("location"), "/pay/fail");
  const canceled = await get(callback + "&success=0");
  assert.match(canceled.headers.get("location"), /^\/pay\/fail\?code=/);
  assert.equal((await get(canceled.headers.get("location"))).status, 200);
  const results = await Promise.all([get(callback + "&success=1"), get(callback + "&success=1")]);
  assert.equal(paymentWrites, 1);
  for (const result of results) assert.equal(result.headers.get("location"), `/pay/success?code=${order.id}`);
  assert.match(await (await get(results[0].headers.get("location"))).text(), /پرداخت موفق بود/);
  assert.equal((await get("/booking/payment-handoff?trackId=https://example.com")).headers.get("location"), "/consult/book");

  const availability = await get("/api/booking/slots");
  assert.equal(availability.status, 200);
  const {slots} = await availability.json();
  assert.ok(slots.length >= 2);
  const contact = {full_name: "Test", email: "fixture@example.invalid", telegram_id: "fixture", description: "Test only"};
  const free = await post("/api/booking/free/create", {...contact, type:"immediate", slots:[slots[0]]});
  assert.equal(free.status, 200, await free.clone().text());
  const { resultUrl } = await free.json();
  const freeOrder = [...bucket("bookings").values()][0];
  assert.equal(freeOrder.type, "single");
  assert.equal(freeOrder.amount_toman, 0);
  assert.equal(freeOrder.status, "paid");
  assert.equal(freeOrder.zibal_track_id, undefined);
  assert.equal([...bucket("booking_slots").values()][0].state, "booked");
  assert.match(await (await get(resultUrl)).text(), /جلسه بدون پرداخت رزرو شد/);
  assert.equal((await post("/api/booking/free/create", {...contact, slots:[slots[0]]})).status, 409);
  const paid = await post("/api/booking/create", {...contact, type:"single", slots:[slots[1]]});
  assert.equal(paid.status, 200, await paid.clone().text());
  assert.equal(new URL((await paid.json()).paymentUrl).pathname, "/booking/mock-gateway");
  assert.equal([...bucket("bookings").values()][1].amount_toman, config.price_single_toman);
  assert.equal((await post("/api/booking/create", null)).status, 400);

  if (process.env.PLAYWRIGHT_MODULE) {
    const {chromium, devices} = (await import(process.env.PLAYWRIGHT_MODULE)).default;
    const browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH});
    t.after(() => browser.close());
    const errors = [];
    for (const isMobile of [false, true]) {
      const context = await browser.newContext(isMobile ? devices["iPhone 13"] : {viewport: {width: 1280, height: 800}});
      await context.route("**/*", route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(base + "/pay/18000/demo");
      assert.equal(await page.locator("form[data-direct-pay] [name=description]").inputValue(), "demo");
      await page.locator("[name=amount_toman]").fill("۲۵٬۰۰۰");
      await page.locator("[name=phone]").fill("+989123456789");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "payment page fits viewport");
      await page.getByRole("button", {name: "پرداخت", exact: true}).click();
      await page.waitForURL("**/pay/mock-gateway?*");
      await page.getByRole("link", {name: "پرداخت موفق (تست)"}).click();
      await page.waitForURL("**/pay/success?*");
      await page.goto(base + "/book");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "booking page fits viewport");
      await page.locator("button[data-day]").first().click();
      await page.locator("button[data-slot]").first().click();
      await page.locator("[data-time-continue]").click();
      for (const [field, value] of Object.entries(contact)) await page.locator(`form[data-booking-form] [name=${field}]`).fill(value);
      await page.getByRole("button", {name: "رزرو بدون پرداخت"}).click();
      await page.waitForURL("**/booking/result?*");
      assert.match(await page.locator("body").innerText(), /جلسه بدون پرداخت رزرو شد/);
      await context.close();
    }
    assert.deepEqual(errors, [], "no client-side exceptions");
    t.diagnostic("Chromium desktop and mobile touch viewport passed both flows.");
  }
});
