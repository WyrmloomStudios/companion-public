import { createHmac, timingSafeEqual } from 'node:crypto';

export type Limit = { key: string; max: number; windowSeconds: number };

const MINUTE = 60;
const HOUR = 60 * MINUTE;

export const LIMITS = {
  loginPerEmail: (email: string): Limit => ({
    key: `auth:login:email:${email}`,
    max: 10,
    windowSeconds: 15 * MINUTE,
  }),
  loginPerClient: (client: string): Limit => ({
    key: `auth:login:client:${client}`,
    max: 30,
    windowSeconds: 15 * MINUTE,
  }),
  signupPerClient: (client: string): Limit => ({
    key: `auth:signup:client:${client}`,
    max: 5,
    windowSeconds: HOUR,
  }),
  wrongInviteCodes: (): Limit => ({
    key: 'auth:signup:wrong-code',
    max: 50,
    windowSeconds: HOUR,
  }),
};

export function tryAgainIn(secondsLeft: number): string {
  const minutes = Math.max(1, Math.ceil(secondsLeft / MINUTE));
  return minutes === 1
    ? 'Try again in a minute.'
    : `Try again in ${minutes} minutes.`;
}

export const CLIENT_HEADER = 'x-elsewhere-client';
export const CLIENT_SIG_HEADER = 'x-elsewhere-client-sig';

export function signClient(address: string, secret: string): string {
  return createHmac('sha256', secret)
    .update(`client:${address}`)
    .digest('base64url');
}

function first(v: string | string[] | undefined): string | undefined {
  const s = Array.isArray(v) ? v[0] : v;
  return s?.trim() || undefined;
}

export function clientAddress(
  headers: Record<string, string | string[] | undefined>,
  socketAddress: string | undefined,
  secret: string | undefined,
): string {
  const claimed = first(headers[CLIENT_HEADER]);
  const sig = first(headers[CLIENT_SIG_HEADER]);
  if (claimed && sig && secret?.trim()) {
    const want = Buffer.from(signClient(claimed, secret.trim()));
    const got = Buffer.from(sig);
    if (want.length === got.length && timingSafeEqual(want, got)) {
      return claimed;
    }
  }
  return (
    first(headers['do-connecting-ip']) ?? socketAddress?.trim() ?? 'unknown'
  );
}
