export const VAPID_VARS = [
  'VAPID_PUBLIC_KEY',
  'VAPID_PRIVATE_KEY',
  'VAPID_SUBJECT',
] as const;

export type EnsureResult =
  | { action: 'present' }
  | { action: 'partial'; missing: string[] }
  | { action: 'generated'; text: string };

export function ensureVapidKeys(
  envFile: string,
  processEnv: Record<string, string | undefined>,
  generate: () => { publicKey: string; privateKey: string },
): EnsureResult {
  const fromFile = parseEnv(envFile);
  const value = (name: string) =>
    (processEnv[name] ?? fromFile[name] ?? '').trim();

  const missing = VAPID_VARS.filter((name) => !value(name));
  if (missing.length === 0) return { action: 'present' };
  if (missing.length < VAPID_VARS.length) return { action: 'partial', missing };

  const keys = generate();
  const block = [
    '',
    '# Push notifications. Generated once for local development by',
    '# scripts/ensure-vapid-keys.ts -- keep them: replacing the pair cuts off',
    '# every browser already subscribed.',
    `VAPID_PUBLIC_KEY=${keys.publicKey}`,
    `VAPID_PRIVATE_KEY=${keys.privateKey}`,
    'VAPID_SUBJECT=mailto:dev@localhost.invalid',
    '',
  ].join('\n');

  const kept = envFile
    .split('\n')
    .filter((line) => {
      const match = /^\s*(?:export\s+)?(VAPID_[A-Z_]+)\s*=/.exec(line);
      return !match || !(VAPID_VARS as readonly string[]).includes(match[1]);
    })
    .join('\n');
  const separator = kept === '' || kept.endsWith('\n') ? '' : '\n';
  return { action: 'generated', text: `${kept}${separator}${block}` };
}

function parseEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(
      line,
    );
    if (!match) continue;
    out[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}
