-- migrate:up

-- ============================================================
-- Modelo de LECTURA (CQRS). Reglas distintas a las otras bases:
--   * Se llena solo con eventos de otros servicios.
--   * Desnormalizado a propósito: optimizado para consultar.
--   * SIN llaves foráneas: los eventos pueden llegar en desorden.
--   * Desechable: se puede vaciar y reconstruir. Por eso aquí
--     NO hay triggers de solo-INSERT como en Productos o Ventas.
-- ============================================================

-- ------------------------------------------------------------
-- Dimensiones: nombres para mostrar
-- ------------------------------------------------------------
CREATE TABLE dim_products (
  id                 uuid         PRIMARY KEY,  -- mismo ID que en Productos
  tenant_id          uuid         NOT NULL,
  sku                varchar(50)  NOT NULL,
  name               varchar(200) NOT NULL,
  brand_name         varchar(100) NOT NULL,
  product_line_name  varchar(100),
  updated_at         timestamptz  NOT NULL      -- fecha del EVENTO, no de la inserción
);

CREATE TABLE dim_sales_channels (
  id          uuid         PRIMARY KEY,  -- mismo ID que en Ventas
  tenant_id   uuid         NOT NULL,
  name        varchar(100) NOT NULL,
  type        varchar(20)  NOT NULL,     -- texto, no ENUM: si Ventas agrega un tipo, Reportes no se rompe
  starts_on   date,
  ends_on     date,
  updated_at  timestamptz  NOT NULL
);

CREATE TABLE dim_users (
  id            uuid         PRIMARY KEY,  -- mismo ID que en Identidad
  tenant_id     uuid         NOT NULL,
  display_name  varchar(150) NOT NULL,
  updated_at    timestamptz  NOT NULL
);

-- ------------------------------------------------------------
-- Hechos: qué pasó, un renglón por cosa ocurrida
-- ------------------------------------------------------------
CREATE TABLE fact_sale_lines (
  sale_line_id      uuid          PRIMARY KEY,
  tenant_id         uuid          NOT NULL,
  sale_id           uuid          NOT NULL,
  sales_channel_id  uuid          NOT NULL,
  seller_id         uuid          NOT NULL,
  product_id        uuid          NOT NULL,
  sku               varchar(50)   NOT NULL,
  product_name      varchar(200)  NOT NULL,
  quantity          integer       NOT NULL CHECK (quantity > 0),
  list_price        numeric(12,2) NOT NULL,
  unit_price        numeric(12,2) NOT NULL,
  unit_cost         numeric(12,2),
  line_total        numeric(12,2) NOT NULL,
  discount_total    numeric(12,2) NOT NULL,
  gross_profit      numeric(12,2),              -- NULL si no hay costo
  occurred_at       timestamptz   NOT NULL,
  business_date     date          NOT NULL      -- fecha LOCAL de la tienda, no UTC
);

CREATE INDEX fact_sale_lines_channel_date_idx ON fact_sale_lines (tenant_id, sales_channel_id, business_date);
CREATE INDEX fact_sale_lines_date_idx         ON fact_sale_lines (tenant_id, business_date);
CREATE INDEX fact_sale_lines_product_idx      ON fact_sale_lines (tenant_id, product_id);

CREATE TABLE fact_payments (
  payment_id           uuid          PRIMARY KEY,
  tenant_id            uuid          NOT NULL,
  sale_id              uuid          NOT NULL,
  sales_channel_id     uuid          NOT NULL,
  payment_method_name  varchar(50)   NOT NULL,
  amount               numeric(12,2) NOT NULL CHECK (amount > 0),
  business_date        date          NOT NULL
);

CREATE INDEX fact_payments_channel_date_idx ON fact_payments (tenant_id, sales_channel_id, business_date);

CREATE TABLE fact_returns (
  sale_return_line_id  uuid          PRIMARY KEY,
  tenant_id            uuid          NOT NULL,
  sale_return_id       uuid          NOT NULL,
  sale_id              uuid          NOT NULL,
  sales_channel_id     uuid          NOT NULL,
  product_id           uuid          NOT NULL,
  quantity             integer       NOT NULL CHECK (quantity > 0),
  refund_amount        numeric(12,2) NOT NULL CHECK (refund_amount >= 0),
  business_date        date          NOT NULL
);

CREATE INDEX fact_returns_channel_date_idx ON fact_returns (tenant_id, sales_channel_id, business_date);

-- ------------------------------------------------------------
-- Agregados: totales ya calculados (se actualizan con UPSERT)
-- ------------------------------------------------------------
CREATE TABLE daily_sales_summary (
  tenant_id           uuid          NOT NULL,
  sales_channel_id    uuid          NOT NULL,
  business_date       date          NOT NULL,
  sales_count         integer       NOT NULL DEFAULT 0 CHECK (sales_count >= 0),
  items_sold          integer       NOT NULL DEFAULT 0 CHECK (items_sold >= 0),
  list_total          numeric(12,2) NOT NULL DEFAULT 0,
  total               numeric(12,2) NOT NULL DEFAULT 0,
  discount_total      numeric(12,2) NOT NULL DEFAULT 0,
  cost_total          numeric(12,2) NOT NULL DEFAULT 0,
  gross_profit        numeric(12,2) NOT NULL DEFAULT 0,
  lines_without_cost  integer       NOT NULL DEFAULT 0 CHECK (lines_without_cost >= 0),
  returns_total       numeric(12,2) NOT NULL DEFAULT 0,
  updated_at          timestamptz   NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, sales_channel_id, business_date)
);

CREATE TABLE daily_payment_summary (
  tenant_id            uuid          NOT NULL,
  sales_channel_id     uuid          NOT NULL,
  business_date        date          NOT NULL,
  payment_method_name  varchar(50)   NOT NULL,
  amount               numeric(12,2) NOT NULL DEFAULT 0,
  payments_count       integer       NOT NULL DEFAULT 0 CHECK (payments_count >= 0),
  PRIMARY KEY (tenant_id, sales_channel_id, business_date, payment_method_name)
);


-- migrate:down

DROP TABLE daily_payment_summary;
DROP TABLE daily_sales_summary;
DROP TABLE fact_returns;
DROP TABLE fact_payments;
DROP TABLE fact_sale_lines;
DROP TABLE dim_users;
DROP TABLE dim_sales_channels;
DROP TABLE dim_products;
