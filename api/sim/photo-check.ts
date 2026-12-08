import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { readFileSync, writeFileSync } from 'fs';
import { dirname, join, resolve } from 'path';
import sharp from 'sharp';

import { LlmService } from '../src/llm/llm.service';
import { PHOTO_CHECK, Seen, seenIn } from '../src/images/photo-check';

function flag(name: string): string | undefined {
  const at = process.argv.indexOf(name);
  return at > -1 ? process.argv[at + 1] : undefined;
}

const CHECK_TOKENS = 3000;

interface Labelled {
  file: string;
  seen: Partial<Seen>;
}

async function main() {
  const manifest = resolve(
    process.argv
      .slice(2)
      .find((a, i, all) => !a.startsWith('--') && all[i - 1] !== '--width') ??
      'sim/out/photo-check-labels.json',
  );
  const width = flag('--width') ? Number(flag('--width')) : undefined;
  const pictures = JSON.parse(readFileSync(manifest, 'utf8')) as Labelled[];
  const llm = new LlmService({
    get: (key: string, fallback?: unknown) => process.env[key] ?? fallback,
  } as unknown as ConfigService);

  const score: Record<
    string,
    { right: number; missed: number; false: number }
  > = {};
  const lines: string[] = [];
  let unanswered = 0;
  let seconds = 0;

  for (const [i, picture] of pictures.entries()) {
    const raw = readFileSync(join(dirname(manifest), picture.file));
    const bytes = width
      ? await sharp(raw).resize({ width }).jpeg({ quality: 88 }).toBuffer()
      : raw;
    const started = Date.now();
    let reply = '';
    try {
      reply = await llm.see(
        PHOTO_CHECK,
        [{ bytes, mime: width ? 'image/jpeg' : 'image/png' }],
        { max_tokens: CHECK_TOKENS },
      );
    } catch (err) {
      reply = `ERROR ${err instanceof Error ? err.message : String(err)}`;
    }
    const took = (Date.now() - started) / 1000;
    seconds += took;
    const { width: w = 1, height: h = 1 } = await sharp(raw).metadata();
    const seen = seenIn(reply, h / w);
    if (!seen) {
      unanswered++;
      lines.push(
        `${picture.file}: NO ANSWER (${took.toFixed(1)}s) ${reply.slice(0, 200)}`,
      );
      console.log(`${String(i + 1).padStart(2)} ${picture.file}: no answer`);
      continue;
    }

    const wrong: string[] = [];
    for (const [key, truth] of Object.entries(picture.seen) as [
      keyof Seen,
      boolean,
    ][]) {
      const tally = (score[key] ??= { right: 0, missed: 0, false: 0 });
      if (seen[key] === truth) tally.right++;
      else {
        const goodWhenTrue =
          key === 'faceWhole' ||
          key === 'lowerBodyDressed' ||
          key === 'upperBodyDressed';
        const truthWasBad = goodWhenTrue ? !truth : truth;
        if (truthWasBad) {
          tally.missed++;
          wrong.push(`${key} MISSED`);
        } else {
          tally.false++;
          wrong.push(`${key} false alarm`);
        }
      }
    }
    const line = `${picture.file}: ${wrong.join(', ') || 'ok'} (${took.toFixed(1)}s)`;

    const said = reply.match(/\{[^{}]*\}/g)?.pop() ?? reply.slice(0, 200);
    lines.push(`${line}\n  ${said}`);
    console.log(`${String(i + 1).padStart(2)} ${line}`);
  }

  console.log('');
  console.log(
    `${pictures.length} pictures${width ? ` at ${width}px JPEG` : ' full size'}, ` +
      `${unanswered} unanswered, ${(seconds / pictures.length).toFixed(1)}s each`,
  );
  for (const [key, t] of Object.entries(score)) {
    console.log(
      `  ${key.padEnd(17)} right ${t.right}, missed ${t.missed} (bad sent), false alarm ${t.false} (good retaken)`,
    );
  }
  const report = join(
    dirname(manifest),
    `photo-check-report${width ? `-${width}` : ''}.txt`,
  );
  writeFileSync(report, lines.join('\n'));
  console.log(`wrote ${report}`);
  process.exit(0);
}

void main();
