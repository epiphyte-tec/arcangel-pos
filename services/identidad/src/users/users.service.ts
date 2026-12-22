import type { AuthenticatedUser } from '@arcangel/auth';
import { DATABASE, withTenant } from '@arcangel/database';
import { Inject, Injectable } from '@nestjs/common';
import { USER_AGENT_MAX_LENGTH } from '../auth/auth.constants';
import { AuthRepository } from '../auth/auth.repository';
import { PasswordHasher } from '../auth/password-hasher.service';
import { generateTemporaryPassword } from '../auth/temporary-password';
import type { Database } from '../database/database';
import type { UserRole } from '../database/db.types';
import { isUniqueViolation } from '../database/pg-errors';
import { OutboxRepository } from '../outbox/outbox.repository';
import { userCreatedEvent } from './user.events';
import {
  ActorNotActiveOwnerError,
  EmailUnavailableError,
  UserNotFoundError,
} from './users.errors';
import { UsersRepository, type ListUsersFilter, type UserRow } from './users.repository';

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
}
