import { HealthController } from './health.controller';
import type { Database } from '../database/database.module';

describe('HealthController', () => {
  it('responde status ok', () => {
    const controller = new HealthController({} as Database);
    expect(controller.check()).toEqual({ status: 'ok' });
  });
});
