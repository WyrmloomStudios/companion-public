import { Test } from '@nestjs/testing';
import { AuthLimits, AuthLimitsService, Counter } from './auth-limits.service';
import {
  CLIENT_HEADER,
  CLIENT_SIG_HEADER,
  clientAddress,
  LIMITS,
  signClient,
  tryAgainIn,
} from './rate-limit';
import { RedisService } from '../redis/redis.service';

class MapCounter implements Counter {
  counts = new Map<string, number>();
  broken = false;
  hit(key: string) {
    if (this.broken) return Promise.reject(new Error('down'));
    const n = (this.counts.get(key) ?? 0) + 1;
    this.counts.set(key, n);
    return Promise.resolve(n);
  }
  peek(key: string) {
    if (this.broken) return Promise.reject(new Error('down'));
    return Promise.resolve({
      count: this.counts.get(key) ?? 0,
      secondsLeft: 600,
    });
  }
}

const limitsWith = (c: Counter) => new AuthLimits(c);

describe('clientAddress', () => {
  const secret = 's3cret';

  it('takes the app’s claim when it is signed with the shared secret', () => {
    const headers = {
      [CLIENT_HEADER]: '203.0.113.9',
      [CLIENT_SIG_HEADER]: signClient('203.0.113.9', secret),
    };
    expect(clientAddress(headers, '10.0.0.2', secret)).toBe('203.0.113.9');
  });

  it('ignores a claim that is unsigned, wrongly signed, or for another address', () => {
    const forged = {
      [CLIENT_HEADER]: '1.2.3.4',
      [CLIENT_SIG_HEADER]: signClient('5.6.7.8', secret),
      'do-connecting-ip': '198.51.100.7',
    };
    expect(clientAddress(forged, '10.0.0.2', secret)).toBe('198.51.100.7');
    expect(
      clientAddress({ [CLIENT_HEADER]: '1.2.3.4' }, '10.0.0.2', secret),
    ).toBe('10.0.0.2');
    expect(
      clientAddress(
        {
          [CLIENT_HEADER]: '1.2.3.4',
          [CLIENT_SIG_HEADER]: signClient('1.2.3.4', 'other'),
        },
        '10.0.0.2',
        secret,
      ),
    ).toBe('10.0.0.2');
  });

  it('trusts no claim without a secret', () => {
    const headers = {
      [CLIENT_HEADER]: '1.2.3.4',
      [CLIENT_SIG_HEADER]: signClient('1.2.3.4', ''),
    };
    expect(clientAddress(headers, '10.0.0.2', undefined)).toBe('10.0.0.2');
  });

  it('falls back to the platform header, then the socket', () => {
    expect(
      clientAddress({ 'do-connecting-ip': '9.9.9.9' }, '10.0.0.2', secret),
    ).toBe('9.9.9.9');
    expect(clientAddress({}, undefined, secret)).toBe('unknown');
  });
});

describe('AuthLimitsService', () => {
  it('refuses once a limit is used up, and not before', async () => {
    const c = new MapCounter();
    const limits = limitsWith(c);
    const limit = LIMITS.loginPerEmail('a@b.c');
    for (let i = 0; i < limit.max; i++) {
      await expect(limits.refuseIfSpent([limit])).resolves.toBeUndefined();
      await limits.count([limit]);
    }
    await expect(
      limits.refuseIfSpent([limit], 'Too many failed logins.'),
    ).rejects.toMatchObject({
      status: 429,
      message: 'Too many failed logins. Try again in 10 minutes.',
    });
  });

  it('counts then refuses past the limit', async () => {
    const c = new MapCounter();
    const limits = limitsWith(c);
    const limit = LIMITS.signupPerClient('1.2.3.4');
    for (let i = 0; i < limit.max; i++) {
      await expect(limits.countAndRefuse([limit])).resolves.toBeUndefined();
    }
    await expect(limits.countAndRefuse([limit])).rejects.toMatchObject({
      status: 429,
    });
  });

  it('keeps addresses and accounts apart', async () => {
    const c = new MapCounter();
    const limits = limitsWith(c);
    const a = LIMITS.signupPerClient('1.1.1.1');
    for (let i = 0; i < a.max; i++) await limits.countAndRefuse([a]);
    await expect(
      limits.countAndRefuse([LIMITS.signupPerClient('2.2.2.2')]),
    ).resolves.toBeUndefined();
  });

  it('lets everything through when the counter is down', async () => {
    const c = new MapCounter();
    c.broken = true;
    const limits = limitsWith(c);
    const limit = LIMITS.loginPerEmail('a@b.c');
    await expect(limits.refuseIfSpent([limit])).resolves.toBeUndefined();
    await expect(limits.count([limit])).resolves.toBeUndefined();
    await expect(limits.countAndRefuse([limit])).resolves.toBeUndefined();
  });
});

describe('tryAgainIn', () => {
  it('rounds up to whole minutes', () => {
    expect(tryAgainIn(0)).toBe('Try again in a minute.');
    expect(tryAgainIn(61)).toBe('Try again in 2 minutes.');
    expect(tryAgainIn(3600)).toBe('Try again in 60 minutes.');
  });
});

describe('AuthLimitsService under Nest', () => {
  it('resolves with only Redis provided', async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [AuthLimitsService, { provide: RedisService, useValue: {} }],
    }).compile();
    expect(moduleRef.get(AuthLimitsService)).toBeInstanceOf(AuthLimits);
  });
});
