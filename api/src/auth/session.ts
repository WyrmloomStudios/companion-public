import { createHmac, timingSafeEqual } from 'node:crypto';

export type SessionPayload = { userId: string; timezone: string };

export function verifySessionToken(
  token: string | undefined,
): SessionPayload | null {
  const secret = process.env.AUTH_SECRET?.trim();
  if (!secret || !token) return null;

  const dot = token.indexOf('.');
  if (dot <= 0) return null;

  const payloadB64 = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = createHmac('sha256', secret)
    .update(payloadB64)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (
    sigBuf.length !== expectedBuf.length ||
    !timingSafeEqual(sigBuf, expectedBuf)
  )
    return null;

  try {
    const payload = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8'),
    ) as { userId?: string; timezone?: string; exp?: number };
    if (typeof payload.exp !== 'number' || payload.exp < Date.now())
      return null;
    if (typeof payload.userId !== 'string') return null;
    return { userId: payload.userId, timezone: payload.timezone ?? 'UTC' };
  } catch {
    return null;
  }
}
