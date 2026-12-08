import { Controller, Post, Body, Req } from '@nestjs/common';
import type { Request } from 'express';
import { AuthService } from './auth.service';
import { clientAddress } from './rate-limit';

function clientOf(req: Request): string {
  return clientAddress(
    req.headers,
    req.socket?.remoteAddress,
    process.env.AUTH_SECRET,
  );
}

@Controller()
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('signup')
  signup(
    @Body()
    signupDto: {
      email: string;
      password: string;
      timezone?: string;
      inviteCode?: string;
    },
    @Req() req: Request,
  ): Promise<{ id: string; email: string }> {
    return this.authService.signup(signupDto, clientOf(req));
  }

  @Post('login')
  login(
    @Body() loginDto: { email: string; password: string },
    @Req() req: Request,
  ): Promise<{ id: string; email: string }> {
    return this.authService.login(loginDto, clientOf(req));
  }
}
