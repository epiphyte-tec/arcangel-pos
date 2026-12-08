import { Inject, Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/access-token.verifier';
import { InvalidAccessTokenError } from '../auth/auth.errors';
import { DATABASE, type Database } from '../database/database.module';
import { withTenant } from '../database/tenant-transaction';
import { MeRepository, type MeRow } from './me.repository';

@Injectable()
export class MeService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly repository: MeRepository,
  ) {}

  /**
   * Datos actuales del usuario del token, leídos de la base.
   * El tenant sale del JWT (ADR-0002): con RLS, un userId de otra tienda
   * simplemente no se encuentra.
   */
  async getMe(user: AuthenticatedUser): Promise<MeRow> {
    const me = await withTenant(this.db, user.tenantId, (trx) =>
      this.repository.findMe(trx, user.userId),
    );

    // El token puede seguir vigente (hasta 15 min) aunque el usuario ya se
    // haya borrado o deshabilitado: para la API, ese token ya no vale.
    if (!me || me.status !== 'active') {
      throw new InvalidAccessTokenError();
    }
    return me;
  }
}
