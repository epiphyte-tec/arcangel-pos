-- migrate:up

CREATE FUNCTION current_tenant_id() RETURNS uuid
  LANGUAGE sql STABLE
AS $$
  SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid
$$;

ALTER TABLE sales_channels ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales_channels FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sales_channels
  USING (tenant_id = current_tenant_id())
  WITH CHECK (tenant_id = current_tenant_id());

ALTER TABLE payment_methods ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_methods FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON payment_methods
  USING (tenant_id = current_tenant_id())
  WITH CHECK (tenant_id = current_tenant_id());

ALTER TABLE sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sales
  USING (tenant_id = current_tenant_id())
  WITH CHECK (tenant_id = current_tenant_id());

ALTER TABLE sale_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE sale_lines FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sale_lines
  USING (tenant_id = current_tenant_id())
  WITH CHECK (tenant_id = current_tenant_id());

ALTER TABLE sale_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE sale_payments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sale_payments
  USING (tenant_id = current_tenant_id())
  WITH CHECK (tenant_id = current_tenant_id());

ALTER TABLE sale_returns ENABLE ROW LEVEL SECURITY;
ALTER TABLE sale_returns FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sale_returns
  USING (tenant_id = current_tenant_id())
  WITH CHECK (tenant_id = current_tenant_id());

ALTER TABLE sale_return_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE sale_return_lines FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sale_return_lines
  USING (tenant_id = current_tenant_id())
  WITH CHECK (tenant_id = current_tenant_id());

-- outbox NO lleva RLS: el proceso que publica lee eventos de todos los tenants.


-- migrate:down

DROP POLICY tenant_isolation ON sale_return_lines;
ALTER TABLE sale_return_lines NO FORCE ROW LEVEL SECURITY;
ALTER TABLE sale_return_lines DISABLE ROW LEVEL SECURITY;

DROP POLICY tenant_isolation ON sale_returns;
ALTER TABLE sale_returns NO FORCE ROW LEVEL SECURITY;
ALTER TABLE sale_returns DISABLE ROW LEVEL SECURITY;

DROP POLICY tenant_isolation ON sale_payments;
ALTER TABLE sale_payments NO FORCE ROW LEVEL SECURITY;
ALTER TABLE sale_payments DISABLE ROW LEVEL SECURITY;

DROP POLICY tenant_isolation ON sale_lines;
ALTER TABLE sale_lines NO FORCE ROW LEVEL SECURITY;
ALTER TABLE sale_lines DISABLE ROW LEVEL SECURITY;

DROP POLICY tenant_isolation ON sales;
ALTER TABLE sales NO FORCE ROW LEVEL SECURITY;
ALTER TABLE sales DISABLE ROW LEVEL SECURITY;

DROP POLICY tenant_isolation ON payment_methods;
ALTER TABLE payment_methods NO FORCE ROW LEVEL SECURITY;
ALTER TABLE payment_methods DISABLE ROW LEVEL SECURITY;

DROP POLICY tenant_isolation ON sales_channels;
ALTER TABLE sales_channels NO FORCE ROW LEVEL SECURITY;
ALTER TABLE sales_channels DISABLE ROW LEVEL SECURITY;

DROP FUNCTION current_tenant_id();
