-- migrate:up

-- Reportes CONSUME eventos de todos los servicios y no publica ninguno:
-- tiene processed_events y no tiene outbox (al revés que Ventas).
-- Aquí es crítica: los agregados SUMAN, así que un evento procesado
-- dos veces duplicaría las ventas del día.
CREATE TABLE processed_events (
  event_id      uuid         PRIMARY KEY,
  event_type    varchar(100) NOT NULL,
  processed_at  timestamptz  NOT NULL DEFAULT now()
);


-- migrate:down

DROP TABLE processed_events;
