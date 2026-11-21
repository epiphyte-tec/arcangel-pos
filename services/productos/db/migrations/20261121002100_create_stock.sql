-- migrate:up

-- ------------------------------------------------------------
-- Ubicaciones: dónde está físicamente la mercancía
-- ------------------------------------------------------------
CREATE TYPE location_type AS ENUM ('warehouse', 'store', 'event');

CREATE TABLE locations (
  id          uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid          NOT NULL,
  name        varchar(100)  NOT NULL,
  type        location_type NOT NULL,
  is_active   boolean       NOT NULL DEFAULT true,
  created_at  timestamptz   NOT NULL DEFAULT now(),
  CONSTRAINT locations_tenant_name_uq UNIQUE (tenant_id, name)
);

-- ------------------------------------------------------------
-- Movimientos: fuente de verdad del inventario (solo INSERT)
-- ------------------------------------------------------------
CREATE TYPE movement_type AS ENUM (
  'initial_load',
  'receipt',
  'sale',
  'sale_return',
  'transfer_out',
  'transfer_in',
  'adjustment'
);

CREATE TABLE stock_movements (
  id           uuid          PRIMARY KEY,  -- sin DEFAULT: el cliente SIEMPRE manda el ID (idempotencia)
  tenant_id    uuid          NOT NULL,
  product_id   uuid          NOT NULL REFERENCES products (id),
  location_id  uuid          NOT NULL REFERENCES locations (id),
  type         movement_type NOT NULL,
  quantity     integer       NOT NULL CHECK (quantity <> 0),
  group_id     uuid,
  source_type  varchar(30),
  source_id    uuid,
  reason       varchar(300),
  user_id      uuid          NOT NULL,
  occurred_at  timestamptz   NOT NULL,
  recorded_at  timestamptz   NOT NULL DEFAULT now(),

  -- Un ajuste siempre debe explicar por qué
  CONSTRAINT stock_movements_adjustment_reason_ck
    CHECK (type <> 'adjustment' OR reason IS NOT NULL),

  -- El signo debe corresponder al tipo de movimiento
  CONSTRAINT stock_movements_sign_ck CHECK (
    (type IN ('initial_load', 'receipt', 'sale_return', 'transfer_in') AND quantity > 0)
    OR (type IN ('sale', 'transfer_out') AND quantity < 0)
    OR type = 'adjustment'
  )
);

CREATE INDEX stock_movements_product_location_idx ON stock_movements (tenant_id, product_id, location_id);
CREATE INDEX stock_movements_source_idx           ON stock_movements (tenant_id, source_type, source_id);
CREATE INDEX stock_movements_occurred_idx         ON stock_movements (tenant_id, occurred_at);
CREATE INDEX stock_movements_location_idx         ON stock_movements (location_id);

-- Protección: los movimientos nunca se modifican ni se borran
CREATE FUNCTION prevent_modification() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'La tabla % es de solo INSERT: no se permite %', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER stock_movements_append_only
  BEFORE UPDATE OR DELETE ON stock_movements
  FOR EACH ROW EXECUTE FUNCTION prevent_modification();

-- ------------------------------------------------------------
-- Existencias: proyección (suma de movimientos)
-- ------------------------------------------------------------
CREATE TABLE stock_levels (
  tenant_id    uuid        NOT NULL,
  product_id   uuid        NOT NULL REFERENCES products (id),
  location_id  uuid        NOT NULL REFERENCES locations (id),
  quantity     integer     NOT NULL DEFAULT 0,  -- puede ser negativa: genera alerta, no bloquea
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (product_id, location_id)
);

CREATE INDEX stock_levels_location_idx ON stock_levels (location_id);

CREATE TRIGGER stock_levels_set_updated_at
  BEFORE UPDATE ON stock_levels
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();


-- migrate:down

DROP TABLE stock_levels;
DROP TABLE stock_movements;
DROP FUNCTION prevent_modification();
DROP TYPE movement_type;
DROP TABLE locations;
DROP TYPE location_type;
