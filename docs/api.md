# Recy Application API

All paths below use `/api/v1`. The production entrypoint is
`recy.wsgi:application`; discover the supported routes at
`GET /api/v1/openapi.json`. Amounts are integer CAD cents. Bag-processing rewards
are calculated at **7 cents per accepted bottle**. IDs are UUIDs; timestamps use
ISO 8601 with an explicit timezone. Errors include `error`, `code` and `request_id`.

## Authentication and account management

The backend uses Supabase Auth with `SUPABASE_URL` and
`SUPABASE_PUBLISHABLE_KEY`. It verifies bearer tokens, checks that the Auth session
is live, and checks application account status on each authenticated request.
Passwords and raw tokens are never stored in application tables. App roles come
from `app.staff_roles`, never user metadata.

| Method | Path | JSON input / behavior |
| --- | --- | --- |
| POST | `/auth/signup` | `first_name`, `last_name`, `email`, `phone` (E.164), `password`. Returns verification instructions. |
| POST | `/auth/login` | `identifier` (email or verified phone), `password`; email/phone may substitute for `identifier`. |
| POST | `/auth/refresh` | `refresh_token`; returns replacement tokens and user. |
| POST | `/auth/logout` | Bearer token; revokes that Supabase session. |
| POST | `/auth/recover` | `email`; generic recovery response. |
| POST | `/auth/verify` | `type` (`email`, `recovery` or `phone_change`), `token`, and email or phone as appropriate. |
| POST | `/auth/phone`, `/auth/email` | Recent bearer login; starts verified contact change. |
| POST | `/auth/password` | Recent bearer login; updates password. Recovery verification first supplies a recovery session. |
| GET/PATCH | `/me` | Read profile/contact details or update `first_name`, `last_name`. |

Signup creates one email/password identity with the requested phone in metadata.
Confirm the email, sign in, call `/auth/phone`, then verify the SMS with
`type: "phone_change"` to attach the phone to the same account. Configure Supabase
email confirmation, URL allowlist, email templates/SMTP and Phone provider/SMS.
Browser clients use the same-origin `/api/v1/browser` adapter, which keeps Supabase
tokens in Secure, HttpOnly cookies. Direct API clients use bearer tokens.

## Bottle bag drop-offs

After login the portal prompts the customer to start a bottle bag drop-off. A
session starts with the expected number of bags (1–100). The user scans the unique,
pre-issued barcode on each bag using the device camera; manual code entry is
available where browser barcode detection is unsupported. Labels are globally
unique and one-use. The drop-off can be submitted only after exactly the expected
number of different issued labels has been scanned.

| Method | Path | JSON input / behavior |
| --- | --- | --- |
| POST | `/bag-drops` | Bearer login, `Idempotency-Key`, and `{ "bag_count": 2 }`. Creates a scanning session. |
| POST | `/bag-drops/{session_id}/bags` | `{ "code": "BAG-0001" }`; reserves an available issued label for this user’s session. Duplicate scans are idempotent. |
| POST | `/bag-drops/{session_id}/submit` | Empty JSON object; closes the manifest once all expected labels have been scanned. Submission does not credit the wallet. |
| POST | `/bag-drops/{session_id}/cancel` | Cancels an unsubmitted session. Labels already scanned are retired and cannot be reused. |
| GET | `/bag-drops` | User’s bag-drop history; supports `limit`, `offset`, date and `status` filters. |
| GET | `/bag-drops/{session_id}` | User-owned session, scanned labels and later processing counts. |

### Processing-center ingestion

After physical drop-off, the processing location submits the accepted and rejected
contents found in every bag. The caller must be an authenticated administrator with
a recent login. The request must include every submitted label exactly once;
partial or extra manifests are rejected. Each record requires nonnegative integer
`accepted_count` and `rejected_count` values.

```http
POST /api/v1/admin/bag-drops/{session_id}/processing
Authorization: Bearer <staff-access-token>
Idempotency-Key: processing-batch-<stable-key>
Content-Type: application/json
```

```json
{
  "bags": [
    {"code": "BAG-0001", "accepted_count": 12, "rejected_count": 2},
    {"code": "BAG-0002", "accepted_count": 8, "rejected_count": 0}
  ]
}
```

