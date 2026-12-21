# Consultation payment cutover

- Exercise the existing built booking entrypoints using synthetic records and a local payment API fixture first. Preserve consultation prices from booking_config, plus free, B2B and all existing Zibal callbacks.
- Add server-only gateway creation and verification; bind gateway ID durably on the booking before redirect, and use the gateway expiry. Route only regular and immediate requests to the dedicated merchant when explicitly enabled.
- Re-read the authoritative payment on signed webhook, browser return and administrative reconciliation. Fulfill once under the booking lock, only after bank reconciliation and exact matching of amount, currency and both IDs. Keep late/review cases visible; never clear paid state from a browser.
- Run the full SSR build, regression tests and consult scenarios for settlement, retries, cancellation, expiration and rejected mismatches. Use no real payment, invitation or customer data. Provision the approved Blu account with distinct merchant and secrets; verify production health, availability and rollback before activating.
