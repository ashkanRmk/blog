import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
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
  const gatewayOrders = new Map();
  const signing = "test-only-key-never-use-in-production-0000";
  const merchant = "test-consult-merchant-key";
  const gatewayApi = createServer(async (req,res) => {
    const reply = (status, info) => res.writeHead(status, {"content-type":"application/json"}).end(JSON.stringify(info));
    if (req.headers["x-payment-key"] !== merchant) return reply(401, {});
    if (req.method === "POST" && req.url === "/api/payments/v1/create") {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const order = JSON.parse(Buffer.concat(chunks));
      assert.equal(order.returnUrl, "https://rahmani.dev/api/booking/gateway-return");
      const paymentId = "pay" + gatewayOrders.size.toString().padStart(12,"0");
      const info = { paymentId, orderId:order.orderId, original:order.amount, payable:order.amount - 670, currency:"IRR",
        expires:Date.now()+900000, status:"Pending", checkoutUrl:"https://pay.devsquad.ir/#" + "a".repeat(48) };
      gatewayOrders.set(paymentId, info);
      return reply(200, info);
    }
    const id = /^\/api\/payments\/v1\/([a-z0-9]+)\/verify$/.exec(req.url)?.[1];
    return gatewayOrders.has(id) ? reply(200, gatewayOrders.get(id)) : reply(404, {});
  });
  gatewayApi.listen(0,host); await once(gatewayApi,"listening");
  t.after(() => new Promise(resolve => gatewayApi.close(resolve)));

  const config = {
    session_duration_min: 60, min_lead_hours: 1, booking_window_days: 5, pending_ttl_min: 15,
    price_single_toman: 4500000, price_b2b_toman: 600000, price_immediate_toman: 5700000,
  };
  const rules = ["sun","mon","tue","wed","thu","fri","sat"].map(weekday => ({weekday, start_time: "09:00", end_time: "16:00"}));
  let scopedToken;
  let tokenExpiresAt = 0;
  let authorizationCount = 0;
  const makeToken = () => {
    authorizationCount++;
    const exp = Math.floor(Date.now() / 1000) + (authorizationCount === 1 ? 3 : 3600);
    tokenExpiresAt = exp * 1000;
    return [Buffer.from(JSON.stringify({alg:"HS256",typ:"JWT"})).toString("base64url"),
      Buffer.from(JSON.stringify({exp,nonce:authorizationCount})).toString("base64url"), "fixture"].join(".");
  };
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
        ? reply(200, {token:scopedToken = makeToken()}) : reply(400, {});
    }
    if (req.headers.authorization !== scopedToken || Date.now() >= tokenExpiresAt) {
      // PocketBase list rules intentionally return an empty 200 for unauthenticated requests.
      if (req.method === "GET" && name && !key) return reply(200, {items:[],page:1,totalPages:0});
      return reply(403, {});
    }
    if (!name) return reply(404, {message: "unexpected fixture URL"});
    const rows = bucket(name);
    if (req.method === "GET" && key) return rows.has(key) ? reply(200, rows.get(key)) : reply(404, {});
    if (req.method === "GET") {
      const filter = url.searchParams.get("filter") ?? "";
      let items = [...rows.values()];
      if (name === "blog_comments") {
        const slug = /^post_slug = "([^"]+)"$/.exec(filter)?.[1];
        items = items.filter(item => item.post_slug === slug);
      }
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
      if (name === "bookings" && data.email === "bad@example.1") {
        return reply(400, {message:"Failed to create record.",data:{email:{code:"validation_invalid_email",message:"must be a valid email address"}}});
      }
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
      PB_URL: `http://${host}:${pb.address().port}`, CONSULT_PAYMENT_ENABLED:"1",
      CONSULT_PAYMENT_API:`http://${host}:${gatewayApi.address().port}`, CONSULT_PAYMENT_KEY:merchant,
      CONSULT_PAYMENT_SIGNING_SECRET:signing, CONSULT_PAYMENT_RETURN_URL:"https://rahmani.dev/api/booking/gateway-return",
      ZIBAL_MODE: "mock", ZIBAL_ALLOW_MOCK: "1" },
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
  const initialBooking = await get("/consult/book");
  assert.match(await initialBooking.text(), /data-booking-root/, "initial booking must load");
  assert.equal(authorizationCount, 1);
  await new Promise(resolve => setTimeout(resolve, Math.max(0, tokenExpiresAt - Date.now() + 100)));
  const afterExpiry = await get("/consult/book");
  assert.match(await afterExpiry.text(), /data-booking-root/, "booking must remain available after cached JWT expires");
  assert.equal(authorizationCount, 2, "expired scoped credential must be renewed");

  await t.test("post comments keep emails private and replies on the same post", async () => {
    const input = { post_slug: "me", name: "Reader", email: "reader@example.test", body: "سلام" };
    const submit = changes => post("/api/comments", { ...input, ...changes });
    const read = async slug => (await get("/api/comments?post_slug=" + slug)).json();
    assert.equal((await submit({ email: "invalid" })).status, 400);
    assert.equal((await submit({ body: "x".repeat(1001) })).status, 400);
    assert.equal((await submit({ post_slug: "unpublished-post" })).status, 404);
    assert.equal((await submit({ created_at: "2000-01-01", legacy_id: 9 })).status, 201);
    const [root] = await read("me");
    assert.equal(root.parent, null);
    assert.equal(root.body, input.body);
    assert.ok(!("email" in root));
    assert.ok(!root.created_at.startsWith("2000"));
    const stored = bucket("blog_comments").get(root.id);
    assert.equal(stored.email, input.email);
    assert.ok(!("legacy_id" in stored));
    assert.equal((await submit({ parent: "s00000000000010" })).status, 400);
    assert.equal((await submit({ parent: root.id, post_slug: "gymnastic" })).status, 400);
    assert.equal((await submit({ parent: root.id })).status, 201);
    const thread = await read("me");
    assert.equal(thread.length, 2);
    assert.equal(thread[1].parent, root.id);
    assert.deepEqual(await read("gymnastic"), []);
  });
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
  const invalidEmail = await post("/api/booking/create", {...contact, type:"single", slots:[slots[1]], email:"bad@example.1"});
  assert.equal(invalidEmail.status, 400);
  const invalidEmailResult = await invalidEmail.json();
  assert.equal(invalidEmailResult.field, "email");
  assert.match(invalidEmailResult.message, /ایمیل/);
  assert.equal(gatewayOrders.size, 0);
  const paid = await post("/api/booking/create", {...contact, type:"single", slots:[slots[1]]});
  assert.equal(paid.status, 200, await paid.clone().text());
  assert.equal(new URL((await paid.json()).paymentUrl).origin, "https://pay.devsquad.ir");
  const regular = [...bucket("bookings").values()][1];
  assert.equal(regular.amount_toman, config.price_single_toman);
  const first = [...gatewayOrders.values()][0];
  assert.equal(first.original, config.price_single_toman * 10);
  assert.equal(regular.status, "pending");
  const cookie = paid.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie);
  const back = () => fetch(base + "/api/booking/gateway-return", {headers:{cookie},redirect:"manual"});
  const notify = (target, auth = true) => {
    const raw = JSON.stringify({merchantOrderId:target.orderId,paymentId:target.paymentId});
    return fetch(base + "/api/booking/gateway-webhook", {method:"POST", headers:{"content-type":"application/json",
      "x-payment-signature":auth ? createHmac("sha256",signing).update(raw).digest("hex") : "0".repeat(64)}, body:raw});
  };
  assert.equal((await notify(first,false)).status, 401);
  assert.equal((await notify({...first,paymentId:"pay111111111111"})).status, 409);
  assert.equal((await get("/api/booking/gateway-return")).headers.get("location"), "/consult/book");
  assert.equal((await get(`/api/booking/callback?orderId=${regular.id}&trackId=${encodeURIComponent(regular.zibal_track_id)}&success=0`)).status,302);
  assert.equal(bucket("bookings").get(regular.id).status,"pending");
  first.status = "Paid";
  first.evidence = "sms_policy";
  assert.equal((await notify(first)).status, 204);
  assert.equal(bucket("bookings").get(regular.id).status,"pending");
  first.trackingCode = "PAY-" + first.paymentId;
  first.evidence = "merchant_sms_policy";
  first.detected = Date.parse(regular.created) - 1000;
  first.paidAt = first.detected;
  assert.equal((await notify(first)).status, 204);
  assert.equal(bucket("bookings").get(regular.id).status,"pending");
  first.detected = Date.now();
  first.paidAt = first.detected;
  first.payable -= 10;
  assert.equal((await notify(first)).status, 409);
  assert.equal(bucket("bookings").get(regular.id).status,"pending");
  first.payable += 10;
  first.original += 10;
  assert.equal((await notify(first)).status, 409);
  first.original -= 10;
  const applied = await Promise.all([notify(first),notify(first),back()]);
  assert.deepEqual(applied.map(r=>r.status), [204,204,303]);
  assert.equal(bucket("bookings").get(regular.id).status,"paid");
  assert.equal([...bucket("booking_slots").values()].find(s=>s.booking===regular.id).state,"booked");
  assert.match(await (await get(applied[2].headers.get("location"))).text(), /رزروت ثبت شد/);
  const immediate = await post("/api/booking/create", {...contact, type:"immediate", slots:[]});
  assert.equal(immediate.status, 200);
  const second = [...gatewayOrders.values()][1];
  assert.equal(second.original, config.price_immediate_toman*10);
  second.status = "Cancelled";
  assert.equal((await notify(second)).status, 204);
  assert.equal(bucket("bookings").get(second.orderId).status,"canceled");
  const expiring = await post("/api/booking/create", {...contact, type:"single", slots:[slots[2]]});
  assert.equal(expiring.status, 200);
  const third = [...gatewayOrders.values()][2];
  third.status = "Expired";
  assert.equal((await notify(third)).status, 204);
  assert.equal(bucket("bookings").get(third.orderId).status,"expired");
  assert.equal([...bucket("booking_slots").values()].find(s=>s.booking===third.orderId).state,"released");
  const b2b = await post("/api/booking/create",{...contact,type:"b2b",company_name:"Fixture",slots:[slots[3]]});
  assert.equal(b2b.status,200);
  assert.equal(new URL((await b2b.json()).paymentUrl).pathname, "/booking/mock-gateway");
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
