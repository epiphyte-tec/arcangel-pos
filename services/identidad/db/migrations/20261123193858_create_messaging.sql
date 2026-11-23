-- migrate:up

-- Identidad publica UserCreated, UserUpdated y TenantUpdated (los usa Reportes)
CREATE TABLE outbox (
  id            uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid         NOT NULL,
  event_type    varchar(100) NOT NULL,
  payload       jsonb        NOT NULL,  -- NUNCA incluye password_hash ni tokens
  created_at    timestamptz  NOT NULL DEFAULT now(),
  published_at  timestamptz
);

CREATE INDEX outbox_pending_idx ON outbox (created_at) WHERE published_at IS NULL;


-- migrate:down

DROP TABLE outbox;
