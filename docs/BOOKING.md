# Booking system — setup & operations

In-site booking flow for `/consult` and `/b2b`: Shamsi calendar of free slots (Tehran time), Persian booking form, Zibal payment (with a mock mode for testing), Google Calendar events with Meet links, and an admin list at `/sessions/list`.

Session types: **جلسه مشاوره** (`single`, pick a slot ≥ 3 days out), **جلسه فوری** (`immediate`, no calendar at checkout — coordinated on Telegram, higher price, then you set the agreed time from `/sessions/list`), **مشاوره B2B** (`b2b`, own price, pick a slot).

## 1. PocketBase collections (create these at https://pocket.devsquad.ir/_/)

Create every collection as a **Base collection**.

> ⚠️ **API rules must be LOCKED, not empty.** In PocketBase an *empty* rule text field means **anyone on the internet** can call that operation; "locked" (click the padlock so it reads *Set superusers only*) means superuser-only. All five collections need every rule (List, View, Create, Update, Delete) **locked** — the Astro server talks to PocketBase as superuser via `PB_ADMIN_EMAIL` / `PB_ADMIN_PASSWORD`, so nothing needs public access.

### 1.1 `booking_config` — singleton (create exactly ONE record)

| field | type | notes / initial value |
|---|---|---|
| `session_duration_min` | Number | `60` |
| `min_lead_hours` | Number | `72` (= regular booking opens 3 days out) |
| `booking_window_days` | Number | `30` (how far ahead the calendar shows) |
| `pending_ttl_min` | Number | `20` (minutes a pending payment holds its slots) |
| `price_single_toman` | Number | price of جلسه مشاوره, in Toman |
| `price_immediate_toman` | Number | price of جلسه فوری (higher) |
| `price_b2b_toman` | Number | price of مشاوره B2B |

Changing prices/availability config here takes effect immediately — no redeploy.

### 1.2 `availability_rules` — weekly availability (create one record per time range)

| field | type | notes |
|---|---|---|
| `weekday` | Select (single) | values: `sat`, `sun`, `mon`, `tue`, `wed`, `thu`, `fri` |
| `start_time` | Plain text | `"16:00"` — Tehran wall clock, `HH:mm` |
| `end_time` | Plain text | `"20:00"` — must be after `start_time` |
| `active` | Bool | uncheck to disable a rule without deleting it |

Multiple records per weekday are allowed (e.g. a morning and an evening range). Slots are generated on a fixed grid: `start_time`, `start_time + duration`, … while the whole session fits before `end_time`.

### 1.3 `bookings` — one record per purchase

| field | type | notes |
|---|---|---|
| `type` | Select (single) | `single`, `immediate`, `b2b` |
| `full_name` | Plain text | |
| `company_name` | Plain text | b2b only |
| `email` | Email, **required** | |
| `telegram_id` | Plain text, **required** | |
| `description` | Plain text, **required** | |
| `amount_toman` | Number | computed server-side |
| `status` | Select (single) | `pending`, `paid`, `failed`, `canceled`, `expired` |
| `zibal_track_id` | Plain text | |
| `zibal_ref_number` | Plain text | |
| `paid_at` | Date | |
| `expires_at` | Date | pending-hold deadline |

The record `id` doubles as the Zibal `orderId`.

### 1.4 `booking_slots` — one record per reserved time (an `immediate` booking gets one only once you set its time from `/sessions/list`)

| field | type | notes |
|---|---|---|
| `booking` | Relation → `bookings`, **required**, single, **cascade delete** | |
| `start_utc` | Date | |
| `end_utc` | Date | |
| `state` | Select (single) | `held`, `booked`, `released`, `conflict` |
| `gcal_status` | Select (single) | `pending`, `created`, `failed`, `skipped` |
| `gcal_event_id` | Plain text | |
| `meet_link` | URL | |

**IMPORTANT — race guard.** In the collection editor open **Indexes** → **New index**, and paste this SQL (it prevents two clients from ever holding/booking the same instant):

```sql
CREATE UNIQUE INDEX `idx_active_slot` ON `booking_slots` (`start_utc`) WHERE `state` = 'held' OR `state` = 'booked'
```

