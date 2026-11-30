# Recy Customer and Operations Portal

The responsive portal is served from `/` by the existing WSGI application. Static
HTML, CSS, JavaScript and image assets ship with the Python package. Browser
sessions use same-origin `/api/v1/browser/...` routes; Supabase access and refresh
tokens stay in Secure, HttpOnly cookies and are never exposed in browser JSON or
stored in application tables.

## Customer flow

The customer signs in with a verified email or phone. After login, the portal opens
a bottle bag drop-off prompt. Starting a drop-off requires the expected bag count
(1–100). The customer scans each unique pre-issued QR or barcode label using the
rear camera. The scanner supports iPhone Safari and other browsers without native
barcode detection. Manual label entry is also available.

The portal tracks progress against the expected count and enables submit only when
every bag has a different issued label. A label that is unknown, already reserved,
redeemed or retired is rejected. Draft drop-offs may be cancelled; labels already
scanned into a cancelled draft are retired, never reissued. Submitting closes the
bag list and records custody, but does not award a reward immediately.

Customers see bag drop-offs in the existing Transactions and wallet history views.
Each detail page shows bag label codes, processing counts, accepted/rejected totals,
reward, and processing time. Existing machine-session deposits remain readable as
historical records.

## Processing-center workflow

Operations staff open **Bag processing**, select a submitted drop-off, and enter the
accepted and rejected bottle counts for each scanned label. The processing manifest
must contain all submitted bag labels exactly once. Counts are nonnegative integers;
partial, duplicate or extra labels are rejected.

An administrator with a recent login records each bag’s counts. The server derives the reward from accepted contents
at 7 cents per bottle. It posts the resulting amount to the customer’s available
wallet through the existing immutable adjustment ledger in the same database
transaction. A zero-accepted-count drop-off is stored as `no_credit`. The endpoint
requires an operations reviewer or administrator bearer session, recent
authentication and an `Idempotency-Key`. Retrying the same key and payload returns
the stored result without a second credit; changing the payload conflicts.

Administrators issue unique pre-labeled bag codes and retire unused labels through
the portal. The processing queue lists submitted drop-offs first. Approved labels
are globally one-use, and processing decisions are audit logged and notified to
the customer.

## Accounts and withdrawals

Customers can review signup/verification state, recover accounts, update contact
information and change passwords through Supabase Auth. The account screens keep
profile and security operations separate from wallet activity.

Withdrawal requests retain the existing process: customers submit a minimum $5 CAD
request to an Interac email, the available funds move to reserved, and staff record
the external payment reference after sending funds. A pending request can be
cancelled. Uncertain external payments are flagged for investigation rather than
released. Bag-drop credits appear in the same balances, immutable transactions and
chronological wallet activity as other credits.

## Local preview and deployment

With dependencies installed, run:

```sh
python scripts/dev.py
```

Open `http://127.0.0.1:8000`. The local server never migrates the configured
database. Authenticated routes require a migrated PostgreSQL database and
configured Supabase Auth provider. It is for local development only.

When changing the camera decoder, run `npm ci && npm run build:scanner`; the
generated scanner bundle is served and deployed with the Python assets.

Back up the database, inspect `python -m recy migrate --plan`, then apply
`python -m recy migrate` with the reviewed release code. Migration `007` adds bag
drop-off storage; migration `008` removes registry products and scraper state while
preserving user accounts, existing deposit records, payout history, wallet balances
and the migration ledger. Startup and HTTP requests never change the schema.

The Return-It scraper, UPC lookup service, RVM session-start API and machine
telemetry are retired. No machine key is accepted by the browser or exposed by the
supported OpenAPI routes. `/health` checks process health; `/ready` checks database
connectivity. See [the application API guide](api.md) for request contracts.
