-- Up Migration
CREATE TABLE ledger_entries (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id       UUID NOT NULL REFERENCES payments(id),
  entry_type       TEXT NOT NULL CHECK (entry_type IN ('charge', 'refund')),
  amount_kobo      BIGINT NOT NULL CHECK (amount_kobo <> 0),
  currency         TEXT NOT NULL,
  source_event_id  UUID REFERENCES webhook_events(id),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (payment_id, entry_type)
);

-- The ledger is append-only: the DATABASE itself refuses edits and deletes
CREATE FUNCTION ledger_entries_block_changes() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'ledger_entries is append-only: % is not allowed', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER ledger_entries_no_update_delete
  BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION ledger_entries_block_changes();

-- Down Migration
DROP TABLE ledger_entries;
DROP FUNCTION ledger_entries_block_changes();