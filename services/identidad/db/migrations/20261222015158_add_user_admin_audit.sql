-- migrate:up

-- ------------------------------------------------------------
-- Bitácora de la administración de usuarios (PR B y C)
-- ------------------------------------------------------------
-- Un ADD VALUE por valor: Postgres no acepta una lista en un solo ALTER TYPE.
-- Dentro de la transacción de dbmate se pueden agregar, pero no USAR, hasta
-- el commit: esta migración no inserta eventos con los valores nuevos.
ALTER TYPE auth_event_type ADD VALUE 'user_created';
ALTER TYPE auth_event_type ADD VALUE 'user_updated';
ALTER TYPE auth_event_type ADD VALUE 'user_disabled';
ALTER TYPE auth_event_type ADD VALUE 'sessions_revoked';
ALTER TYPE auth_event_type ADD VALUE 'password_reset';

-- user_id es el usuario AFECTADO; actor_user_id, quien hizo el cambio (el
-- dueño que dio de alta, editó o deshabilitó a un vendedor).
-- NULL cuando lo hace el propio usuario (login, logout, cambio de su
-- contraseña) o el CLI, que no tiene un usuario detrás.
-- Nullable y sin DEFAULT: agregarla no reescribe la tabla, y los eventos que
-- ya existen quedan con NULL, que es correcto (todos son del propio usuario).
ALTER TABLE auth_events
  ADD COLUMN actor_user_id uuid REFERENCES users (id);


-- migrate:down

ALTER TABLE auth_events DROP COLUMN actor_user_id;

-- Postgres no permite quitar valores de un enum: se recrea el tipo con los
-- 7 valores originales y se convierte la columna a través de texto.
--
-- Si ya hay eventos con alguno de los valores nuevos, el USING falla
-- ("invalid input value for enum") y el rollback se aborta completo. Es a
-- propósito: revertir el esquema no debe borrar bitácora. Para hacerlo, hay
-- que decidir antes, de forma explícita, qué hacer con esos eventos.
ALTER TYPE auth_event_type RENAME TO auth_event_type_old;

CREATE TYPE auth_event_type AS ENUM (
  'login_succeeded',
  'login_failed',
  'logout',
  'token_refreshed',
  'token_reuse_detected',
  'account_locked',
  'password_changed'
);

-- Reescribe la tabla sin disparar el trigger de solo INSERT: ese trigger es
-- de fila (BEFORE UPDATE OR DELETE) y un ALTER TABLE no ejecuta UPDATEs.
ALTER TABLE auth_events
  ALTER COLUMN type TYPE auth_event_type USING type::text::auth_event_type;

DROP TYPE auth_event_type_old;
