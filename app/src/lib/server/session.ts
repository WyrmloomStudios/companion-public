import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "$env/dynamic/private";

const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function getSecret(): string {
  const s = env.AUTH_SECRET?.trim();
  if (!s) {
    throw new Error("AUTH_SECRET is not set (needed for signed sessions)");
  }
  return s;
}

export type SessionUser = { id: string; email: string; timezone: string };

type Payload = {
  userId: string;
  email: string;
  timezone: string;
  exp: number;
};

export function signSession(user: SessionUser): string {
  const payload: Payload = {
    userId: user.id,
    email: user.email,
    timezone: user.timezone,
    exp: Date.now() + MAX_AGE_MS,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url",
  );
  const sig = createHmac("sha256", getSecret())
    .update(payloadB64)
    .digest("base64url");
  return `${payloadB64}.${sig}`;
}

export function verifySession(token: string | undefined): SessionUser | null {
  if (!token) return null;
  const secret = env.AUTH_SECRET?.trim();
  if (!secret) return null;

  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const payloadB64 = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!payloadB64 || !sig) return null;

  const expected = createHmac("sha256", secret)
    .update(payloadB64)
    .digest("base64url");
  const a = Buffer.from(sig, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  try {
    const payload = JSON.parse(
      Buffer.from(payloadB64, "base64url").toString("utf8"),
    ) as Payload;
    if (typeof payload.exp !== "number" || payload.exp < Date.now())
      return null;
    if (typeof payload.userId !== "string" || typeof payload.email !== "string")
      return null;
    return {
      id: payload.userId,
      email: payload.email,
      timezone: payload.timezone ?? "UTC",
    };
  } catch {
    return null;
  }
}
