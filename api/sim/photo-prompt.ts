import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { LlmService } from '../src/llm/llm.service';
import {
  PhotoPromptBrief,
  PhotoPromptService,
} from '../src/images/photo-prompt.service';

const PORTRAIT =
  'A photograph of a woman in a pale denim jacket over a plain white top at a cafe table beside a tall window. One forearm rests on the pale wooden table beside a white ceramic cup of iced coffee. Flat overcast daylight from camera left. The phone camera is at eye level, with head and shoulders filling the frame and the cafe softly blurred behind. She meets the lens with a small smile. Fully clothed.';

const SCENE =
  'A photo of a white ceramic cup of iced coffee on a pale wooden cafe table beside a window. Available afternoon light. A candid phone snapshot showing the drink, with the rest of the cafe out of focus. No person in the frame.';

const SPARSE = 'A photo of my garden, available morning light.';

function arg(name: string, fallback: number): number {
  const at = process.argv.indexOf(`--${name}`);
  if (at === -1) return fallback;

  const value = Number(process.argv[at + 1]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function words(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

async function main() {
  const scene = process.argv.includes('--scene');
  const sparse = process.argv.includes('--sparse');
  const runs = arg('runs', 1);

  const brief: PhotoPromptBrief = {
    subject: scene ? 'scene' : 'self',
    fit: 'dressed',
    prompt: sparse ? SPARSE : scene ? SCENE : PORTRAIT,
  };

  const service = new PhotoPromptService(new LlmService(new ConfigService()));
  const dir = join('sim', 'out', 'photo-prompt');
  mkdirSync(dir, { recursive: true });
  const label = sparse ? 'sparse' : scene ? 'scene' : 'portrait';

  if (runs === 1) {
    const prompt = await service.enhance(brief);
    const path = join(dir, `${label}.txt`);
    writeFileSync(path, prompt + '\n');

    console.log(prompt);
    console.log(
      `\n${prompt.length} characters; ${words(prompt)} words ` +
        `(brief was ${words(brief.prompt)}). Saved to ${path}`,
    );
    return;
  }

  console.log(`${label}: ${runs} calls, brief is ${words(brief.prompt)} words`);
  console.log('');

  const lengths: number[] = [];
  const failures = new Map<string, number>();
  const samples: string[] = [];

  const progress = () =>
    [
      `${label}: ${lengths.length} passed, ${[...failures.values()].reduce((a, b) => a + b, 0)} failed, of ${runs} requested`,
      ...(lengths.length
        ? [`words: ${[...lengths].sort((a, b) => a - b).join(' ')}`]
        : []),
      ...[...failures].map(([reason, count]) => `failed ${count}x ${reason}`),
      '',
    ].join('\n');

  for (let i = 0; i < runs; i++) {
    try {
      const prose = await service.enhance(brief);

      lengths.push(words(prose));
      samples.push(prose);
      process.stdout.write('.');

      writeFileSync(join(dir, `${label}-progress.txt`), progress());
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      const reason = why
        .replace(/^Photo prompt enrichment /, '')
        .replace(/: .*$/, '');

      failures.set(reason, (failures.get(reason) ?? 0) + 1);
      process.stdout.write('x');
      writeFileSync(join(dir, `${label}-progress.txt`), progress());
    }
  }

  const passed = lengths.length;
  console.log('\n');
  console.log(
    `passed  ${passed}/${runs}  (${Math.round((passed / runs) * 100)}%)`,
  );

  if (lengths.length) {
    const sorted = [...lengths].sort((a, b) => a - b);
    console.log(
      `words   min ${sorted[0]}  median ${sorted[Math.floor(sorted.length / 2)]}  max ${sorted[sorted.length - 1]}`,
    );
  }

  for (const [reason, count] of [...failures].sort((a, b) => b[1] - a[1])) {
    console.log(`failed  ${String(count).padStart(2)}x  ${reason}`);
  }

  if (samples.length) {
    const path = join(dir, `${label}-samples.txt`);
    writeFileSync(path, samples.join('\n\n---\n\n') + '\n');
    console.log(`\n${samples.length} sample(s) -> ${path}`);
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
