-- migrate:up

-- ------------------------------------------------------------
-- Tenant actual de la sesión/transacción.
-- El servicio lo fija al abrir cada transacción:
--   SELECT set_config('app.tenant_id', '<uuid>', true);
-- Si no está fijado, devuelve NULL y ninguna política deja pasar nada
-- (falla cerrado: sin tenant no se ve ni se escribe nada).
-- ------------------------------------------------------------
CREATE FUNCTION current_tenant_id() RETURNS uuid
  LANGUAGE sql STABLE
AS $$
  SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid
$$;

-- ------------------------------------------------------------
-- Catálogo
-- ------------------------------------------------------------
ALTER TABLE brands ENABLE ROW LEVEL SECURITY;
ALTER TABLE brands FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON brands
  USING (tenant_id = current_tenant_id())
  WITH CHECK (tenant_id = current_tenant_id());

ALTER TABLE product_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_lines FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON product_lines
  USING (tenant_id = current_tenant_id())
  WITH CHECK (tenant_id = current_tenant_id());

ALTER TABLE products ENABLE ROW LEVEL SECURITY;
ALTER TABLE products FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON products
  USING (tenant_id = current_tenant_id())
  WITH CHECK (tenant_id = current_tenant_id());

ALTER TABLE barcodes ENABLE ROW LEVEL SECURITY;
ALTER TABLE barcodes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON barcodes
  USING (tenant_id = current_tenant_id())
  WITH CHECK (tenant_id = current_tenant_id());

-- ------------------------------------------------------------
-- Existencias
-- ------------------------------------------------------------
ALTER TABLE locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE locations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON locations
  USING (tenant_id = current_tenant_id())
  WITH CHECK (tenant_id = current_tenant_id());

ALTER TABLE stock_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_movements FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON stock_movements
  USING (tenant_id = current_tenant_id())
  WITH CHECK (tenant_id = current_tenant_id());

ALTER TABLE stock_levels ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_levels FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON stock_levels
  USING (tenant_id = current_tenant_id())
  WITH CHECK (tenant_id = current_tenant_id());

-- ------------------------------------------------------------
-- Importación de Excel
-- ------------------------------------------------------------
ALTER TABLE exports ENABLE ROW LEVEL SECURITY;
ALTER TABLE exports FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON exports
  USING (tenant_id = current_tenant_id())
  WITH CHECK (tenant_id = current_tenant_id());

ALTER TABLE imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE imports FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON imports
  USING (tenant_id = current_tenant_id())
  WITH CHECK (tenant_id = current_tenant_id());

ALTER TABLE import_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE import_rows FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON import_rows
  USING (tenant_id = current_tenant_id())
  WITH CHECK (tenant_id = current_tenant_id());

-- outbox y processed_events NO llevan RLS a propósito:
-- son infraestructura. El proceso que publica el outbox lee eventos
-- de todos los tenants, y processed_events no tiene tenant_id.


-- migrate:down

DROP POLICY tenant_isolation ON import_rows;
ALTER TABLE import_rows NO FORCE ROW LEVEL SECURITY;
ALTER TABLE import_rows DISABLE ROW LEVEL SECURITY;

DROP POLICY tenant_isolation ON imports;
ALTER TABLE imports NO FORCE ROW LEVEL SECURITY;
ALTER TABLE imports DISABLE ROW LEVEL SECURITY;

DROP POLICY tenant_isolation ON exports;
ALTER TABLE exports NO FORCE ROW LEVEL SECURITY;
ALTER TABLE exports DISABLE ROW LEVEL SECURITY;

DROP POLICY tenant_isolation ON stock_levels;
ALTER TABLE stock_levels NO FORCE ROW LEVEL SECURITY;
ALTER TABLE stock_levels DISABLE ROW LEVEL SECURITY;

DROP POLICY tenant_isolation ON stock_movements;
ALTER TABLE stock_movements NO FORCE ROW LEVEL SECURITY;
ALTER TABLE stock_movements DISABLE ROW LEVEL SECURITY;

DROP POLICY tenant_isolation ON locations;
ALTER TABLE locations NO FORCE ROW LEVEL SECURITY;
ALTER TABLE locations DISABLE ROW LEVEL SECURITY;

DROP POLICY tenant_isolation ON barcodes;
ALTER TABLE barcodes NO FORCE ROW LEVEL SECURITY;
ALTER TABLE barcodes DISABLE ROW LEVEL SECURITY;

DROP POLICY tenant_isolation ON products;
ALTER TABLE products NO FORCE ROW LEVEL SECURITY;
ALTER TABLE products DISABLE ROW LEVEL SECURITY;

DROP POLICY tenant_isolation ON product_lines;
ALTER TABLE product_lines NO FORCE ROW LEVEL SECURITY;
ALTER TABLE product_lines DISABLE ROW LEVEL SECURITY;

DROP POLICY tenant_isolation ON brands;
ALTER TABLE brands NO FORCE ROW LEVEL SECURITY;
ALTER TABLE brands DISABLE ROW LEVEL SECURITY;

DROP FUNCTION current_tenant_id();
