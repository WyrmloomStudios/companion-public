import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

import { AuthService } from './auth.service';
import { verifySessionToken } from './session';

@Injectable()
export class LiveSessionGuard implements CanActivate {
  constructor(private readonly auth: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;

    const request = context.switchToHttp().getRequest<{
      headers?: Record<string, string | string[] | undefined>;
    }>();
    const header = request.headers?.authorization;
    const raw = Array.isArray(header) ? header[0] : header;
    const session = verifySessionToken(raw?.replace(/^Bearer\s+/i, ''));
    if (!session) return true;

    if (await this.auth.isLive(session.userId)) return true;
    throw new UnauthorizedException('This account no longer exists.');
  }
}
