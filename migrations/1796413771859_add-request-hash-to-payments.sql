-- Up Migration
ALTER TABLE payments ADD COLUMN request_hash TEXT;

-- Down Migration
ALTER TABLE payments DROP COLUMN request_hash;
