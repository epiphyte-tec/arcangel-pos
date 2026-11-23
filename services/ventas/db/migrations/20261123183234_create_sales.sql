-- migrate:up

-- Esta base es independiente de la de Productos: sus funciones no existen aquí,
-- así que cada base define las suyas.
CREATE FUNCTION prevent_modification() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'La tabla % es de solo INSERT: no se permite %', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;

-- ------------------------------------------------------------
-- Configuración propia del servicio
-- ------------------------------------------------------------
CREATE TYPE sales_channel_type AS ENUM ('market_stall', 'store', 'online', 'event');

CREATE TABLE sales_channels (
  id                   uuid               PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid               NOT NULL,
  name                 varchar(100)       NOT NULL,
  type                 sales_channel_type NOT NULL,
  default_location_id  uuid               NOT NULL,  -- ubicación en Productos: sin FK
  starts_on            date,
  ends_on              date,
  is_active            boolean            NOT NULL DEFAULT true,
  created_at           timestamptz        NOT NULL DEFAULT now(),

  CONSTRAINT sales_channels_tenant_name_uq UNIQUE (tenant_id, name),
  -- Una expo siempre tiene fechas
  CONSTRAINT sales_channels_event_dates_ck
    CHECK (type <> 'event' OR (starts_on IS NOT NULL AND ends_on IS NOT NULL)),
  -- Y no puede terminar antes de empezar
  CONSTRAINT sales_channels_date_order_ck
    CHECK (ends_on IS NULL OR starts_on IS NULL OR ends_on >= starts_on)
);

CREATE INDEX sales_channels_tenant_type_idx ON sales_channels (tenant_id, type);

CREATE TABLE payment_methods (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid        NOT NULL,
  name                varchar(50) NOT NULL,
  requires_reference  boolean     NOT NULL DEFAULT false,
  is_active           boolean     NOT NULL DEFAULT true,
  CONSTRAINT payment_methods_tenant_name_uq UNIQUE (tenant_id, name)
);

-- ------------------------------------------------------------
-- Ventas (inmutables)
-- ------------------------------------------------------------
CREATE TABLE sales (
  id                uuid          PRIMARY KEY,  -- sin DEFAULT: lo genera el POS (idempotencia)
  tenant_id         uuid          NOT NULL,
  sales_channel_id  uuid          NOT NULL REFERENCES sales_channels (id),
  location_id       uuid          NOT NULL,     -- foto: ubicación en Productos, sin FK
  seller_id         uuid          NOT NULL,     -- usuario en Identidad, sin FK
  list_total        numeric(12,2) NOT NULL CHECK (list_total >= 0),
  total             numeric(12,2) NOT NULL CHECK (total >= 0),
  notes             varchar(500),
  occurred_at       timestamptz   NOT NULL,
  recorded_at       timestamptz   NOT NULL DEFAULT now()
);

CREATE INDEX sales_tenant_channel_occurred_idx ON sales (tenant_id, sales_channel_id, occurred_at);
CREATE INDEX sales_tenant_occurred_idx         ON sales (tenant_id, occurred_at);
CREATE INDEX sales_tenant_seller_idx           ON sales (tenant_id, seller_id);
CREATE INDEX sales_channel_idx                 ON sales (sales_channel_id);

CREATE TABLE sale_lines (
  id            uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid          NOT NULL,
  sale_id       uuid          NOT NULL REFERENCES sales (id),
  line_number   integer       NOT NULL CHECK (line_number > 0),
  product_id    uuid          NOT NULL,     -- Productos, sin FK
  sku           varchar(50)   NOT NULL,
  product_name  varchar(200)  NOT NULL,
  quantity      integer       NOT NULL CHECK (quantity > 0),
  list_price    numeric(12,2) NOT NULL CHECK (list_price >= 0),
  unit_price    numeric(12,2) NOT NULL CHECK (unit_price >= 0),
  unit_cost     numeric(12,2) CHECK (unit_cost >= 0),
  line_total    numeric(12,2) NOT NULL,

  CONSTRAINT sale_lines_sale_line_uq UNIQUE (sale_id, line_number),
  -- El total de la línea debe cuadrar con cantidad x precio real
  CONSTRAINT sale_lines_total_ck CHECK (line_total = quantity * unit_price)
);

CREATE INDEX sale_lines_tenant_product_idx ON sale_lines (tenant_id, product_id);

CREATE TABLE sale_payments (
  id                 uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid          NOT NULL,
  sale_id            uuid          NOT NULL REFERENCES sales (id),
  payment_method_id  uuid          NOT NULL REFERENCES payment_methods (id),
  amount             numeric(12,2) NOT NULL CHECK (amount > 0),
  reference          varchar(100)
);

CREATE INDEX sale_payments_sale_idx           ON sale_payments (sale_id);
CREATE INDEX sale_payments_payment_method_idx ON sale_payments (payment_method_id);

-- ------------------------------------------------------------
-- Devoluciones: la única forma de corregir una venta
-- ------------------------------------------------------------
CREATE TABLE sale_returns (
  id            uuid          PRIMARY KEY,  -- lo genera el cliente
  tenant_id     uuid          NOT NULL,
  sale_id       uuid          NOT NULL REFERENCES sales (id),
  location_id   uuid          NOT NULL,     -- Productos, sin FK
  reason        varchar(300)  NOT NULL,
  refund_total  numeric(12,2) NOT NULL CHECK (refund_total >= 0),
  user_id       uuid          NOT NULL,
  occurred_at   timestamptz   NOT NULL,
  recorded_at   timestamptz   NOT NULL DEFAULT now()
);

CREATE INDEX sale_returns_sale_idx ON sale_returns (sale_id);

CREATE TABLE sale_return_lines (
  id              uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid          NOT NULL,
  sale_return_id  uuid          NOT NULL REFERENCES sale_returns (id),
  sale_line_id    uuid          NOT NULL REFERENCES sale_lines (id),
  quantity        integer       NOT NULL CHECK (quantity > 0),
  refund_amount   numeric(12,2) NOT NULL CHECK (refund_amount >= 0)
);

CREATE INDEX sale_return_lines_return_idx ON sale_return_lines (sale_return_id);
CREATE INDEX sale_return_lines_line_idx   ON sale_return_lines (sale_line_id);

-- ------------------------------------------------------------
-- Inmutabilidad: ventas, pagos y devoluciones son historia
-- ------------------------------------------------------------
CREATE TRIGGER sales_append_only             BEFORE UPDATE OR DELETE ON sales
  FOR EACH ROW EXECUTE FUNCTION prevent_modification();
CREATE TRIGGER sale_lines_append_only        BEFORE UPDATE OR DELETE ON sale_lines
  FOR EACH ROW EXECUTE FUNCTION prevent_modification();
CREATE TRIGGER sale_payments_append_only     BEFORE UPDATE OR DELETE ON sale_payments
  FOR EACH ROW EXECUTE FUNCTION prevent_modification();
CREATE TRIGGER sale_returns_append_only      BEFORE UPDATE OR DELETE ON sale_returns
  FOR EACH ROW EXECUTE FUNCTION prevent_modification();
CREATE TRIGGER sale_return_lines_append_only BEFORE UPDATE OR DELETE ON sale_return_lines
  FOR EACH ROW EXECUTE FUNCTION prevent_modification();


-- migrate:down

DROP TABLE sale_return_lines;
DROP TABLE sale_returns;
DROP TABLE sale_payments;
DROP TABLE sale_lines;
DROP TABLE sales;
DROP TABLE payment_methods;
DROP TABLE sales_channels;
DROP TYPE sales_channel_type;
DROP FUNCTION prevent_modification();
