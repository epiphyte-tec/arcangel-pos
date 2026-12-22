import type { AuthenticatedUser } from '@arcangel/auth';
import { DATABASE, withTenant } from '@arcangel/database';
import { Inject, Injectable } from '@nestjs/common';
import type { Transaction } from 'kysely';
import { USER_AGENT_MAX_LENGTH } from '../auth/auth.constants';
import { AuthRepository } from '../auth/auth.repository';
import { PasswordHasher } from '../auth/password-hasher.service';
import { generateTemporaryPassword } from '../auth/temporary-password';
import type { Database } from '../database/database';
import type { AuthEventType, DB, UserRole } from '../database/db.types';
import { isUniqueViolation } from '../database/pg-errors';
import { OutboxRepository } from '../outbox/outbox.repository';
import { userCreatedEvent, userUpdatedEvent } from './user.events';
import {
  ActorNotActiveOwnerError,
  CannotModifySelfError,
  EmailUnavailableError,
  EmptyUserUpdateError,
  UserNotFoundError,
} from './users.errors';
import {
  UsersRepository,
  type ListUsersFilter,
  type UserChanges,
  type UserRow,
} from './users.repository';

// Nombre de la restricción en la migración create_tenants_users.
const EMAIL_UNIQUE_CONSTRAINT = 'users_email_uq';

export interface UserPage {
  items: UserRow[];
  total: number;
  limit: number;
  offset: number;
}

export interface CreateUserInput {
  /** Quien hace el alta: su tenant es el del usuario nuevo (ADR-0002). */
  actor: AuthenticatedUser;
  email: string;
  displayName: string;
  role: UserRole;
  ipAddress: string | null;
  userAgent: string | null;
}

export interface CreateUserResult {
  user: UserRow;
  /**
   * Contraseña temporal en claro. Este resultado es el ÚNICO lugar por donde
   * sale: el controller la muestra una sola vez a quien hizo el alta. Nunca
   * va en logs, en la bitácora (auth_events) ni en el outbox.
   */
  temporaryPassword: string;
}

/** Lo común a toda operación de un dueño sobre un usuario existente. */
export interface UserAdminInput {
  /** Quien hace el cambio: su tenant es el del usuario afectado (ADR-0002). */
  actor: AuthenticatedUser;
  /**
   * Id del usuario afectado, tal como llegó en la URL. Solo sirve para
   * buscarlo: después de lockForAdmin se usa target.id (ver lockForAdmin).
   */
  userId: string;
  ipAddress: string | null;
  userAgent: string | null;
}

export interface UpdateUserInput extends UserAdminInput {
  /** Campos opcionales del PATCH: undefined = no vino, no se toca. */
  changes: UserChanges;
}

