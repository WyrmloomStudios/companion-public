export class VisionRefusedError extends Error {
  readonly refused = true as const;
  constructor(message: string) {
    super(message);
    this.name = 'VisionRefusedError';
  }
}

const REFUSAL_CODES = new Set(['1301', 'content_policy_violation']);
const REFUSAL_WORDS =
  /unsafe or sensitive content|content[_ ]policy|content moderation|safety system|flagged as/i;

export function visionRefusedForContent(error: unknown): boolean {
  if (error instanceof VisionRefusedError) return true;
  const err = error as {
    status?: number;
    code?: string | number;
    message?: string;
    error?: { code?: string | number; message?: string };
  } | null;
  if (!err || typeof err !== 'object') return false;
  const code = String(err.code ?? err.error?.code ?? '');
  if (REFUSAL_CODES.has(code)) return true;
  const text = `${err.message ?? ''} ${err.error?.message ?? ''}`;
  return err.status === 400 && REFUSAL_WORDS.test(text);
}
