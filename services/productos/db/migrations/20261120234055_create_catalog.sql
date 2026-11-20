-- migrate:up

-- Mantiene updated_at al día en cada UPDATE (mecánica, no regla de negocio)
CREATE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TABLE brands (
  id          uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid         NOT NULL,
  name        varchar(100) NOT NULL,
  created_at  timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT brands_tenant_name_uq UNIQUE (tenant_id, name)
);

CREATE TABLE product_lines (
  id          uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid         NOT NULL,
  brand_id    uuid         NOT NULL REFERENCES brands (id),
  name        varchar(100) NOT NULL,
  created_at  timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT product_lines_tenant_brand_name_uq UNIQUE (tenant_id, brand_id, name)
);

CREATE TABLE products (
  id               uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid          NOT NULL,
  sku              varchar(50)   NOT NULL,
  name             varchar(200)  NOT NULL,
  brand_id         uuid          NOT NULL REFERENCES brands (id),
  product_line_id  uuid          REFERENCES product_lines (id),
  list_price       numeric(12,2) NOT NULL CHECK (list_price >= 0),
  cost             numeric(12,2) CHECK (cost >= 0),
  image_key        varchar(300),
  is_active        boolean       NOT NULL DEFAULT true,
  version          integer       NOT NULL DEFAULT 1,
  created_at       timestamptz   NOT NULL DEFAULT now(),
  updated_at       timestamptz   NOT NULL DEFAULT now(),
  CONSTRAINT products_tenant_sku_uq UNIQUE (tenant_id, sku)
);

CREATE INDEX products_tenant_name_idx    ON products (tenant_id, name);
CREATE INDEX products_brand_idx          ON products (brand_id);
CREATE INDEX products_product_line_idx   ON products (product_line_id);

CREATE TRIGGER products_set_updated_at
  BEFORE UPDATE ON products
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE barcodes (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid        NOT NULL,
  product_id  uuid        NOT NULL REFERENCES products (id),
  code        varchar(50) NOT NULL,
  CONSTRAINT barcodes_product_code_uq UNIQUE (product_id, code)
);

-- No único: el mismo código puede pertenecer a varios SKUs (nuevo / caja dañada)
CREATE INDEX barcodes_tenant_code_idx ON barcodes (tenant_id, code);


-- migrate:down

DROP TABLE barcodes;
DROP TABLE products;
DROP TABLE product_lines;
DROP TABLE brands;
DROP FUNCTION set_updated_at();
