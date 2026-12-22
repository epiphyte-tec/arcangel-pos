import type { Config } from 'jest';

// Aparte de jest.config.ts: `npm test` sigue siendo rápido y sin base de datos.
const config: Config = {
  moduleFileExtensions: ['js', 'json', 'ts'],
  rootDir: '.',
  testRegex: 'test/integration/.*\\.int-spec\\.ts$',
  transform: { '^.+\\.(t|j)s$': 'ts-jest' },
  testEnvironment: 'node',
  globalSetup: './test/integration/support/global-setup.ts',
};

export default config;
