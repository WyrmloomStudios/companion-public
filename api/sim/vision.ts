import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { Logger } from '@nestjs/common';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { LlmService } from '../src/llm/llm.service';
import { Picture } from '../src/llm/vision';

const argv = process.argv.slice(2);
const at = argv.indexOf('--ask');
const budgetAt = argv.indexOf('--budget');

const BUDGET = budgetAt === -1 ? undefined : Number(argv[budgetAt + 1]);

const REMOTE = argv.includes('--remote');
const WHICH = (at === -1 ? argv : argv.slice(0, at)).filter(
  (one, i) =>
    Boolean(one) &&
    !one.startsWith('--') &&
    argv[i - 1] !== '--budget' &&
    i !== budgetAt,
);
const ASK =
  (at === -1 ? undefined : argv[at + 1]) ??
  'Describe what is in this image in one sentence. If there is legible text, quote it exactly.';

async function find(name: string): Promise<Picture> {
  if (REMOTE && /^https?:\/\//i.test(name)) {
    console.log(`
${name}  (handed to the provider to fetch)`);
    return { url: name };
  }

  if (/^https?:\/\//i.test(name)) {
    const res = await fetch(name, {
      signal: AbortSignal.timeout(30_000),

      headers: { 'user-agent': 'elsewhere-vision-sim/1.0 (local testing)' },
    });
    if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);

    const bytes = Buffer.from(await res.arrayBuffer());
    const mime = (res.headers.get('content-type') ?? '').split(';')[0].trim();
    if (!mime.startsWith('image/')) {
      throw new Error(`${name}: served ${mime || 'no content type'}`);
    }

    console.log(
      `\n${name}\n  downloaded here: ${(bytes.length / 1024).toFixed(1)} KB, ${mime}`,
    );
    return { bytes, mime };
  }

  for (const path of [
    resolve(process.cwd(), name),
    resolve(process.cwd(), 'test', name),
  ]) {
    if (!existsSync(path)) continue;
    const bytes = readFileSync(path);
    console.log(`\n${path}: ${(bytes.length / 1024).toFixed(1)} KB`);
    return { bytes, mime: mimeOf(path) };
  }

  throw new Error(
    `no such picture: ${name} -- looked in the working directory and in test/`,
  );
}

function mimeOf(path: string): string {
  const ext = path.toLowerCase().split('.').pop() ?? '';
  const known: Record<string, string> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    gif: 'image/gif',
  };

  const mime = known[ext];
  if (!mime) throw new Error(`not an image this will send: .${ext}`);
  return mime;
}

async function main(): Promise<void> {
  Logger.overrideLogger(['error', 'warn', 'log', 'debug']);

  const config = new ConfigService();

  const llm = new LlmService(config);

  const names = WHICH.length ? WHICH : ['test_image_person.jpg'];
  const pictures = await Promise.all(names.map((name) => find(name)));

  console.log(`asking: ${ASK}\n`);

  const started = Date.now();
  const said = await llm.see(ASK, pictures, { max_tokens: BUDGET });
  const took = Date.now() - started;

  console.log(said ? `said (${took}ms):\n  ${said}` : `nothing, in ${took}ms`);
}

void main()
  .then(() => {
    setTimeout(() => undefined, 0);
  })
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
