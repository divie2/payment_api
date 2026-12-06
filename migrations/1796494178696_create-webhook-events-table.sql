-- Up Migration
CREATE TABLE webhook_events (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider      TEXT NOT NULL DEFAULT 'paystack',
  event_type    TEXT NOT NULL,          -- e.g. 'charge.success'
  provider_id   TEXT NOT NULL,          -- data.id from Paystack
  payload       JSONB NOT NULL,        -- BLANK: the column type for raw JSON
  received_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at  TIMESTAMPTZ,            -- NULL = not processed yet
  UNIQUE (provider, event_type, provider_id)     -- BLANK: what makes an event "the same"?
);

-- Down Migration
DROP TABLE webhook_events;                       -- BLANK: careful, remember the users migration!