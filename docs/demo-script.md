# 2-minute demo script

Record your screen with sound. On Windows, **Win + Alt + R** (Xbox Game Bar) records the active window. **Clipchamp** can trim the start and end.
Run the PowerShell commands in one window, and keep the README open in a browser tab.

**Before recording:**
- Make the font big: Ctrl + mouse wheel in the terminal.
- Start Docker Desktop, then run `docker start pg` (needed for the tests in scene 4).
- Run every command once as a rehearsal. Use a fresh email each time (`demo2@`, `demo3@`, ...).

---

### Scene 1 (0:00–0:15): who and what
**Say:** "This is my Payments API, built with NestJS, TypeScript and PostgreSQL. It handles the hard parts of payments: no double charges, verified Paystack webhooks, and a ledger that can't be edited. It's live on AWS."

**Show:** the README top and the architecture diagram.

### Scene 2 (0:15–0:30): it's live, over HTTPS
```powershell
$base = "https://34.214.125.165.sslip.io"
Invoke-RestMethod "$base/health"
```
**Say:** "Caddy in front gives automatic HTTPS. The API and the database aren't exposed to the internet."

### Scene 3 (0:30–1:05): auth and idempotency
```powershell
$cred = @{ email = "demo1@test.com"; password = "demo-pass-123" } | ConvertTo-Json
Invoke-RestMethod "$base/auth/register" -Method Post -ContentType "application/json" -Body $cred
$token = (Invoke-RestMethod "$base/auth/login" -Method Post -ContentType "application/json" -Body $cred).accessToken

$h = @{ Authorization = "Bearer $token"; "Idempotency-Key" = "demo-key-1" }
$body = @{ amountKobo = 250000; customerEmail = "ada@test.com" } | ConvertTo-Json
(Invoke-RestMethod "$base/payments" -Method Post -Headers $h -ContentType "application/json" -Body $body).id
(Invoke-RestMethod "$base/payments" -Method Post -Headers $h -ContentType "application/json" -Body $body).id
```
**Say:** "If a client times out and retries, it sends the same Idempotency-Key. Same key, same payment: you can see the id is identical. A UNIQUE constraint in Postgres guarantees it, even when two retries arrive at the same moment."

### Scene 4 (1:05–1:40): webhooks and the ledger, proven by tests
Run this locally, inside the project folder:
```powershell
npm run test:e2e
```
**Say:** "The webhook tests sign requests with HMAC-SHA512 like Paystack does. A wrong signature gets a 401. The same event twice is stored once, thanks to a UNIQUE constraint. A row lock stops two events racing on one payment. The status change and the ledger row commit together in one transaction. And a database trigger refuses any edit to the ledger. All 22 tests pass."

### Scene 5 (1:40–2:00): CI and the wrap-up
**Show:** the GitHub Actions tab with green runs, then `docs/system-design.md`.

**Say:** "Every push runs the build, the unit tests and the end-to-end tests against a real Postgres in GitHub Actions. The design doc covers the trade-offs and how I'd scale it: Redis for rate limits, an outbox and a queue for side effects, and reconciliation with Paystack. Thanks for watching."

---

**After recording:** upload it to YouTube as **Unlisted** (or to Loom), then put the link at the top of the README and on your CV.
