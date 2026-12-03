-- Up Migration
ALTER TABLE payments ADD COLUMN idempotency_key TEXT UNIQUE;    -- no two payments can share a key

-- Down Migration
ALTER TABLE payments DROP COLUMN idempotency_key;
