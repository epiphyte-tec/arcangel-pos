import { Module } from '@nestjs/common';
import { OnboardingRepository } from './onboarding.repository';
import { OnboardingService } from './onboarding.service';
import { PasswordModule } from '../auth/password.module';
import { OutboxModule } from '../outbox/outbox.module';

@Module({
  imports: [PasswordModule, OutboxModule],
  providers: [OnboardingService, OnboardingRepository],
  exports: [OnboardingService],
})
export class OnboardingModule {}
