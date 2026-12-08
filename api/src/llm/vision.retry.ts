import OpenAI from 'openai';

export function visionRetryDelay(
  error: unknown,
  attempt: number,
): number | null {
  const err = error as {
    status?: number;
    code?: string | number;
    error?: { code?: string | number };
    headers?: Headers;
  } | null;
  const code = String(err?.code ?? err?.error?.code ?? '');
  if (code === '1113' || code === 'insufficient_quota') return null;
  if (err?.headers?.get('x-should-retry') === 'false') return null;
  const status = err?.status;
  const transient =
    error instanceof OpenAI.APIConnectionError ||
    status === 403 ||
    status === 408 ||
    status === 409 ||
    status === 429 ||
    (status !== undefined && status >= 500);
  if (!transient) return null;

  const milliseconds = err?.headers?.get('retry-after-ms');
  const after = err?.headers?.get('retry-after');
  let delay = milliseconds ? Number(milliseconds) : NaN;
  if (!Number.isFinite(delay) && after) {
    delay = Number(after) * 1000;
    if (!Number.isFinite(delay)) delay = Date.parse(after) - Date.now();
  }

  if (Number.isFinite(delay) && delay >= 0)
    return delay <= 60_000 ? delay : null;
  return Math.min(2000 * 2 ** attempt, 8000) * (0.75 + Math.random() * 0.25);
}
