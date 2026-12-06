-- Up Migration
-- 3 moves, because existing rows have no reference yet:
-- 1. add the column (NULL allowed for now)
ALTER TABLE payments ADD COLUMN reference TEXT;
-- 2. backfill: give every existing row a value
UPDATE payments SET reference = 'pay_' || id WHERE reference IS NULL;
-- 3. now every row has one, so lock the rules in
ALTER TABLE payments ALTER COLUMN reference SET NOT NULL;
ALTER TABLE payments ADD CONSTRAINT payments_reference_key UNIQUE (reference);

-- Down Migration
ALTER TABLE payments DROP COLUMN reference;
