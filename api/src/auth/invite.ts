import { createHash, timingSafeEqual } from 'node:crypto';

export type SignupGate = 'open' | 'needs_code' | 'closed';

export function signupGateFor(
  code: string | undefined,
  nodeEnv: string | undefined,
): SignupGate {
  if (code?.trim()) return 'needs_code';
  return nodeEnv === 'production' ? 'closed' : 'open';
}

export function inviteMatches(expected: string, given: unknown): boolean {
  if (typeof given !== 'string') return false;

  const a = createHash('sha256').update(expected.trim()).digest();
  const b = createHash('sha256').update(given.trim()).digest();
  return timingSafeEqual(a, b);
}

export function signupRefusal(
  env: { SIGNUP_INVITE_CODE?: string; NODE_ENV?: string },
  given: unknown,
): string | null {
  const gate = signupGateFor(env.SIGNUP_INVITE_CODE, env.NODE_ENV);
  if (gate === 'open') return null;
  if (gate === 'closed') return 'Sign-up is closed.';
  return inviteMatches(env.SIGNUP_INVITE_CODE!, given)
    ? null
    : 'That invite code is not right.';
}
