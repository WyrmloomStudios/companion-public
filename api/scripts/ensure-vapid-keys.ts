import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import webpush from 'web-push';
import { ensureVapidKeys } from '../src/push/vapid-env';

const envPath = resolve(__dirname, '..', '.env');

function main() {
  if (process.env.NODE_ENV === 'production') return;

  const current = existsSync(envPath) ? readFileSync(envPath, 'utf8') : '';
  const result = ensureVapidKeys(current, process.env, () =>
    webpush.generateVAPIDKeys(),
  );

  if (result.action === 'partial') {
    console.warn(
      `[vapid] Not generating keys: ${result.missing.join(', ')} missing while the others are set. Fix .env or remove all three.`,
    );
    return;
  }
  if (result.action === 'generated') {
    writeFileSync(envPath, result.text);
    console.log(`[vapid] Generated push notification keys into ${envPath}`);
  }
}

try {
  main();
} catch (err) {
  console.warn(
    `[vapid] Could not ensure keys: ${err instanceof Error ? err.message : String(err)}`,
  );
}
