import { Injectable } from '@nestjs/common';
import type { Transaction } from 'kysely';
import type { DB, UserRole, UserStatus } from '../database/db.types';

export interface MeRow {
  id: string;
  email: string;
  display_name: string;
  role: UserRole;
  status: UserStatus;
  tenant_id: string;
  name: string;
  timezone: string;
  currency: string;
}

/**
 * Lecturas de la cuenta propia. No abre transacciones: el service abre
 * `withTenant` con el tenant del token y pasa `trx`.
 */
@Injectable()
export class MeRepository {
  /** Usuario y su tienda. RLS ya filtra por el tenant de la transacción. */
  findMe(trx: Transaction<DB>, userId: string): Promise<MeRow | undefined> {
    return trx
      .selectFrom('users')
      .innerJoin('tenants', 'tenants.id', 'users.tenant_id')
      .select([
        'users.id',
        'users.email',
        'users.display_name',
        'users.role',
        'users.status',
        'tenants.id as tenant_id',
        'tenants.name',
        'tenants.timezone',
        'tenants.currency',
      ])
      .where('users.id', '=', userId)
      .executeTakeFirst();
  }
}