⚠️ Write the condition with `OR`, **not** `state IN ('held','booked')`. PocketBase parses the statement with a greedy regex that backtracks to the *last* `)` in the string, so any parentheses inside the `WHERE` clause get swallowed into the column list and the dashboard rejects it with *"Invalid CREATE INDEX expression"*. Also do not append a trailing `;`.

The application also performs a post-write duplicate check, so double-booking is caught even without this index — but the index is the authoritative guard and removes a small race window, so add it.

### 1.5 `payment_logs` — audit trail

| field | type |
|---|---|
| `booking` | Relation → `bookings` (single) |
| `stage` | Select (single): `request`, `callback`, `verify`, `inquiry` |
| `payload` | JSON |

## 2. Environment variables

See `.env.example`. Local dev: put values in `.env` (the Astro dev server loads it; `src/lib/server/env.ts` reads `process.env` first and falls back to `import.meta.env`, so the same names work in dev and in Docker). Production: copy to `.env.runtime` next to `docker-compose.yml` (it is gitignored and loaded via `env_file`).

`PB_ADMIN_EMAIL` / `PB_ADMIN_PASSWORD` are **required** once the collections are locked. Without them the booking pages render a Persian "temporarily unavailable" notice and the server logs a warning.

| var | purpose |
|---|---|
| `PB_URL` | PocketBase base URL (default `https://pocket.devsquad.ir`) |
| `PB_ADMIN_EMAIL` / `PB_ADMIN_PASSWORD` | PocketBase superuser |
| `SITE_URL` | public origin — builds the Zibal `callbackUrl` (e.g. `https://rahmani.dev`) |
| `ZIBAL_MODE` | `mock` (no gateway — local fake page), `sandbox` (merchant `zibal`), `live` |
| `ZIBAL_MERCHANT` | your merchant key (live mode only) |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` / `GOOGLE_REFRESH_TOKEN` | Calendar API access (below) |
| `GOOGLE_CALENDAR_ID` | usually `primary` |
| `ADMIN_PASSWORD` | password for `/sessions/list` |
| `SESSION_SECRET` | random 32+ bytes (`openssl rand -hex 32`) — signs the admin cookie |

Until the Google vars are set, the flow still works: availability skips the Google busy check and calendar events are marked `failed` so you can retry them later from `/sessions/list`.

## 3. Google Calendar one-time setup

Do all of this while signed in to the **Google account that owns the calendar** (the one whose free/busy blocks slots and where session events appear).

### Step 1 — create a project
1. Open <https://console.cloud.google.com>.
2. Click the project dropdown in the top bar → **New project**.
3. Name it anything (e.g. `rahmani-booking`) → **Create**, then make sure it is the selected project.

### Step 2 — enable the Calendar API
1. Left menu → **APIs & Services → Library** (or go to <https://console.cloud.google.com/apis/library>).
2. Search **Google Calendar API** → open it → **Enable**.

### Step 3 — configure the OAuth consent screen
1. Left menu → **APIs & Services → OAuth consent screen**.
2. User type **External** → **Create**.
3. Fill only the required fields: App name (e.g. `Rahmani Booking`), User support email (your address), Developer contact email (your address) → **Save and continue**.
4. **Scopes**: skip (the script requests them at runtime) → **Save and continue**.
5. Finish the wizard, then back on the OAuth consent screen page click **Publish app** → confirm, so **Publishing status = In production**.
   ⚠️ This step matters: while the app is in *Testing*, Google expires refresh tokens after **7 days** and the calendar integration silently dies. Publishing does **not** require Google verification for your own account — you will just see an "unverified app" warning once during consent, which you can pass via **Advanced → Go to … (unsafe)**.

### Step 4 — create the OAuth client (this gives you the ID and secret)
1. Left menu → **APIs & Services → Credentials**.
2. **+ Create credentials → OAuth client ID**.
3. **Application type: Web application** (not Desktop — the script runs a local web redirect).
4. Name it e.g. `booking-cli`.
5. Under **Authorized redirect URIs** → **+ Add URI** → paste exactly:
   ```
   http://localhost:8765/callback
   ```
   It must match character for character, or Google returns `redirect_uri_mismatch`.
6. **Create**. A dialog shows **Client ID** and **Client secret** — copy both (you can reopen the client later to see them again, or download the JSON).

### Step 5 — exchange them for a refresh token
Run this locally (the script has no dependencies and is never deployed):

```bash
node scripts/google-oauth-setup.mjs <client_id> <client_secret>
```

It prints a consent URL. Open it in a browser **signed in to the calendar owner account**, approve (pass the unverified-app warning if shown), and the terminal prints the four values to put in your env:

```
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
GOOGLE_REFRESH_TOKEN=...
GOOGLE_CALENDAR_ID=primary
```

`GOOGLE_CALENDAR_ID=primary` means the account's main calendar. To use a different one: Google Calendar → that calendar's **Settings and sharing → Integrate calendar → Calendar ID**, and paste that value instead.

### Step 6 — restart and confirm
Restart the app, then make a test booking in mock mode. On success the event appears on your calendar with the Meet link, and Google emails the invite to the client (`sendUpdates=all`). If something is wrong, `/sessions/list` shows «تقویم ایجاد نشد» with a retry button and the server log has the exact Google error.

Troubleshooting: `invalid_grant` = the refresh token was revoked or expired (re-run step 5, and check the app is Published); `redirect_uri_mismatch` = the URI in step 4.5 differs; `insufficientPermissions` = the Calendar API is not enabled on the selected project.

## 4. Testing the whole flow without a Zibal key (mock mode)

1. `.env`: set `ZIBAL_MODE=mock`, `SITE_URL=http://localhost:4321`, PocketBase creds, `ADMIN_PASSWORD`, `SESSION_SECRET`.
2. Seed PocketBase: the `booking_config` record + a few `availability_rules`.
3. `pnpm dev` → open `/consult/book` (or `/b2b/book`).
4. Pick a type/slots, fill the form, click «رزرو و پرداخت» → you land on the local fake gateway (`/booking/mock-gateway`) → choose «پرداخت موفق (تست)» or «انصراف».
5. The real callback/verify/finalize path runs exactly as in production; check `/booking/result`, PocketBase records, and `/sessions/list`.

