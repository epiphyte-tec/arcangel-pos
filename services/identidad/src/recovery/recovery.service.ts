import { DATABASE, withTenant } from '@arcangel/database';
import { Inject, Injectable } from '@nestjs/common';
import { AuthRepository } from '../auth/auth.repository';
import { PasswordHasher } from '../auth/password-hasher.service';
import { generateTemporaryPassword } from '../auth/temporary-password';
import { withAuthLookup } from '../database/auth-lookup';
import type { Database } from '../database/database';
import type { UserRole, UserStatus } from '../database/db.types';
import { UserNotFoundError } from '../users/users.errors';

export interface RecoveryResult {
  userId: string;
  email: string;
  role: UserRole;
  /**
   * Se regresa para que el CLI avise: si el usuario está
   * deshabilitado, la contraseña nueva no le servirá para entrar.
   */
  status: UserStatus;
  /**
   * Contraseña temporal en claro. El CLI la imprime UNA vez en la terminal de
   * quien tiene acceso al servidor; nunca va a logs, a la bitácora ni al
   * outbox.
   */
  temporaryPassword: string;
}

/**
 * Recuperación de acceso desde el servidor: la "llave de emergencia"
 * (break-glass) cuando el dueño olvidó su contraseña y no hay otro dueño que
 * se la restablezca por la API. Solo la usa el CLI `reset-password`; no se
 * expone por HTTP. Quien la ejecuta ya tiene acceso al servidor y a la base.
 */
@Injectable()
export class RecoveryService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly repository: AuthRepository,
    private readonly passwordHasher: PasswordHasher,
  ) {}

  async resetPasswordByEmail(rawEmail: string): Promise<RecoveryResult> {
    // La base exige minúsculas (CHECK email = lower(email)), igual que en el
    // login y en el alta.
    const email = rawEmail.trim().toLowerCase();

    // 1. Buscar sin tenant: solo lectura, única excepción a RLS (ADR-0002).
    const user = await withAuthLookup(this.db, (trx) =>
      this.repository.findUserForLogin(trx, email),
    );
    if (!user) {
      throw new UserNotFoundError();
    }

    // 2. Argon2 fuera de cualquier transacción: tarda decenas de ms y no debe
    //    retener una conexión del pool.
    const temporaryPassword = generateTemporaryPassword();
    const passwordHash = await this.passwordHasher.hash(temporaryPassword);

    // 3. Escribir con el tenant del usuario.
    //
    //    Sin lockForAdmin (UsersService): ese método bloquea la tienda y
    //    verifica en la base que el ACTOR siga siendo dueño activo, para que
    //    dos dueños no se afecten entre sí. Aquí no hay actor que verificar
    //    (quien ejecuta el CLI ya tiene acceso al servidor), y solo se
    //    modifica la fila de un usuario: no hay dos filas de usuarios que se
    //    puedan bloquear en orden distinto.
    //
    //    El orden sí importa: usuario primero (updatePassword también limpia
    //    el bloqueo por intentos), tokens después, como en el refresh. Un
    //    login que verificó la contraseña vieja pierde en su UPDATE (el hash
    //    ya no coincide), y un refresh simultáneo encuentra su token revocado.
    await withTenant(this.db, user.tenant_id, async (trx) => {
      await this.repository.updatePassword(trx, user.id, passwordHash);
      await this.repository.revokeAllUserSessions(trx, user.id, 'password_reset');
      await this.repository.insertAuthEvent(trx, {
        tenantId: user.tenant_id,
        userId: user.id,
        type: 'password_reset',
        // Sin actorUserId: no hay un usuario de la app detrás, es el CLI.
        // Sin IP ni user agent: no hay petición HTTP.
        ipAddress: null,
        userAgent: null,
      });
    });

    return {
      userId: user.id,
      email,
      role: user.role,
      status: user.status,
      temporaryPassword,
    };
  }
}
