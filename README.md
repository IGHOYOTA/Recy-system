# Recy

Recy is a customer account and rewards application for bottle bag drop-offs.
Customers sign up, log in, scan a specified number of unique pre-issued bag labels,
and submit the drop-off. A processing location later records accepted and rejected
contents for every bag. The application credits 7 cents per accepted bottle to the
customer's existing wallet. Users can review deposits, balances and withdrawals.

## Application setup

Requirements: Python 3.9+, PostgreSQL (Supabase is supported), and a Supabase Auth
project.

```sh
python3 -m venv .venv
source .venv/bin/activate
pip install .
```

Configure these server-side environment variables:

- `DATABASE_URL`: PostgreSQL connection string using the Supabase session pooler.
- `SUPABASE_URL`: Supabase project URL.
- `SUPABASE_PUBLISHABLE_KEY`: publishable key used by the Auth adapter.
- `RECY_ALLOWED_ORIGINS`: exact comma-separated browser origins.

Back up the database, inspect and apply migrations explicitly:

```sh
python -m recy migrate --plan
python -m recy migrate
```

Migrations `007_bag_dropoffs.sql` and `008_retire_registry.sql` add pre-issued label
inventory, user bag-drop sessions and per-bag processing results, then remove the
scraped product registry, scrape checkpoints and source-refresh tables. The
migration ledger and existing application accounts, deposit history, payouts and
wallet ledger are preserved. Startup and HTTP requests never apply migrations.

## Bag drop-off flow

1. A verified customer logs in and is prompted to start a bottle bag drop-off.
2. The customer enters the expected bag count and scans each unique pre-issued bag
   label with the device camera. Manual label entry is available as a fallback.
3. The customer submits once every expected bag label is scanned. Submission records
   the bags and does not change the wallet balance.
4. At the processing location, an authenticated staff operator submits accepted and
   rejected bottle counts for each bag label. The manifest must match every bag in
   the drop-off exactly once.
5. The system records the counts and posts `accepted bottles × 7 cents` to the
   customer's available balance, exactly once. Rejected contents do not earn credit.

Administrators issue unique labels from the operations portal. Labels cannot be
reused after being scanned, including when a draft drop-off is cancelled. Staff can
inspect processing results and customers can view bag labels, accepted/rejected
counts, rewards and wallet transactions in the portal.

## Authentication and payouts

Supabase Auth handles account signup, login, verification, recovery and password
changes. Browser sessions use Secure, HttpOnly cookies through the same-origin
browser adapter. Direct API clients use bearer authentication.

Withdrawals remain user-initiated requests to an Interac email. The minimum is $5
CAD, there are no fees, and submission reserves funds until the operations team
records payment or releases a confirmed-unpaid request. It is not an automated bank
transfer.

Bootstrap the first administrator after signup and verification:

```sh
python -m recy grant-staff --auth-user-id AUTH_USER_UUID --role administrator
```

Run the durable recovery worker with `python -m recy work`, or execute a bounded
pass with `python -m recy work --once`. The bundled portal and JSON API are served
by Gunicorn through `recy.wsgi:application`. `/health` checks process health;
`/ready` checks PostgreSQL connectivity. API details are in [docs/api.md](docs/api.md)
and portal operations in [docs/portal.md](docs/portal.md).

## Retired integrations

The Return-It scraper, product registry and its database storage are retired. UPC
lookup endpoints and the reverse-vending-machine session-start, scan and telemetry
APIs are not part of the supported service. Historical machine deposits and their
wallet entries remain available in customer history; no existing financial records
are rewritten.

## Tests

```sh
python -m unittest
```

Database-backed tests require `TEST_DATABASE_URL` pointed only at a disposable
PostgreSQL database named `recy_test`. The test suite refuses to reset any other
database. Without that variable, integration tests are skipped.
