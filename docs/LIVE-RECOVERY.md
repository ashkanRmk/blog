# Reconstruction against the running rahmani.dev build

The reference is the running image tagged b9c4613, not an available Git checkout. Base: f0676cc (local booking feature); 23 published article slugs already match. Do not copy production environment secrets or write to the real PocketBase during verification.

Observed live deltas: free booking entry at /book and its server-side create flow; standalone Zibal payments at /pay, preset links, request, provider callback, mock flow and outcome pages; booking payment handoff; social links at /links. Keep paid consultation/B2B booking, calendars, session management and blog from the base. Use the existing PocketBase and Zibal foundations, preserving the deployed direct_payments collection contract. Recreate user-facing pages with current project components; gate mock handling and verify provider confirmation independently of browser parameters. Reconcile endpoints and exercise success/failure in an isolated runtime and database fixture. Do not treat this branch as the original Git revision or publish it without review.

## Isolated verification

Use Node 22.18+ and this repository's installed dependencies. Use disposable
PocketBase collections (or the in-memory fixture), a loopback `SITE_URL`, and
`ZIBAL_MODE=mock`; explicitly set `ZIBAL_ALLOW_MOCK=1` for the standalone
production build under test. Never copy production credentials into a preview.

```sh
export PB_URL=http://127.0.0.1:19093
export SITE_URL=http://127.0.0.1:19094
export PUBLIC_SUPABASE_URL=http://127.0.0.1:19093
export PUBLIC_SUPABASE_ANON_KEY=recovery-local-only
export ZIBAL_MODE=mock ZIBAL_ALLOW_MOCK=1
pnpm exec astro check
pnpm exec astro build
node --test tests/recovery.test.mjs tests/recovery-integration.mjs
```

The integration test starts the built app and a loopback database fixture.
For browser verification also set `PLAYWRIGHT_MODULE` to an installed Playwright
entry point (and optionally `CHROMIUM_PATH`). It covers desktop and mobile
payment and free booking with all browser requests to outside origins blocked.

## Preview and production cutover

- In a disposable PocketBase add a base collection `direct_payments` and leave
  all five API rules locked (null). Fields: `amount_toman` (number, integer,
  1000–100000000), `description` (text, max 255), `phone` (text, max 11),
  `status` (single select: pending, paid, failed), `zibal_track_id` and
  `zibal_ref_number` (optional text), `paid_at` (optional date). Retain the
  booking collections and unique booked/held slot index from BOOKING.md.
- Before a cutover, inspect the existing production schema (do not recreate
  it), back up the runtime settings and database securely, and verify a preview
  with a sandbox provider and separate calendar. Confirm contact invitations
  and select a rollback target using the saved original image. The test
  fixture does not establish that actual Zibal or Google Calendar accepts
  your production configuration.
- Review public visibility of all tracked files and Git history separately.
  The recovered branch is not a clone of the missing production source.
