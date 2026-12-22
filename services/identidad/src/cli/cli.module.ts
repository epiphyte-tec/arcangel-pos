import { DatabaseModule } from '@arcangel/database';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { OnboardingModule } from '../onboarding/onboarding.module';
import { RecoveryModule } from '../recovery/recovery.module';

// Sin HealthModule: el CLI no levanta un servidor HTTP.
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    DatabaseModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        connectionString: config.getOrThrow<string>('DATABASE_URL'),
        poolMax: 10,
      }),
    }),
    OnboardingModule,
    RecoveryModule,
  ],
})
export class CliModule {}
