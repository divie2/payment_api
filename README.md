# Payments API

A payment-processing API built with Node.js, TypeScript, NestJS and PostgreSQL.
Learning project: sandbox payments only. No real money or customer data.

The first version was built with Express. It is kept at the git tag `express-v1`.

**Deployment:** ran live on AWS EC2 behind Caddy (HTTPS) in December 2026; the server has since been shut down to save cost. See [Deployment](#deployment) to run it yourself.

**Design write-up:** [docs/system-design.md](docs/system-design.md): rules, failure cases, trade-offs and how it would scale.

## Requirements
- Node.js 22+
- Docker (for PostgreSQL)

## Setup
1. Start PostgreSQL in Docker:
   ```bash
   docker run --name pg -e POSTGRES_PASSWORD=postgres -p 5432:5432 -d postgres:16
   docker exec -it pg psql -U postgres -c "CREATE DATABASE payments_api;"
   ```
   Later, after a restart, `docker start pg` is enough.
2. Create your `.env` file from the example and fill in your password:
   ```bash
   cp .env.example .env
   ```
3. Install dependencies and create the database tables:
   ```bash
   npm install
   npm run migrate up
   ```
4. Start the server (runs on http://localhost:4000 with the example `.env`):
   ```bash
   npm run start:dev
   ```

The app checks its configuration at startup: if `DATABASE_URL` is missing, it stops with an error instead of starting.

## Scripts
- `npm run start:dev` – start the server, restarting on file changes
- `npm run build` – compile TypeScript into `dist/`
- `npm run start:prod` – run the compiled app from `dist/`
- `npm run migrate up` – apply pending database migrations
- `npm run migrate down` – undo the most recent migration
- `npm run migrate -- create <name> -j sql` – create a new SQL migration file

## Architecture

```mermaid
flowchart LR
    client["Client<br/>(curl, web or mobile app)"]
    paystack["Paystack<br/>(webhooks)"]

    subgraph ec2["AWS EC2 · Ubuntu · Docker Compose"]
        caddy["Caddy<br/>HTTPS :443"]
        subgraph api["NestJS API :4000 (private)"]
            auth["AuthModule<br/>JWT, roles, rate limits"]
            payments["PaymentsModule<br/>Idempotency-Key, FOR UPDATE"]
            webhooks["WebhooksModule<br/>HMAC-SHA512, dedupe, state machine"]
            health["HealthModule"]
        end
        migrate["migrate job<br/>(runs once, before the API)"]
        db[("PostgreSQL :5432 (private)<br/>users · payments<br/>webhook_events · ledger_entries")]
    end

    github["GitHub repo"]
    ci["GitHub Actions CI<br/>build, unit + e2e tests"]

    client -->|"HTTPS + JWT"| caddy
    paystack -->|"POST /webhooks/paystack"| caddy
    caddy --> api
    api --> db
    migrate -->|"schema changes"| db
    github -->|"every push"| ci
    github -.->|"git pull (manual deploy)"| ec2
```

### Webhook flow: `charge.success`
Everything after the signature check happens in **one database transaction**: it all commits, or none of it does.

```mermaid
sequenceDiagram
    participant P as Paystack
    participant A as API (WebhooksService)
    participant D as PostgreSQL

    P->>A: POST /webhooks/paystack (x-paystack-signature)
    A->>A: HMAC-SHA512 over the raw body
    alt signature wrong
        A-->>P: 401
    end
    A->>D: BEGIN
    A->>D: INSERT webhook_events ON CONFLICT DO NOTHING
    alt event already seen
        A->>D: COMMIT
        A-->>P: 200 (duplicate: true, nothing changed)
    end
    A->>D: SELECT payment ... FOR UPDATE (by reference)
    Note over A,D: a second webhook for the same payment waits here
    alt still pending and amount + currency match
        A->>D: UPDATE payments SET status = 'success'
        A->>D: INSERT ledger_entries (charge)
    else not pending, or amount mismatch
        A->>A: log a warning, change nothing
    end
    A->>D: COMMIT
    A-->>P: 200 (so Paystack stops retrying)
```

## Deployment
The API was deployed on one AWS EC2 server (Ubuntu 24.04, `t3.micro`) with Docker Compose (see the diagram above).

- **Caddy** is the only public entry point. It gets and renews a free HTTPS certificate (Let's Encrypt) automatically and forwards requests to the API.
- **Ports 4000 and 5432 are not public.** The AWS security group only opens 80 and 443 (plus SSH from one IP), and `docker-compose.prod.yml` removes the API's published port. Only Caddy can reach the API, and only the API can reach the database.
- **Trust proxy:** the app trusts exactly one proxy (`app.set('trust proxy', 1)`), so rate limits use the real client IP from Caddy instead of Caddy's own address.
- **Secrets** (`JWT_SECRET`, `POSTGRES_PASSWORD`, `PAYSTACK_SECRET_KEY`) live only in a `.env` file on the server (`chmod 600`), generated with `openssl rand -hex 32`. They are never committed; CI uses throwaway test values.
- **Migrations** run automatically on every start (the `migrate` service), before the API starts.
- **Restarts:** services use `restart: unless-stopped`, so they come back after a crash or a reboot.

Deploy or update (on the server):
```bash
git pull
export COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml
docker compose up -d --build
docker compose ps
```
Set `DOMAIN` in `.env` (see `.env.example`), for example `1-2-3-4.sslip.io` or a real domain pointing at the server.

## Errors
All responses are JSON. Errors use NestJS's standard shape:
```json
{ "message": "Payment not found", "error": "Not Found", "statusCode": 404 }
```
For validation errors, `message` is a list with one entry per problem:
```json
{
  "message": ["amountKobo must be an integer number", "customerEmail must be an email"],
  "error": "Bad Request",
  "statusCode": 400
}
```
This differs from the Express version (`express-v1`), which returned `{ "error": "..." }`. Clients of the old version need to update.

## Endpoints

### `GET /health`
Checks the database connection.
- `200` – `{"status":"ok","database":"up"}`
- `503` – `{"status":"error","database":"down"}` if the database is unreachable

### `POST /payments`
Creates a payment with status `pending`. Amounts are in kobo (₦1 = 100 kobo).

Request body:
```json
{
  "amountKobo": 250000,
  "customerEmail": "ada@test.com",
  "description": "Optional, up to 200 characters"
}
```
- `amountKobo` – whole number, from 1 to 100,000,000
- `customerEmail` – a valid email address
- `description` – optional, text up to 200 characters

Responses:
- `201` – the created payment
- `400` – invalid body; `message` lists each problem

Clients cannot set `status`, `id` or timestamps; extra fields are removed.

### `GET /payments/:id`
Returns one payment by its UUID.
- `200` – the payment
- `400` – `id` is not a valid UUID
- `404` – no payment with that id

### `GET /payments`
Lists payments, newest first, one page at a time.

Query parameters (all optional):
| Parameter | Default | Rules |
|---|---|---|
| `page` | `1` | whole number, at least 1 |
| `limit` | `20` | whole number, 1–100 |
| `status` | – | `pending`, `success` or `failed` |

Example: `GET /payments?status=success&page=2&limit=10`

Responses:
- `200` – `{ "data": [...payments], "pagination": { "page", "limit", "total", "totalPages" } }`. A page past the end returns an empty `data` array.
- `400` – invalid query parameter; `message` lists each problem

### `GET /payments/summary`
Returns totals across all payments: the number of payments, the count per status, and the total and average amount of successful payments (in kobo, average rounded to a whole number).

```json
{
  "totalCount": 62,
  "byStatus": { "pending": 20, "success": 25, "failed": 17 },
  "successAmountKobo": 13421744,
  "averageAmountKobo": 536870
}
```

### Payment object
```json
{
  "id": "c5a6a8f5-f0fa-4b05-b678-255d7ecea37c",
  "amountKobo": 250000,
  "currency": "NGN",
  "status": "pending",
  "customerEmail": "ada@test.com",
  "description": null,
  "createdAt": "2026-11-08T07:37:20.516Z",
  "updatedAt": "2026-11-08T07:37:20.516Z"
}
```
