import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthService } from './auth.service';
import { AuthLimitsService } from './auth-limits.service';
import { AuthController } from './auth.controllers';
import { LiveSessionGuard } from './live-session.guard';

@Module({
  controllers: [AuthController],
  providers: [
    AuthService,
    AuthLimitsService,

    { provide: APP_GUARD, useClass: LiveSessionGuard },
  ],
  exports: [AuthService],
})
export class AuthModule {}