@Injectable()
export class UsersService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly repository: UsersRepository,
    private readonly authRepository: AuthRepository,
    private readonly outbox: OutboxRepository,
    private readonly passwordHasher: PasswordHasher,
  ) {}

  /** Usuarios de la tienda del token, paginados. */
  async listUsers(tenantId: string, filter: ListUsersFilter): Promise<UserPage> {
    return withTenant(this.db, tenantId, async (trx) => {
      // Secuenciales, no Promise.all: una transacción usa UNA conexión, y una
      // conexión de Postgres ejecuta una consulta a la vez.
      const items = await this.repository.list(trx, tenantId, filter);
      const total = await this.repository.count(trx, tenantId, filter.status);

      return { items, total, limit: filter.limit, offset: filter.offset };
    });
  }

  /** Un usuario de la tienda del token. De otra tienda = no existe (RLS + filtro). */
  async getUser(tenantId: string, userId: string): Promise<UserRow> {
    const user = await withTenant(this.db, tenantId, (trx) =>
      this.repository.findById(trx, tenantId, userId),
    );
    if (!user) {
      throw new UserNotFoundError();
    }
    return user;
  }

  /**
   * Alta de un usuario con contraseña temporal. Registra `user_created` en la
   * bitácora y `UserCreated` en el outbox, en la misma transacción que el alta.
   */
  async createUser(input: CreateUserInput): Promise<CreateUserResult> {
    const tenantId = input.actor.tenantId;
    // La base exige minúsculas (users_email_lowercase_ck): igual que en el
    // alta de tiendas, se normaliza aquí para que un "Ana@Tienda.mx" no
    // termine en un 500 por violar el CHECK.
    const email = input.email.trim().toLowerCase();
    const userAgent = input.userAgent?.slice(0, USER_AGENT_MAX_LENGTH) ?? null;

    // Argon2 tarda a propósito (decenas de ms y 19 MiB de RAM): se calcula
    // ANTES de abrir la transacción para no retener una conexión del pool.
    const temporaryPassword = generateTemporaryPassword();
    const passwordHash = await this.passwordHasher.hash(temporaryPassword);

    let user: UserRow;
    try {
      user = await withTenant(this.db, tenantId, async (trx) => {
        // ¿Por qué verificar en la base si el token ya dice 'owner'? Porque el
        // token vive hasta 15 min después de que deshabiliten o degraden a su
        // dueño. Si en ese lapso pudiera crear OTRO dueño, convertiría un
        // acceso que debía terminar en uno permanente (con su propia
        // contraseña). lockActiveOwner además bloquea la fila: nadie puede
        // darlo de baja hasta el commit de esta alta.
        const isActiveOwner = await this.repository.lockActiveOwner(
          trx,
          tenantId,
          input.actor.userId,
        );
        if (!isActiveOwner) {
          // Sin escrituras todavía: el rollback no borra nada que deba quedar.
          throw new ActorNotActiveOwnerError();
        }

        const created = await this.repository.insert(trx, {
          tenantId,
          email,
          displayName: input.displayName,
          passwordHash,
          role: input.role,
        });

        await this.authRepository.insertAuthEvent(trx, {
          tenantId,
          userId: created.id, // el usuario afectado: el que se creó
          actorUserId: input.actor.userId, // quien lo creó
          type: 'user_created',
          ipAddress: input.ipAddress,
          userAgent,
        });

        // Fecha tomada después del INSERT, como en TenantService: el orden de
        // las fechas sigue el orden real de los cambios.
        const occurredAt = new Date();
        await this.outbox.insertEvent(
          trx,
          userCreatedEvent(
            {
              id: created.id,
              tenantId,
              displayName: created.display_name,
              role: created.role,
            },
            occurredAt,
          ),
        );

        return created;
      });
    } catch (error) {
      // Fuera del callback de withTenant, no adentro: cuando una sentencia
      // falla, Postgres deja la transacción abortada y rechaza todo lo que
      // siga hasta el ROLLBACK. Aquí la transacción ya terminó, y traducir el
      // error no puede esconder ese estado ni intentar más SQL sobre ella.
      if (isUniqueViolation(error) && error.constraint === EMAIL_UNIQUE_CONSTRAINT) {
        throw new EmailUnavailableError();
      }
      throw error;
    }

    return { user, temporaryPassword };
  }

  /**
   * Edición de un usuario: nombre, rol o estado (baja y reactivación).
   *
   * ¿Por qué siempre queda al menos un dueño activo, sin contarlos?
   * - El actor es un dueño activo, verificado y bloqueado dentro de esta
   *   transacción (lockActiveOwner), no según su token.
   * - No puede cambiar su propio rol ni su estado (paso 3).
   * - Las ediciones de usuarios de una tienda van en fila
   *   (lockTenantForUserAdmin), así que nadie más lo degrada o lo da de baja
   *   mientras tanto.
   * Entonces, después de cualquier edición, el actor sigue siendo dueño
   * activo: la tienda nunca se queda sin dueño. Contar dueños ("si hay más de
   * uno, permitir") sería más frágil: dos ediciones concurrentes podrían
   * contar 2 cada una y dejar 0.
   */
  async updateUser(input: UpdateUserInput): Promise<UserRow> {
    const { actor, userId, changes } = input;
    const tenantId = actor.tenantId;
    const userAgent = input.userAgent?.slice(0, USER_AGENT_MAX_LENGTH) ?? null;

    // 1. Nada que modificar. Se compara con undefined: las llaves del DTO
    //    siempre existen (ES2023), así que Object.keys no sirve.
    if (
      changes.displayName === undefined &&
      changes.role === undefined &&
      changes.status === undefined
    ) {
      throw new EmptyUserUpdateError();
    }

    return withTenant(this.db, tenantId, async (trx) => {
      // 2. Bloqueos en el orden común: tienda, actor, usuario.
      const current = await this.lockForAdmin(trx, actor, userId);

      // 3. El propio actor solo puede cambiar su nombre. Su rol y su estado
      //    no: es lo que garantiza que siempre quede un dueño activo (ver el
      //    comentario del método).
      //
      //    Se compara con current.id y no con el userId de la URL: Postgres
      //    reconoce el mismo UUID en mayúsculas o minúsculas, pero `===` no.
      //    Con la URL, un dueño podría darse de baja a sí mismo enviando su id
      //    en mayúsculas: la comparación fallaría y la base encontraría su
      //    fila de todos modos. current.id viene de la base, siempre en su
      //    forma normalizada (minúsculas), igual que el del token.
      //
      //    Sin escrituras todavía: el rollback no borra nada que deba quedar.
      if (
        current.id === actor.userId &&
        (changes.role !== undefined || changes.status !== undefined)
      ) {
        throw new CannotModifySelfError('No puedes cambiar tu propio rol ni tu estado.');
      }

      // 4. Solo los campos que cambian de verdad. Mandar el mismo valor no
      //    escribe, no registra eventos ni revoca nada (PATCH idempotente).
      const effective: UserChanges = {
        displayName:
          changes.displayName !== undefined && changes.displayName !== current.display_name
            ? changes.displayName
            : undefined,
        role: changes.role !== undefined && changes.role !== current.role ? changes.role : undefined,
        status:
          changes.status !== undefined && changes.status !== current.status
            ? changes.status
            : undefined,
      };
      if (
        effective.displayName === undefined &&
        effective.role === undefined &&
        effective.status === undefined
      ) {
        return current;
      }

      // 5. La fila del usuario se modifica ANTES de tocar sus tokens.
      //    Desde aquí, current.id y no el userId de la URL (ver lockForAdmin).
      const updated = await this.repository.update(trx, tenantId, current.id, effective);

      const auditEvent = (type: AuthEventType) =>
        this.insertAdminAuditEvent(trx, input, current.id, type, userAgent);

      // 6. Baja: se cierran todas sus sesiones en la misma transacción. Va
      //    después del UPDATE de users: un refresh simultáneo (que bloquea al
      //    usuario con FOR SHARE) espera este commit y encuentra al usuario
      //    inactivo, o termina antes y su token nuevo también se revoca aquí.
      const disabled = current.status === 'active' && updated.status === 'disabled';
      if (disabled) {
        await this.authRepository.revokeAllUserSessions(trx, current.id, 'user_disabled');
        await auditEvent('user_disabled');
      }

      // 7. Cualquier otro cambio real: nombre, rol o reactivación. Una baja que
      //    además cambia el nombre registra los dos eventos.
      const reactivated = current.status === 'disabled' && updated.status === 'active';
      if (effective.displayName !== undefined || effective.role !== undefined || reactivated) {
        await auditEvent('user_updated');
      }

      // 8. Estado completo, desde la fila que regresó el UPDATE. La fecha se
      //    toma después: now() en la base es el inicio de la transacción.
      const occurredAt = new Date();
      await this.outbox.insertEvent(
        trx,
        userUpdatedEvent(
          {
            id: updated.id,
            tenantId,
            displayName: updated.display_name,
            role: updated.role,
            status: updated.status,
          },
          occurredAt,
        ),
      );

      return updated;
    });
  }

  /**
   * Cierra todas las sesiones del usuario (p. ej. un teléfono perdido). No
   * cambia su contraseña ni su estado: puede volver a iniciar sesión.
   *
   * Se permite sobre uno mismo: cerrar las propias sesiones no puede dejar a
   * la tienda sin dueño, y es útil si el dueño perdió un dispositivo. Su
   * access token actual sigue vivo hasta 15 min (ADR-0002).
   */
  async revokeSessions(input: UserAdminInput): Promise<void> {
    const { actor } = input;
    const tenantId = actor.tenantId;
    const userAgent = input.userAgent?.slice(0, USER_AGENT_MAX_LENGTH) ?? null;

    await withTenant(this.db, tenantId, async (trx) => {
      // Bloquear al usuario ANTES de tocar sus tokens: un refresh simultáneo
      // espera este commit y encuentra su token revocado (ver lockForAdmin).
      const target = await this.lockForAdmin(trx, actor, input.userId);

      const revoked = await this.authRepository.revokeAllUserSessions(
        trx,
        target.id,
        'admin_revoked',
      );

      // Solo si de verdad cerró alguna: repetir la llamada no llena la
      // bitácora de eventos que no cambiaron nada.
      if (revoked > 0) {
        await this.insertAdminAuditEvent(trx, input, target.id, 'sessions_revoked', userAgent);
      }
    });
  }

  /**
   * Restablece la contraseña de un usuario que la olvidó: genera una temporal,
   * la guarda (hash), desbloquea la cuenta y cierra todas sus sesiones.
   * Regresa la contraseña en claro: el controller la muestra UNA vez al dueño
   * y nunca va a logs, a la bitácora ni al outbox.
   *
   * No publica en el outbox: la contraseña no es parte del estado que otros
   * servicios copian (nombre, rol, estado). Ningún consumidor necesita saber
   * que cambió, y un evento solo publicaría un dato sensible (cuándo se
   * restableció la contraseña de quién) a sistemas sin RLS de Identidad. El
   * rastro queda en la bitácora (auth_events), que vive solo aquí.
   */
  async resetPassword(input: UserAdminInput): Promise<string> {
    const { actor } = input;
    const tenantId = actor.tenantId;
    const userAgent = input.userAgent?.slice(0, USER_AGENT_MAX_LENGTH) ?? null;

    // Argon2 ANTES de la transacción, como en createUser: tarda decenas de ms
    // y no debe retener una conexión del pool ni los bloqueos.
    const temporaryPassword = generateTemporaryPassword();
    const passwordHash = await this.passwordHasher.hash(temporaryPassword);

    await withTenant(this.db, tenantId, async (trx) => {
      const target = await this.lockForAdmin(trx, actor, input.userId);

      // Su propia contraseña la cambia con la actual (POST /v1/me/password):
      // así un token robado del dueño no basta para tomar su cuenta. Se
      // compara target.id, no el id de la URL (ver lockForAdmin).
      if (target.id === actor.userId) {
        throw new CannotModifySelfError('Para cambiar tu propia contraseña usa POST /v1/me/password.');
      }

      // Usuario primero (updatePassword también limpia el bloqueo por
      // intentos), tokens después: el mismo orden que el refresh.
      await this.authRepository.updatePassword(trx, target.id, passwordHash);
      await this.authRepository.revokeAllUserSessions(trx, target.id, 'password_reset');
      await this.insertAdminAuditEvent(trx, input, target.id, 'password_reset', userAgent);
    });

    return temporaryPassword;
  }

  /**
   * Bloqueos comunes de toda operación de un dueño sobre un usuario, en este
   * orden: tienda → actor → usuario. Regresa la fila del usuario afectado.
   *
   * El orden es siempre el mismo (y los tokens, si se tocan, van después),
   * para que dos operaciones concurrentes no formen un ciclo de espera
   * (deadlock). Los throw de aquí ocurren antes de cualquier escritura: el
   * rollback no borra nada que deba quedar.
   *
   * Después de llamarlo, usa target.id y nunca el userId recibido: Postgres
   * reconoce el mismo UUID en mayúsculas o minúsculas, pero `===` no.
   * target.id viene de la base, normalizado igual que el id del token.
   */
  private async lockForAdmin(
    trx: Transaction<DB>,
    actor: AuthenticatedUser,
    userId: string,
  ): Promise<UserRow> {
    const tenantId = actor.tenantId;

    // Pone en fila las operaciones sobre usuarios de esta tienda.
    await this.repository.lockTenantForUserAdmin(trx, tenantId);

    // El token puede tener hasta 15 min: el rol vigente se verifica aquí.
    const isActiveOwner = await this.repository.lockActiveOwner(trx, tenantId, actor.userId);
    if (!isActiveOwner) {
      throw new ActorNotActiveOwnerError();
    }

    const target = await this.repository.findByIdForUpdate(trx, tenantId, userId);
    if (!target) {
      throw new UserNotFoundError();
    }
    return target;
  }

  /** Evento de bitácora de una operación de administración sobre un usuario. */
  private insertAdminAuditEvent(
    trx: Transaction<DB>,
    input: UserAdminInput,
    targetId: string,
    type: AuthEventType,
    userAgent: string | null,
  ): Promise<void> {
    return this.authRepository.insertAuthEvent(trx, {
      tenantId: input.actor.tenantId,
      userId: targetId, // el usuario afectado
      actorUserId: input.actor.userId, // quien hizo el cambio
      type,
      ipAddress: input.ipAddress,
      userAgent,
    });
  }
}
