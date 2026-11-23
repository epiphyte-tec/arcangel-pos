-- migrate:up

CREATE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ------------------------------------------------------------
-- Organizaciones (tenants)
-- ------------------------------------------------------------
CREATE TYPE tenant_status AS ENUM ('active', 'suspended');

CREATE TABLE tenants (
  id          uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  name        varchar(150)  NOT NULL,
  slug        varchar(60)   NOT NULL,
  timezone    varchar(60)   NOT NULL DEFAULT 'America/Mexico_City',
  currency    char(3)       NOT NULL DEFAULT 'MXN',
  status      tenant_status NOT NULL DEFAULT 'active',
  created_at  timestamptz   NOT NULL DEFAULT now(),
  updated_at  timestamptz   NOT NULL DEFAULT now(),

  CONSTRAINT tenants_slug_uq UNIQUE (slug),
  -- slug legible para URLs: minúsculas, números y guiones
  CONSTRAINT tenants_slug_format_ck CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  -- Moneda ISO 4217: tres letras mayúsculas
  CONSTRAINT tenants_currency_format_ck CHECK (currency ~ '^[A-Z]{3}$')
);

CREATE TRIGGER tenants_set_updated_at
  BEFORE UPDATE ON tenants
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ------------------------------------------------------------
-- Usuarios
-- ------------------------------------------------------------
CREATE TYPE user_role   AS ENUM ('owner', 'seller');
CREATE TYPE user_status AS ENUM ('active', 'disabled');

CREATE TABLE users (
  id                   uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid         NOT NULL REFERENCES tenants (id),
  email                varchar(254) NOT NULL,
  display_name         varchar(150) NOT NULL,
  password_hash        varchar(255) NOT NULL,
  role                 user_role    NOT NULL,
  status               user_status  NOT NULL DEFAULT 'active',
  failed_login_count   integer      NOT NULL DEFAULT 0 CHECK (failed_login_count >= 0),
  locked_until         timestamptz,
  last_login_at        timestamptz,
  password_changed_at  timestamptz  NOT NULL DEFAULT now(),
  created_at           timestamptz  NOT NULL DEFAULT now(),
  updated_at           timestamptz  NOT NULL DEFAULT now(),

  -- Único en TODO el sistema: el login solo pide correo y contraseña
  CONSTRAINT users_email_uq UNIQUE (email),
  -- Siempre en minúsculas, para que "David@x.com" y "david@x.com" no sean dos usuarios
  CONSTRAINT users_email_lowercase_ck CHECK (email = lower(email)),
  -- Nunca se guarda una contraseña en claro: solo hashes Argon2id
  CONSTRAINT users_password_hash_argon2_ck CHECK (password_hash LIKE '$argon2id$%')
);

CREATE INDEX users_tenant_idx ON users (tenant_id);

CREATE TRIGGER users_set_updated_at
  BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();


-- migrate:down

DROP TABLE users;
DROP TYPE user_status;
DROP TYPE user_role;
DROP TABLE tenants;
DROP TYPE tenant_status;
DROP FUNCTION set_updated_at();