Going live later: set `ZIBAL_MODE=live` + `ZIBAL_MERCHANT=<your key>` (or `sandbox` first — Zibal's shared test merchant, real gateway pages, no real money). No code changes.

## 5. Operations notes

- **Slot holds**: a pending booking holds its slots for `pending_ttl_min` minutes. Expired holds are swept lazily at the next booking attempt; before releasing, the server asks Zibal (inquiry) whether the user actually paid — lost callbacks are finalized as paid instead of released.
- **Conflicts**: if someone pays *after* their hold expired and the slot was re-sold, the booking stays `paid` and the slot is flagged `تداخل زمانی` on `/sessions/list` — resolve manually (reschedule or refund from the Zibal panel).
- **Calendar failures** never block a payment; the slot shows «تقویم ایجاد نشد» with a retry button on `/sessions/list`.
- **`immediate` bookings** arrive with no slot and no calendar event — the badge «نیاز به هماهنگی تلگرام» reminds you to DM the client within ~2 days. If their payment callback is lost they are reconciled by the same sweep (Zibal inquiry) as slot bookings.
- **Setting a session time by hand** (`POST /api/booking/admin/set-time`, the «تعیین زمان جلسه» button): shown on any **paid** booking that has no active slot — a جلسه فوری you just agreed on Telegram, or a session whose slot was released. It opens the same Shamsi calendar as the public flow but **deliberately bypasses every availability rule**: min lead hours, booking window, weekday/working-hour rules, and both the PocketBase and Google busy checks. Any day from today on and any minute of the day is accepted, so double-check the time before submitting. It then creates the slot as `booked` and the Google event, so the client gets the invite and Meet link by email like everyone else.
  - The one limit that still applies is the `idx_active_slot` unique index: a start time *exactly* equal to another held/booked slot is rejected («تداخل داره») — shift it by a minute or free the other slot. Overlapping-but-offset times are allowed on purpose.
  - It is **set-once**: to change a time afterwards, edit the event in Google Calendar and the `booking_slots` record in PocketBase.
- `payment_logs` keeps every gateway payload for dispute debugging.
- **Google connection health** is shown at the top of `/sessions/list`: a green line when the refresh token works, a red banner (with the exact Google error and the command to mint a new token) when it doesn't, and an amber warning counting paid sessions whose calendar event is still missing. The probe performs a real refresh-token grant and caches the verdict for 5 minutes.
- A refresh token for a **published** app does not expire on a timer. It is invalidated by: revoking access in the Google account, deleting/rotating the OAuth client or secret, six months of no API calls, or switching the consent screen back to *Testing*. Changing your Google account password does **not** revoke it (no Gmail scopes).
- **Concurrency**: payment callback, sweep and admin actions on the same booking are serialized by an in-process lock — this assumes a **single node process** (the standalone adapter in one container). If you ever scale to multiple replicas, revisit `src/lib/server/booking-lock.ts`.
- **Rate limits** (in-process, per IP): booking creation 8/10min, admin login attempts 10/15min. Behind a reverse proxy make sure `X-Forwarded-For` is set, or all visitors share one bucket. For serious abuse protection add limits at the proxy too.
- **Changing `session_duration_min` or rule times** is safe: existing bookings block any *overlapping* new slot (interval check), not just identical start times.
- The payment callback is fail-closed: requests whose `trackId` doesn't exactly match the one stored at request time change nothing.

### Scoped database login

The blog authenticates with a dedicated record in the locked
`blog_service_accounts` auth collection. Set `PB_SERVICE_EMAIL` and
`PB_SERVICE_PASSWORD` as runtime-only secrets. The app does not use or
fall back to PocketBase superuser credentials and requires a valid TLS chain
for its PocketBase connection.

All unrelated collections are untouched. For the six server-side
collections, match the dedicated auth collection ID
(`@request.auth.collectionId = "<auth collection id>"`) on only these rules:

| Collection | Allowed actions |
| --- | --- |
| booking_config, availability_rules | list, view |
| bookings, booking_slots | list, view, create, update |
| direct_payments | view, create, update |
| payment_logs | create |

Keep deletes locked. Keep the service auth collection's record CRUD and
management locked and use a unique secret. New payment gateway collections
must not grant this role access. Verify the app works with the new account
before revoking the old credential. Retain a human administrator in a
separate session to rotate any formerly shared superuser credential;
removing the old environment variables alone is not revocation.

### Consultation checkout cutover

The runtime flag `CONSULT_PAYMENT_ENABLED=1` affects new regular and urgent paid consultation bookings on rahmani.dev only. Prices still come from `booking_config` (currently 4,500,000 and 5,700,000 toman). Free reservations, B2B, standalone payments, Zibal verification, and old links keep their prior paths. Rollback is disabling the flag and redeploying the blog; leave the gateway credentials, webhook and old routing in place so already issued orders can finish.

Provision an independent merchant on the approved Blu receiving account. For automatic confirmation, use a unique amount discounted by 10–990 rial in 10-rial steps, a 20-minute window and 24-hour amount quarantine. Only turn on the gateway merchant's authenticated SMS policy once the receiving account has a single active authorized Blu device tied to the owner's bank-only automation. Exact-price mode instead requires manual bank reconciliation and `autoAccept=false`. Stale, late, reused or ambiguous amounts must stay unconfirmed; reconcile those against a matching bank reference.

Register the signed callback at `https://rahmani.dev/api/booking/gateway-webhook` and exact return URL `https://rahmani.dev/api/booking/gateway-return`. Provision the signing secret only via protected runtime variables on both services; provision the merchant API credential only to the blog server. Never commit secrets, log checkout URLs, or place credentials into build-time/public variables. Keep callback hostname verification and public IPv4 pinning. A separate merchant intentionally does not require a change to workshop pricing, device filtering, or merchant settings.

The existing `bookings.zibal_track_id` text field contains a numeric legacy/Zibal reference or a disjoint `gateway:<payment-id>` reference (with the authorized rial amount appended for adjusted checkouts), to avoid a shared data migration. Browser returns and signed outbox callbacks query the merchant API; the order, payment ID and reserved amount must all match. Only a current Paid state backed by bank reconciliation or the explicit authenticated SMS policy can fulfill. An uncertain notification or unavailable gateway never marks a booking paid. The scoped PocketBase account still only writes the existing booking records.

Verification: run `pnpm build` then `node --test tests/*.mjs`. The built SSR test uses disposable fixtures, not live transfer, attendee data or real calendar invitations.
