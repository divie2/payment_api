# Payments API: system design

This document explains how the Payments API is designed, why, and how it would change as traffic grows.
Diagrams of the components and the webhook flow are in the [README](../README.md#architecture).

## 1. What the system does
- Clients create payments (`POST /payments`) and read them (list, by id, summary).
- Paystack tells us the result of each charge by calling a webhook (`POST /webhooks/paystack`).
- Every successful charge is written to an append-only ledger.

**Rules the design must hold, even when things go wrong:**
1. A client retry must never create a second payment.
2. A webhook delivered twice, or two webhooks arriving together, must never credit a payment twice.
3. Only Paystack can move a payment to `success` or `failed`, and only forward (`pending` to `success` or `failed`).
4. Every money movement leaves a record that cannot be edited or deleted.

## 2. Rough numbers
The server is one `t3.micro` (2 vCPU, 1 GB RAM plus 2 GB swap) with a pool of 10 database connections.

| Question | Working |
|---|---|
| 18,000 webhooks an hour: how many a second? | 18,000 / 3,600 s = **5 per second** |
| Each webhook transaction holds a connection for about 40 ms: how many are busy at once? | 5 /s × 0.04 s = **0.2 connections** |
| Logins: bcrypt (cost 12) takes about 250 ms of CPU. How many logins per second can 2 cores handle? | 2 / 0.25 s = **about 8 logins per second**. That's one reason login is rate-limited to 5 a minute per IP. |

Rule used: **rate × time = how many at the same moment**. The pool of 10 is far from full at this scale. A slow query would change that first (see section 7).

## 3. Components
| Part | Job |
|---|---|
| **Caddy** | The only public entry point (ports 80 and 443). Handles HTTPS with automatic Let's Encrypt certificates and forwards requests to the API. |
| **NestJS API** | Validation (DTOs plus `ValidationPipe`), JWT auth with roles, rate limits, and the business rules. Port 4000, not public. |
| **PostgreSQL 16** | The source of truth. Enforces rules with UNIQUE, CHECK and foreign keys, plus a trigger. Port 5432, not public. |
| **migrate job** | Runs schema migrations once, before the API starts. |
| **GitHub Actions** | On every push: build, unit tests, migrations, then end-to-end tests against a real Postgres. |

Why the migrations run as a separate job: the schema must exist before the API takes traffic. And if several copies of the API each ran migrations on startup, they could race each other.

## 4. Data model
| Table | Key columns | Rule that matters |
|---|---|---|
| `users` | email, password hash (bcrypt), role | UNIQUE email |
| `payments` | amount_kobo, currency, status, reference, idempotency_key, request_hash | CHECK on status and amount; UNIQUE on `reference` and `idempotency_key` |
| `webhook_events` | provider, event_type, provider_id, JSONB payload, processed_at | UNIQUE (provider, event_type, provider_id) |
| `ledger_entries` | payment_id, entry_type, amount_kobo, source_event_id | UNIQUE (payment_id, entry_type); a trigger blocks UPDATE and DELETE |

Money is stored in **kobo as integers**, never as floats.

## 5. How each rule is enforced
| Failure | What stops it |
|---|---|
| Client sends the same `POST /payments` twice (timeout, retry) | Required `Idempotency-Key` header with a **UNIQUE** column. The second insert fails with error 23505 and we return the original payment. If the same key arrives with a different body (its SHA-256 hash doesn't match), we return 422. |
| Paystack delivers the same event twice | `INSERT ... ON CONFLICT DO NOTHING` on `webhook_events`. The second delivery inserts nothing and returns `200 {duplicate: true}`. |
| Two different events for the same payment arrive at the same moment | `SELECT ... FOR UPDATE` on the payment row. The second transaction waits, then sees the status is no longer `pending` and changes nothing. |
| Someone fakes a webhook | HMAC-SHA512 of the **raw** request body with the Paystack secret, compared in constant time (`timingSafeEqual`). If it's wrong, we return 401. The raw body matters: re-serialising the JSON changes the bytes. |
| The webhook amount or currency doesn't match the payment | Logged as a warning; the payment stays `pending`. We still return 200 so Paystack stops retrying. |
| A crash halfway through processing | The event insert, the status change and the ledger row run in **one transaction**: either all of it commits or none of it does. |
| Someone edits a ledger row | A database trigger raises an error on UPDATE and DELETE. The rule lives in the database, so no code path, script or manual query can skip it. |

**Short version:** UNIQUE stops duplicates, FOR UPDATE makes concurrent requests take turns, and the transaction makes it all-or-nothing.

## 6. Security
- **JWT tokens:** 15-minute access tokens. Roles (`admin`, `customer`) are checked with a `RolesGuard`.
- **Rate limits:** 100 requests a minute per IP, and 5 logins a minute. `trust proxy` is set to 1, so the limit applies to the real client IP that Caddy passes on.
- **Validation:** unknown fields are stripped (`whitelist`). Clients can't set `status`, `id` or timestamps.
- **Secrets** live only in the server's `.env` file (`chmod 600`), never in git. CI uses fake values.
- **Network:** only 80 and 443 are public, plus SSH from one IP. The API and database are reachable only inside Docker's network.

## 7. Known limits, and what I'd change as traffic grows
| Limit today | Why it's fine now | What I'd do next |
|---|---|---|
| One server, one database | Learning project, low traffic | Two or more API copies behind a load balancer, and a managed Postgres (RDS) with backups. |
| Rate-limit counters live in each API process's memory | Only one copy runs | Move the counters to **Redis**, so all copies share them. |
| Manual `git pull` deploy | One server, rare deploys | A CI deploy step after the tests pass, then images in a registry (ECR). |
| Slow reports (`/payments/summary`) scan the whole table | Small table | Indexes, a cached summary with a short time-to-live, or a read replica. |
| Work after the webhook happens inside the request | It's only database writes | When emails or outbound transfers are added: a **transactional outbox** plus a queue (RabbitMQ) with idempotent consumers. |
| Revoked users keep a valid token for up to 15 minutes | Short expiry | A Redis deny-list checked by the guard. |
| No reconciliation | Sandbox only | A nightly job that compares our ledger with Paystack's transaction list. |
| No refunds yet | Out of scope | `refund` is already allowed in `ledger_entries.entry_type`. Refunds would be negative entries, never edits. |

## 8. Trade-offs I chose
- **Postgres, not MongoDB, for payments:** I need multi-row transactions, foreign keys and strict constraints. MongoDB can do transactions, but it needs a replica set, and it pushes more of these rules into application code.
- **Rules in the database and in code:** the DTOs give clear errors to clients; the database constraints still hold if a bug, a script or a manual query gets past the code.
- **Return 200 on a business mismatch:** a 4xx would make Paystack retry an event that will never succeed. We log it and investigate instead.
