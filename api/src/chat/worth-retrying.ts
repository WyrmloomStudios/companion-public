const TRANSIENT_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);

const TRANSIENT_TEXT = [
  'timed out',
  'timeout',
  'econnreset',
  'econnrefused',
  'enotfound',
  'socket hang up',

  'network error',
  'network request failed',
  'parallel limit',
  'rate limit',
  'overloaded',
  'temporarily unavailable',
];

export function worthRetrying(err: unknown): boolean {
  if (!err) return false;

  const status = (err as { status?: unknown }).status;
  if (typeof status === 'number') return TRANSIENT_STATUS.has(status);

  const message = (
    err instanceof Error ? err.message : typeof err === 'string' ? err : ''
  ).toLowerCase();

  if (TRANSIENT_TEXT.some((phrase) => message.includes(phrase))) return true;

  const cause = (err as { cause?: unknown }).cause;
  if (cause && cause !== err) return worthRetrying(cause);

  if (err instanceof AggregateError) {
    return err.errors.length > 0 && err.errors.every((i) => worthRetrying(i));
  }

  return false;
}
