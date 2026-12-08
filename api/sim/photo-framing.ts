import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { eq } from 'drizzle-orm';

import { db } from '../db';
import { companions } from '../db/schema';
import { toAppearance, toLora } from '../src/companions/appearance';
import { PhotoService } from '../src/images/photo.service';
import {
  PhotoPromptBrief,
  PhotoPromptService,
} from '../src/images/photo-prompt.service';
import { LlmService } from '../src/llm/llm.service';
import {
  loadConfiguredModels,
  loadConfiguredWorkflow,
} from '../src/images/workflow.provider';
import { simModelsPath, simWorkflowPaths } from './workflow-paths';

function flag(name: string): string | undefined {
  const at = process.argv.indexOf(name);
  return at > -1 ? process.argv[at + 1] : undefined;
}
const bodyFile = flag('--body-file');
const framing = flag('--framing');
const positional = process.argv
  .slice(2)
  .filter(
    (a, i, all) =>
      !a.startsWith('--') &&
      all[i - 1] !== '--body-file' &&
      all[i - 1] !== '--framing',
  );
const [name = 'Dani', what = 'a selfie', fit = 'dressed', runsArg = '20'] =
  positional;
const runs = Number(runsArg);

const SHOTS: [string, RegExp][] = [
  ['mirror', /\bmirror\b/i],
  [
    'full-length',
    /full[- ]body|full[- ]length (?!trousers)|head to (?:toe|foot)|whole (?:body|figure)|entire (?:body|figure)/i,
  ],
  [
    'waist-up',
    /waist[- ]up|from the waist|hips? up|to (?:her|his|their) waist|mid-thigh/i,
  ],
  [
    'close',
    /head and shoulders|chest[- ]up|shoulders[- ]up|from the chest|close(?:-up| crop| frame)|face fills/i,
  ],
  ['sitting', /\bsit(?:s|ting)\b|\bseated\b|cross-legged|\blying\b|curled up/i],
];

const LEG_WEAR =
  /\b(sweatpants|joggers|trousers|jeans|leggings|shorts|skirt|dress|chinos|slacks|cargos|pants|overalls|pyjamas|pajamas|tights)\b/i;

const FAILS: Record<string, RegExp> = {
  low: /low angle|low-angle|from below|looking up at|upward angle|angled up|near the floor|ground level|worm/i,

  shoes:
    /sneakers|shoes|boots|trainers|(?<!(?:few|several|some|couple of) )\bfeet\b/i,
};

function config(): ConfigService {
  return { get: (key: string) => process.env[key] } as unknown as ConfigService;
}

function tally(counts: Record<string, number>, key: string) {
  counts[key] = (counts[key] ?? 0) + 1;
}

async function main() {
  const workflow = loadConfiguredWorkflow(simWorkflowPaths());
  if (!workflow) return;

  const [companion] = await db
    .select()
    .from(companions)
    .where(eq(companions.name, name))
    .limit(1);
  if (!companion) {
    console.log(`No companion called ${name}.`);
    return;
  }

  const real = new PhotoPromptService(new LlmService(config()));
  let brief = '';
  let prose = '';
  let failed = '';
  const prompts = {
    enhance: async (b: PhotoPromptBrief, signal?: AbortSignal) => {
      brief = b.prompt;
      try {
        prose = await real.enhance(b, signal);
      } catch (err) {
        failed = err instanceof Error ? err.message : String(err);
        throw err;
      }
      return prose;
    },
  };

  const service = new PhotoService(
    {
      run: () =>
        Promise.resolve({
          bytes: Buffer.alloc(0),
          filename: 'dry-run.png',
          contentType: 'image/png',
        }),
    } as never,
    {
      put: () => Promise.resolve({ path: 'dry-run/never.png', bytes: 0 }),
    } as never,
    { record: () => Promise.resolve({ id: 'dry-run' }) } as never,
    {
      lastWorn: () => Promise.resolve(null),
      apply: () => Promise.resolve(undefined),
    } as never,
    prompts as never,
    workflow,
    loadConfiguredModels(simModelsPath()),
  );

  const out = join(__dirname, 'out', 'photo-framing');
  mkdirSync(out, { recursive: true });
  const shots: Record<string, number> = {};
  const legs: Record<string, number> = {};
  const fails: Record<string, number> = {};
  const refusals: Record<string, number> = {};
  let done = 0;
  const log: string[] = [];

  for (let i = 0; i < runs; i++) {
    brief = '';
    prose = '';
    failed = '';
    const result = await service.take({
      userId: 'dry-run',
      companionId: companion.id,
      conversationId: null,
      what,
      framing,
      fit: fit as never,
      companionHour: 15,
      theyAsked: true,
      where: {},
      appearance: toAppearance(
        bodyFile
          ? {
              ...(companion.appearance as object),
              body: JSON.parse(readFileSync(bodyFile, 'utf8')) as unknown,
            }
          : companion.appearance,
      ),
      lora: toLora(companion.lora),
      gender: companion.gender,
      closeness: 80,
    });
    if (!result.photo || !prose) {
      const why = result.photo ? `no rewrite: ${failed}` : 'refused';
      tally(refusals, why);
      console.log(`run ${String(i + 1).padStart(2)}: ${why}`);
      continue;
    }
    done++;

    const own = prose.replace(/ The subject is [^.]*\.$/, '');
    const shot = SHOTS.find(([, re]) => re.test(own))?.[0] ?? 'unsaid';
    tally(shots, shot);
    const wear = own.match(LEG_WEAR)?.[1]?.toLowerCase();
    tally(
      legs,
      wear ?? (/with full-length trousers\.$/.test(prose) ? 'FLOOR' : 'none'),
    );
    const failing = Object.entries(FAILS)
      .filter(
        ([k, re]) => re.test(own) && !(k === 'shoes' && shot === 'mirror'),
      )
      .map(([k]) => k);
    for (const k of failing) tally(fails, k);

    const line = `${shot}, ${wear ?? 'floor'}${failing.length ? `, FAIL ${failing.join(' ')}` : ''}`;
    console.log(`run ${String(i + 1).padStart(2)}: ${line}`);
    if (i === 0 || !log.length) log.push(`BRIEF\n${brief}\n`);
    log.push(`RUN ${i + 1} [${line}]\n${prose}\n`);
  }

  const file = join(out, `${name.toLowerCase()}-${fit}.txt`);
  writeFileSync(file, log.join('\n'));
  const show = (title: string, counts: Record<string, number>) =>
    console.log(
      `  ${title.padEnd(9)} ${
        Object.entries(counts)
          .sort((a, b) => b[1] - a[1])
          .map(([k, n]) => `${k} ${n}`)
          .join(', ') || '-'
      }`,
    );
  console.log('');
  console.log(
    `${name}, "${what}" ${fit}${framing ? `, framing "${framing}"` : ''}: ${done}/${runs} rewrites`,
  );
  show('shot', shots);
  show('legs', legs);
  show('failures', fails);
  show('no photo', refusals);
  console.log(`wrote ${file}`);
  process.exit(0);
}

void main();
