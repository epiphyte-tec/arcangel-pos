import { Module } from '@nestjs/common';
import { OnboardingRepository } from './onboarding.repository';
import { OnboardingService } from './onboarding.service';
import { PasswordModule } from '../auth/password.module';

@Module({
  imports: [PasswordModule],
  providers: [OnboardingService, OnboardingRepository],
  exports: [OnboardingService],
})
export class OnboardingModule {}