Counts are recorded against each bag label. The system sums accepted contents and
credits `accepted_count × 7` cents through the existing immutable wallet ledger in
the same transaction. Rejected contents do not earn credit. A session with no
accepted contents is recorded as `no_credit`. Exact retries with the same
idempotency key return the original result and cannot post a second credit; changed
payloads conflict. Users can inspect each bag’s counts, total accepted/rejected
contents, reward and processing time in drop-off history.

Label inventory is managed by administrators:

| Method | Path | Behavior |
| --- | --- | --- |
| POST | `/admin/bag-labels` | `Idempotency-Key` and unique `code`; issues a pre-labeled bag ID. |
| GET | `/admin/bag-labels` | Inspect issued, reserved, redeemed and retired labels. |
| POST | `/admin/bag-labels/{code}/retire` | Retire an unused label. |
| GET | `/admin/bag-drops?status=submitted` | Processing queue. |
| GET | `/admin/bag-drops/{session_id}` | Inspect all scanned labels and processing counts. |

## Wallet and withdrawals

| Method | Path | Behavior |
| --- | --- | --- |
| GET | `/wallet` | Available, reserved and total balance in cents. |
| GET | `/wallet/transactions`, `/wallet/activity` | Immutable ledger entries and balance history. Bag-drop credits link to their drop-off record. |
| POST | `/payouts` | Recent bearer login, `Idempotency-Key`, JSON `email`, `amount_cents` only. |
| GET | `/payouts`, `/payouts/{id}` | User’s withdrawal requests and details. |
| POST | `/payouts/{id}/cancel` | Cancel a pending, unclaimed request and release its reservation. |
| GET | `/notifications` | User’s in-app notifications. |
| POST | `/notifications/{id}/read` | Mark an in-app notification as read. |

Minimum withdrawal is **500 cents**, with partial or full available-balance
withdrawals and zero fees. Submission immediately moves money from available to
reserved; concurrent requests cannot spend it twice. Staff completion moves the
reservation out without deducting available again. Cancellation or confirmed-unpaid
rejection releases funds exactly once. The processing target is 24 hours.

Withdrawal submission is not an automatic Interac transfer. Staff send the payment
separately, then record its reference. Do not release a request if an external
transfer may already have been sent; mark it for review instead.

## Account history and support

Existing machine-session deposits and their wallet entries remain readable as
historical records. New machine-authenticated session starts, bottle scans, capture
submissions, telemetry and UPC registry endpoints are retired. New deposits use
bag-drop sessions and processing-center counts.

`POST /support-cases` accepts `category` (`missing_credit`, `bottle_dispute`,
`payout_problem`, `account_recovery`), `description`, and optional owned
`session_id`, `bottle_event_id`, `payout_id` or `bag_drop_session_id`; an
`Idempotency-Key` is required. `GET /support-cases` and
`GET /support-cases/{id}` are user-scoped.

## Staff and deployment

Bootstrap the first administrator from a trusted terminal after the person signs
up, verifies and signs in:

```sh
python -m recy grant-staff --auth-user-id AUTH_USER_UUID --role administrator
```

Staff use their own bearer login. Mutations require recent authentication. The
portal includes staff payout processing, bag-drop ingestion, support cases and
wallet adjustments. Bag-label issuance is administrator-only.

Apply schema updates explicitly after backing up the database:

```sh
python -m recy migrate --plan
python -m recy migrate
```

Migration `007_bag_dropoffs.sql` adds bag labels, drop-off records and processing
counts. Migration `008_retire_registry.sql` removes scraped product data,
scraper checkpoints, and source-refresh tables while preserving the migration
ledger and existing user, deposit, payout and wallet history. Keep `DATABASE_URL`,
`SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` server-side. Set
`RECY_ALLOWED_ORIGINS` to exact comma-separated browser origins. Neither startup
nor an HTTP request runs migrations.

Run the durable recovery worker with `python -m recy work` or process a bounded
pass with `python -m recy work --once`. `/health` checks process health and
`/ready` checks database connectivity. No scraper, public UPC registry, or external
reverse-vending-machine session API is part of the supported application surface.
