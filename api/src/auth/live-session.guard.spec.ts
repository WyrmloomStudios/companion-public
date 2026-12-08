import { createHmac, randomBytes } from 'node:crypto';

import { UnauthorizedException } from '@nestjs/common';

import { LiveSessionGuard } from './live-session.guard';

const SECRET = randomBytes(24).toString('hex');

function tokenFor(userId: string): string {
  const payload = Buffer.from(
    JSON.stringify({ userId, timezone: 'UTC', exp: Date.now() + 60_000 }),
  ).toString('base64url');
  const sig = createHmac('sha256', SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function context(authorization?: string, type = 'http') {
  return {
    getType: () => type,
    switchToHttp: () => ({
      getRequest: () => ({
        headers: authorization ? { authorization } : {},
      }),
    }),
  } as never;
}

function guard(live: Set<string>) {
  const auth = { isLive: jest.fn(async (id: string) => live.has(id)) };
  return { guard: new LiveSessionGuard(auth as never), auth };
}

describe('a session whose account is gone', () => {
  const saved = process.env.AUTH_SECRET;
  beforeAll(() => {
    process.env.AUTH_SECRET = SECRET;
  });
  afterAll(() => {
    process.env.AUTH_SECRET = saved;
  });

  it('is refused', async () => {
    const g = guard(new Set());
    await expect(
      g.guard.canActivate(context(`Bearer ${tokenFor('gone')}`)),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('passes when the account is still there', async () => {
    const g = guard(new Set(['u1']));
    await expect(
      g.guard.canActivate(context(`Bearer ${tokenFor('u1')}`)),
    ).resolves.toBe(true);
  });

  it('leaves everything else to the controller: no token, a bad token, a socket', async () => {
    const g = guard(new Set());
    await expect(g.guard.canActivate(context())).resolves.toBe(true);
    await expect(
      g.guard.canActivate(context('Bearer not-a-token')),
    ).resolves.toBe(true);
    await expect(
      g.guard.canActivate(context(`Bearer ${tokenFor('gone')}`, 'ws')),
    ).resolves.toBe(true);
    expect(g.auth.isLive).not.toHaveBeenCalled();
  });
});
