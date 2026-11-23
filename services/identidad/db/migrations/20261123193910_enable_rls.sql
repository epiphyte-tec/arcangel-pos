-- migrate:up

CREATE FUNCTION current_tenant_id() RETURNS uuid
  LANGUAGE sql STABLE
AS $$
  SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid
$$;

-- ------------------------------------------------------------
-- La excepción de Identidad: buscar ANTES de saber el tenant.
-- En el login (por correo) y en el refresh (por hash del token)
-- todavía no sabemos de qué tienda es el usuario. El servicio
-- activa este modo SOLO en esas transacciones:
--   SELECT set_config('app.auth_lookup', 'on', true);
-- y únicamente permite LEER. Escribir siempre exige el tenant.
-- ------------------------------------------------------------
CREATE FUNCTION auth_lookup_enabled() RETURNS boolean
  LANGUAGE sql STABLE
AS $$
  SELECT coalesce(current_setting('app.auth_lookup', true), '') = 'on'
$$;

-- tenants: la tabla ES el tenant, así que compara su propio id
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tenants
  USING (id = current_tenant_id())
  WITH CHECK (id = current_tenant_id());
CREATE POLICY auth_lookup ON tenants FOR SELECT
  USING (auth_lookup_enabled());

-- users
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON users
  USING (tenant_id = current_tenant_id())
  WITH CHECK (tenant_id = current_tenant_id());
CREATE POLICY auth_lookup ON users FOR SELECT
  USING (auth_lookup_enabled());

-- refresh_tokens
ALTER TABLE refresh_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE refresh_tokens FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON refresh_tokens
  USING (tenant_id = current_tenant_id())
  WITH CHECK (tenant_id = current_tenant_id());
CREATE POLICY auth_lookup ON refresh_tokens FOR SELECT
  USING (auth_lookup_enabled());

-- auth_events: se lee solo lo de tu tienda, pero se puede registrar
-- un login fallido sin tienda (correo inexistente)
ALTER TABLE auth_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON auth_events
  USING (tenant_id = current_tenant_id())
  WITH CHECK (tenant_id = current_tenant_id() OR tenant_id IS NULL);

-- outbox NO lleva RLS: el proceso que publica lee eventos de todos los tenants.


-- migrate:down

DROP POLICY tenant_isolation ON auth_events;
ALTER TABLE auth_events NO FORCE ROW LEVEL SECURITY;
ALTER TABLE auth_events DISABLE ROW LEVEL SECURITY;

DROP POLICY auth_lookup ON refresh_tokens;
DROP POLICY tenant_isolation ON refresh_tokens;
ALTER TABLE refresh_tokens NO FORCE ROW LEVEL SECURITY;
ALTER TABLE refresh_tokens DISABLE ROW LEVEL SECURITY;

DROP POLICY auth_lookup ON users;
DROP POLICY tenant_isolation ON users;
ALTER TABLE users NO FORCE ROW LEVEL SECURITY;
ALTER TABLE users DISABLE ROW LEVEL SECURITY;

DROP POLICY auth_lookup ON tenants;
DROP POLICY tenant_isolation ON tenants;
ALTER TABLE tenants NO FORCE ROW LEVEL SECURITY;
ALTER TABLE tenants DISABLE ROW LEVEL SECURITY;

DROP FUNCTION auth_lookup_enabled();
DROP FUNCTION current_tenant_id();
