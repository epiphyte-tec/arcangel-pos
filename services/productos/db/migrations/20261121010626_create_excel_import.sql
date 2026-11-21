-- migrate:up

-- ------------------------------------------------------------
-- Exportaciones: guardan la "foto base" del merge de tres vías
-- ------------------------------------------------------------
CREATE TABLE exports (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid        NOT NULL,
  user_id     uuid        NOT NULL,
  snapshot    jsonb       NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX exports_tenant_created_idx ON exports (tenant_id, created_at);

-- ------------------------------------------------------------
-- Importaciones
-- ------------------------------------------------------------
CREATE TYPE import_mode   AS ENUM ('initial', 'edit', 'physical_count');
CREATE TYPE import_status AS ENUM ('validating', 'pending_confirmation', 'applied', 'cancelled', 'failed');

CREATE TABLE imports (
  id          uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid          NOT NULL,
  export_id   uuid          REFERENCES exports (id),
  mode        import_mode   NOT NULL,
  status      import_status NOT NULL DEFAULT 'validating',
  file_name   varchar(255)  NOT NULL,
  summary     jsonb,
  user_id     uuid          NOT NULL,
  created_at  timestamptz   NOT NULL DEFAULT now(),
  applied_at  timestamptz,

  -- La edición compara contra una exportación; la carga inicial no tiene ninguna
  CONSTRAINT imports_edit_requires_export_ck   CHECK (mode <> 'edit'    OR export_id IS NOT NULL),
  CONSTRAINT imports_initial_without_export_ck CHECK (mode <> 'initial' OR export_id IS NULL),
  -- applied_at existe si y solo si la importación se aplicó
  CONSTRAINT imports_applied_at_ck CHECK ((status = 'applied') = (applied_at IS NOT NULL))
);

CREATE INDEX imports_tenant_created_idx ON imports (tenant_id, created_at);
CREATE INDEX imports_export_idx         ON imports (export_id);

-- ------------------------------------------------------------
-- Renglones de la vista previa
-- ------------------------------------------------------------
CREATE TYPE import_row_action   AS ENUM ('create', 'update', 'adjust_stock', 'no_change', 'conflict', 'error');
CREATE TYPE conflict_resolution AS ENUM ('keep_system', 'use_file');

CREATE TABLE import_rows (
  id             uuid                PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid                NOT NULL,
  import_id      uuid                NOT NULL REFERENCES imports (id) ON DELETE CASCADE,
  row_number     integer             NOT NULL CHECK (row_number > 0),
  product_id     uuid                REFERENCES products (id),
  action         import_row_action   NOT NULL,
  data           jsonb               NOT NULL,
  changes        jsonb,
  resolution     conflict_resolution,
  error_message  varchar(500),
  created_at     timestamptz         NOT NULL DEFAULT now(),

  CONSTRAINT import_rows_import_row_uq UNIQUE (import_id, row_number),
  -- Hay mensaje de error si y solo si la acción es error
  CONSTRAINT import_rows_error_message_ck CHECK ((action = 'error') = (error_message IS NOT NULL)),
  -- Solo un conflicto puede tener resolución
  CONSTRAINT import_rows_resolution_ck CHECK (resolution IS NULL OR action = 'conflict'),
  -- Un artículo nuevo todavía no tiene ID
  CONSTRAINT import_rows_create_without_product_ck CHECK (action <> 'create' OR product_id IS NULL)
);

CREATE INDEX import_rows_import_action_idx ON import_rows (import_id, action);
CREATE INDEX import_rows_product_idx       ON import_rows (product_id);


-- migrate:down

DROP TABLE import_rows;
DROP TYPE conflict_resolution;
DROP TYPE import_row_action;
DROP TABLE imports;
DROP TYPE import_status;
DROP TYPE import_mode;
DROP TABLE exports;
