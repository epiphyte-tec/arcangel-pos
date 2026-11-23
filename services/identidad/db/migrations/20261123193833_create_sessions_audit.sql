-- migrate:up

CREATE FUNCTION prevent_modification() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'La tabla % es de solo INSERT: no se permite %', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;

-- ------------------------------------------------------------
-- Sesiones: refresh tokens con rotación
-- ------------------------------------------------------------
CREATE TABLE refresh_tokens (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid        NOT NULL,
  user_id         uuid        NOT NULL REFERENCES users (id),
  token_hash      char(64)    NOT NULL,
  family_id       uuid        NOT NULL,
  device_name     varchar(150),
  expires_at      timestamptz NOT NULL,
  used_at         timestamptz,
  revoked_at      timestamptz,
  revoked_reason  varchar(50),
  created_at      timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT refresh_tokens_token_hash_uq UNIQUE (token_hash),
  -- SHA-256 en hexadecimal: exactamente 64 caracteres 0-9a-f
  CONSTRAINT refresh_tokens_hash_format_ck CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT refresh_tokens_expiry_ck CHECK (expires_at > created_at),
  -- Revocado si y solo si hay motivo
  CONSTRAINT refresh_tokens_revoked_ck CHECK ((revoked_at IS NULL) = (revoked_reason IS NULL))
);

CREATE INDEX refresh_tokens_user_idx   ON refresh_tokens (user_id);
CREATE INDEX refresh_tokens_family_idx ON refresh_tokens (family_id);

-- ------------------------------------------------------------
-- Bitácora de seguridad (solo INSERT)
-- ------------------------------------------------------------
CREATE TYPE auth_event_type AS ENUM (
  'login_succeeded',
  'login_failed',
  'logout',
  'token_refreshed',
  'token_reuse_detected',
  'account_locked',
  'password_changed'
);

CREATE TABLE auth_events (
  id          uuid            PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid,           -- NULL si el login falló con un correo inexistente
  user_id     uuid            REFERENCES users (id),
  type        auth_event_type NOT NULL,
  ip_address  inet,
  user_agent  varchar(300),
  created_at  timestamptz     NOT NULL DEFAULT now()
);

CREATE INDEX auth_events_user_created_idx   ON auth_events (user_id, created_at);
CREATE INDEX auth_events_tenant_created_idx ON auth_events (tenant_id, created_at);

CREATE TRIGGER auth_events_append_only
  BEFORE UPDATE OR DELETE ON auth_events
  FOR EACH ROW EXECUTE FUNCTION prevent_modification();


-- migrate:down

DROP TABLE auth_events;
DROP TYPE auth_event_type;
DROP TABLE refresh_tokens;
DROP FUNCTION prevent_modification();

