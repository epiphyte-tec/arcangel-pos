-- migrate:up

-- ------------------------------------------------------------
-- Outbox: eventos que salen, escritos en la MISMA transacción que el cambio
-- ------------------------------------------------------------
CREATE TABLE outbox (
  id            uuid         PRIMARY KEY DEFAULT gen_random_uuid(),  -- ID del evento
  tenant_id     uuid         NOT NULL,
  event_type    varchar(100) NOT NULL,
  payload       jsonb        NOT NULL,
  created_at    timestamptz  NOT NULL DEFAULT now(),
  published_at  timestamptz                                          -- NULL = pendiente
);

-- Índice parcial: solo contiene los eventos pendientes de publicar
CREATE INDEX outbox_pending_idx ON outbox (created_at) WHERE published_at IS NULL;

-- ------------------------------------------------------------
-- Eventos ya procesados: idempotencia de lo que entra
-- ------------------------------------------------------------
CREATE TABLE processed_events (
  event_id      uuid         PRIMARY KEY,
  event_type    varchar(100) NOT NULL,
  processed_at  timestamptz  NOT NULL DEFAULT now()
);


-- migrate:down

DROP TABLE processed_events;
DROP TABLE outbox;
