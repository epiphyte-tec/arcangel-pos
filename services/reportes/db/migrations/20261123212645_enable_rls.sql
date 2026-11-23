-- migrate:up

-- El consumidor de eventos fija el tenant que viene en cada evento
-- antes de escribir: SELECT set_config('app.tenant_id', '<uuid>', true);
CREATE FUNCTION current_tenant_id() RETURNS uuid
  LANGUAGE sql STABLE
AS $$
  SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid
$$;

ALTER TABLE dim_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE dim_products FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON dim_products
  USING (tenant_id = current_tenant_id())
  WITH CHECK (tenant_id = current_tenant_id());

ALTER TABLE dim_sales_channels ENABLE ROW LEVEL SECURITY;
ALTER TABLE dim_sales_channels FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON dim_sales_channels
  USING (tenant_id = current_tenant_id())
  WITH CHECK (tenant_id = current_tenant_id());

ALTER TABLE dim_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE dim_users FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON dim_users
  USING (tenant_id = current_tenant_id())
  WITH CHECK (tenant_id = current_tenant_id());

ALTER TABLE fact_sale_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE fact_sale_lines FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON fact_sale_lines
  USING (tenant_id = current_tenant_id())
  WITH CHECK (tenant_id = current_tenant_id());

ALTER TABLE fact_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE fact_payments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON fact_payments
  USING (tenant_id = current_tenant_id())
  WITH CHECK (tenant_id = current_tenant_id());

ALTER TABLE fact_returns ENABLE ROW LEVEL SECURITY;
ALTER TABLE fact_returns FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON fact_returns
  USING (tenant_id = current_tenant_id())
  WITH CHECK (tenant_id = current_tenant_id());

ALTER TABLE daily_sales_summary ENABLE ROW LEVEL SECURITY;
ALTER TABLE daily_sales_summary FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON daily_sales_summary
  USING (tenant_id = current_tenant_id())
  WITH CHECK (tenant_id = current_tenant_id());

ALTER TABLE daily_payment_summary ENABLE ROW LEVEL SECURITY;
ALTER TABLE daily_payment_summary FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON daily_payment_summary
  USING (tenant_id = current_tenant_id())
  WITH CHECK (tenant_id = current_tenant_id());

-- processed_events NO lleva RLS: no tiene tenant_id.


-- migrate:down

DROP POLICY tenant_isolation ON daily_payment_summary;
ALTER TABLE daily_payment_summary NO FORCE ROW LEVEL SECURITY;
ALTER TABLE daily_payment_summary DISABLE ROW LEVEL SECURITY;

DROP POLICY tenant_isolation ON daily_sales_summary;
ALTER TABLE daily_sales_summary NO FORCE ROW LEVEL SECURITY;
ALTER TABLE daily_sales_summary DISABLE ROW LEVEL SECURITY;

DROP POLICY tenant_isolation ON fact_returns;
ALTER TABLE fact_returns NO FORCE ROW LEVEL SECURITY;
ALTER TABLE fact_returns DISABLE ROW LEVEL SECURITY;

DROP POLICY tenant_isolation ON fact_payments;
ALTER TABLE fact_payments NO FORCE ROW LEVEL SECURITY;
ALTER TABLE fact_payments DISABLE ROW LEVEL SECURITY;

DROP POLICY tenant_isolation ON fact_sale_lines;
ALTER TABLE fact_sale_lines NO FORCE ROW LEVEL SECURITY;
ALTER TABLE fact_sale_lines DISABLE ROW LEVEL SECURITY;

DROP POLICY tenant_isolation ON dim_users;
ALTER TABLE dim_users NO FORCE ROW LEVEL SECURITY;
ALTER TABLE dim_users DISABLE ROW LEVEL SECURITY;

DROP POLICY tenant_isolation ON dim_sales_channels;
ALTER TABLE dim_sales_channels NO FORCE ROW LEVEL SECURITY;
ALTER TABLE dim_sales_channels DISABLE ROW LEVEL SECURITY;

DROP POLICY tenant_isolation ON dim_products;
ALTER TABLE dim_products NO FORCE ROW LEVEL SECURITY;
ALTER TABLE dim_products DISABLE ROW LEVEL SECURITY;

DROP FUNCTION current_tenant_id();
