import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'crypto';
import { eq } from 'drizzle-orm';

import { db } from '../db';
import { companionImages, companions, users } from '../db/schema';
import { resolvePublicAssetUrl } from '../src/companions/companions.service';
import { ImageStore } from '../src/images/image-store';
import { ImagesRepository } from '../src/images/images.repository';

const KEEP = process.argv.includes('--keep');

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

function config(): ConfigService {
  return {
    get: (key: string) => process.env[key],
  } as unknown as ConfigService;
}

async function fetchWithRetry(url: string): Promise<Response> {
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const res = await fetch(url);
    if (res.ok || res.status !== 404) return res;

    await new Promise((r) => setTimeout(r, 400 * attempt));
  }

  return fetch(url);
}

async function main() {
  const missing = [
    'R2_ENDPOINT',
    'R2_BUCKET',
    'R2_ACCESS_KEY_ID',
    'R2_SECRET_ACCESS_KEY',
  ].filter((key) => !process.env[key]?.trim());

  if (missing.length) {
    console.log(`Not configured. Missing: ${missing.join(', ')}`);
    return;
  }

  console.log('');
  console.log(`endpoint : ${process.env.R2_ENDPOINT}`);
  console.log(`bucket   : ${process.env.R2_BUCKET}`);
  console.log(`cdn base : ${process.env.ASSET_CDN_BASE ?? '(unset)'}`);
  console.log('');

  const store = new ImageStore(config());
  let failures = 0;

  const stored = await store.put(PNG, 'image/png');
  console.log(`stored   : ${stored.path}  (${stored.bytes} bytes)`);

  const url = resolvePublicAssetUrl(stored.path);
  console.log(`public   : ${url}`);

  const res = await fetchWithRetry(url);
  console.log(`fetched  : ${res.status} ${res.statusText}`);

  if (!res.ok) {
    failures += 1;
    console.log('');
    console.log('  The object was written but is not served at that URL.');
    console.log('  403 means the bucket is not public for reads.');
    console.log('  404 means ASSET_CDN_BASE does not point at the bucket');
    console.log('  root, so the stored path and the object key disagree.');
  } else {
    const back = Buffer.from(await res.arrayBuffer());
    const same = sha(back) === sha(PNG);

    console.log(
      `bytes    : ${back.length} back, ${same ? 'identical' : 'DIFFERENT'}`,
    );
    console.log(`type     : ${res.headers.get('content-type')}`);
    console.log(`cache    : ${res.headers.get('cache-control')}`);

    if (!same) failures += 1;
  }

  const [someone] = await db.select().from(users).limit(1);
  const [companion] = await db.select().from(companions).limit(1);

  let recordedId: string | null = null;

  if (someone && companion) {
    const images = new ImagesRepository(db);
    const row = await images.record({
      userId: someone.id,
      companionId: companion.id,
      conversationId: null,
      path: stored.path,
      prompt: 'a 1x1 png, which is not much of a prompt',
      description: 'a test image from the storage harness',
      seed: 281474976710655,
      lora: 'none',
    });

    recordedId = row.id;

    const same = row.seed === 281474976710655;
    console.log(`recorded : ${row.id}  seed ${same ? 'intact' : 'CHANGED'}`);
    if (!same) failures += 1;
  } else {
    console.log('recorded : skipped, no seeded user or companion');
  }

  console.log('');
  console.log(failures === 0 ? 'All checks passed.' : `${failures} FAILED.`);
  console.log('');

  if (KEEP) {
    console.log('Left the object and the row in place.');
    return;
  }

  if (recordedId) {
    await db.delete(companionImages).where(eq(companionImages.id, recordedId));
  }
  await store.remove(stored.path);

  const gone = await fetch(resolvePublicAssetUrl(stored.path));
  console.log(`cleaned up: object now ${gone.status}, row removed`);
}

void main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
