import { withTenant } from '@arcangel/database';
import type { Database } from '../database/database';
import type { OutboxRepository } from '../outbox/outbox.repository';
import { EmptyTenantUpdateError } from './tenant.errors';
import type { TenantChanges, TenantRepository, TenantRow } from './tenant.repository';
import { TenantService } from './tenant.service';

/**
 * Igual que en password-change.service.spec.ts: no se imita Kysely, se
 * reemplaza nuestro helper. withTenant llama a `work` con un trx falso, sin
 * BEGIN, set_config ni COMMIT.
 *
 * jest.mock se eleva por encima de los imports: la fábrica solo puede usar
 * variables cuyo nombre empiece con `mock`, y mockTrx se lee al llamarla.
 */
const mockTrx = { fake: 'trx' };
jest.mock('@arcangel/database', () => ({
  // Conserva el resto del paquete; solo se reemplaza withTenant.
  ...jest.requireActual<typeof import('@arcangel/database')>('@arcangel/database'),
  withTenant: jest.fn(
    (_db: unknown, _tenantId: string, work: (trx: unknown) => Promise<unknown>) =>
      work(mockTrx),
  ),
}));

const withTenantMock = withTenant as jest.Mock;

const TENANT_ID = '0193a1b2-0000-7000-8000-0000000000aa';

const tenant: TenantRow = {
  id: TENANT_ID,
  name: 'Arcángel Toys',
  slug: 'arcangel-toys',
  timezone: 'America/Mexico_City',
  currency: 'MXN',
  status: 'active',
};

describe('TenantService', () => {
  let repository: jest.Mocked<Pick<TenantRepository, 'findById' | 'update'>>;
  let outbox: jest.Mocked<Pick<OutboxRepository, 'insertEvent'>>;
  let service: TenantService;

  beforeEach(() => {
    // El mock del módulo vive entre tests: se limpian sus llamadas.
    withTenantMock.mockClear();

    repository = {
      findById: jest.fn().mockResolvedValue(tenant),
      update: jest.fn(),
    };
    outbox = {
      insertEvent: jest.fn().mockResolvedValue(undefined),
    };

    service = new TenantService(
      {} as Database, // withTenant está simulado: nunca usa la base
      repository as unknown as TenantRepository,
      outbox as unknown as OutboxRepository,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('getTenant', () => {
    it('1. regresa la tienda y usa el tenantId recibido en withTenant y en el repository', async () => {
      await expect(service.getTenant(TENANT_ID)).resolves.toEqual(tenant);

      expect(withTenantMock).toHaveBeenCalledWith(
        expect.anything(),
        TENANT_ID,
        expect.any(Function),
      );
      expect(repository.findById).toHaveBeenCalledWith(mockTrx, TENANT_ID);
    });

    it('2. sin fila: lanza Error (falla nuestra, no del cliente)', async () => {
      repository.findById.mockResolvedValue(undefined);

      await expect(service.getTenant(TENANT_ID)).rejects.toThrow(Error);
    });
  });

  describe('updateTenant', () => {
    it('3. con {}: EmptyTenantUpdateError, sin abrir la transacción', async () => {
      await expect(service.updateTenant(TENANT_ID, {})).rejects.toBeInstanceOf(
        EmptyTenantUpdateError,
      );

      expect(withTenantMock).not.toHaveBeenCalled();
      expect(repository.update).not.toHaveBeenCalled();
      expect(outbox.insertEvent).not.toHaveBeenCalled();
    });

    it('4. con { name: undefined, timezone: undefined }: igual que con {}', async () => {
      // Así llega un DTO con target ES2023: las llaves existen aunque el body
      // no las traiga. Object.keys daría 2 y dejaría pasar un UPDATE vacío.
      const changes: TenantChanges = { name: undefined, timezone: undefined };

      await expect(service.updateTenant(TENANT_ID, changes)).rejects.toBeInstanceOf(
        EmptyTenantUpdateError,
      );

      expect(withTenantMock).not.toHaveBeenCalled();
      expect(repository.update).not.toHaveBeenCalled();
      expect(outbox.insertEvent).not.toHaveBeenCalled();
    });

    it('5. solo timezone: pasa el cambio al repository y regresa la tienda actualizada', async () => {
      const updated: TenantRow = { ...tenant, timezone: 'America/Tijuana' };
      repository.update.mockResolvedValue(updated);

      await expect(
        service.updateTenant(TENANT_ID, { timezone: 'America/Tijuana' }),
      ).resolves.toEqual(updated);

      expect(withTenantMock).toHaveBeenCalledWith(
        expect.anything(),
        TENANT_ID,
        expect.any(Function),
      );
      expect(repository.update).toHaveBeenCalledWith(mockTrx, TENANT_ID, {
        timezone: 'America/Tijuana',
      });
    });

    it('6. el evento usa el mismo trx que el UPDATE y su payload sale de la fila regresada', async () => {
      // La fila difiere de lo enviado (la base pudo normalizar el nombre) y
      // trae campos que no venían en los cambios: el evento debe reflejar la
      // fila, que es el estado real de la tienda.
      const updated: TenantRow = { ...tenant, name: 'Arcángel Toys MX' };
      repository.update.mockResolvedValue(updated);

      await service.updateTenant(TENANT_ID, { name: '  arcángel toys mx  ' });

      expect(outbox.insertEvent).toHaveBeenCalledTimes(1);
      const [trx, event] = outbox.insertEvent.mock.calls[0];
      // Misma transacción: el evento se confirma o se deshace con el cambio.
      expect(trx).toBe(mockTrx);
      expect(event).toEqual({
        tenantId: TENANT_ID,
        eventType: 'TenantUpdated',
        payload: {
          tenantId: TENANT_ID,
          name: 'Arcángel Toys MX',
          slug: 'arcangel-toys',
          timezone: 'America/Mexico_City',
          currency: 'MXN',
          status: 'active',
          updatedAt: expect.any(String),
        },
      });
    });

    it('7. la fecha del evento se toma después del UPDATE', async () => {
      const beforeUpdate = new Date('2026-12-21T18:00:00.000Z');
      const afterUpdate = new Date('2026-12-21T18:00:02.500Z');
      jest.useFakeTimers({ now: beforeUpdate });

      // El UPDATE "tarda": adelanta el reloj, como si hubiera esperado el
      // bloqueo de la fila. Una fecha tomada antes del UPDATE sería la vieja.
      repository.update.mockImplementation(async () => {
        jest.setSystemTime(afterUpdate);
        return tenant;
      });

      await service.updateTenant(TENANT_ID, { name: 'Arcángel Toys' });

      const [, event] = outbox.insertEvent.mock.calls[0];
      expect(event.payload.updatedAt).toBe(afterUpdate.toISOString());
    });

    it('8. si repository.update falla, el error se propaga y no se escribe ningún evento', async () => {
      const failure = new Error('falla de la base');
      repository.update.mockRejectedValue(failure);

      await expect(
        service.updateTenant(TENANT_ID, { name: 'Arcángel Toys' }),
      ).rejects.toBe(failure);

      expect(outbox.insertEvent).not.toHaveBeenCalled();
    });
  });
});
