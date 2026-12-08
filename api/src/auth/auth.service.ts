import {
  Injectable,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { verifySessionToken } from './session';
import { eq } from 'drizzle-orm';
import { compare, hash } from 'bcrypt';
import { db } from '../../db';
import { users } from '../../db/schema';
import { asTimeZone } from '../common/untrusted';
import { keepTimezone } from './clock';
import { LiveUsers } from './live-users';
import { signupRefusal } from './invite';
import { AuthLimitsService } from './auth-limits.service';
import { LIMITS } from './rate-limit';

@Injectable()
export class AuthService {
  private readonly saltRounds = 12;

  constructor(private readonly limits: AuthLimitsService) {}

  private readonly live = new LiveUsers(async (userId) => {
    const row = await db.query.users.findFirst({
      where: eq(users.id, userId),
      columns: { id: true },
    });
    return row !== undefined;
  });

  isLive(userId: string): Promise<boolean> {
    return this.live.isLive(userId);
  }

  forget(userId: string): void {
    this.live.forget(userId);
  }

  keepTimezone(userId: string, timezone: string): Promise<void> {
    return keepTimezone(db, userId, timezone);
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  async validateToken(
    token: string,
  ): Promise<{ userId: string; timezone: string } | null> {
    return verifySessionToken(token);
  }

  async signup(
    signupDto: {
      email: string;
      password: string;
      timezone?: string;
      inviteCode?: string;
    },
    client = 'unknown',
  ): Promise<{
    id: string;
    email: string;
  }> {
    await this.limits.countAndRefuse([LIMITS.signupPerClient(client)]);
    await this.limits.refuseIfSpent(
      [LIMITS.wrongInviteCodes()],
      'Sign-up is paused after too many wrong invite codes.',
    );

    const refusal = signupRefusal(process.env, signupDto.inviteCode);
    if (refusal) {
      if (process.env.SIGNUP_INVITE_CODE?.trim()) {
        await this.limits.count([LIMITS.wrongInviteCodes()]);
      }
      throw new ForbiddenException(refusal);
    }

    const email = signupDto.email.trim().toLowerCase();
    const password = signupDto.password;

    const timezone = asTimeZone(signupDto.timezone) ?? 'UTC';

    if (!email || !password) {
      throw new BadRequestException('Email and password are required.');
    }

    const existingUser = await db.query.users.findFirst({
      where: eq(users.email, email),
    });
    if (existingUser) {
      throw new ConflictException('An account with this email already exists.');
    }

    const passwordHash = await hash(password, this.saltRounds);
    const [createdUser] = await db
      .insert(users)
      .values({ email, passwordHash, timezone })
      .returning({ id: users.id, email: users.email });

    return createdUser;
  }

  async login(
    loginDto: { email: string; password: string },
    client = 'unknown',
  ): Promise<{
    id: string;
    email: string;
    timezone: string;
  }> {
    const email = loginDto.email.trim().toLowerCase();
    const password = loginDto.password;

    if (!email || !password) {
      throw new BadRequestException('Email and password are required.');
    }

    const limits = [LIMITS.loginPerEmail(email), LIMITS.loginPerClient(client)];
    await this.limits.refuseIfSpent(limits, 'Too many failed logins.');

    const user = await db.query.users.findFirst({
      where: eq(users.email, email),
    });

    if (!user || !(await compare(password, user.passwordHash))) {
      await this.limits.count(limits);
      throw new UnauthorizedException('Invalid email or password.');
    }

    return { id: user.id, email: user.email, timezone: user.timezone };
  }
}
