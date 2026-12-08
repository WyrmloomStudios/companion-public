import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { eq } from 'drizzle-orm';
import { mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';

import { db } from '../db';
import { companionImages, companions, users } from '../db/schema';
import { resolvePublicAssetUrl } from '../src/companions/companions.service';
import { toAppearance, toLora } from '../src/companions/appearance';
import { ComfyClient } from '../src/images/comfy.client';
import { ImageStore } from '../src/images/image-store';
import { ImagesRepository } from '../src/images/images.repository';
import { OutfitRepository } from '../src/images/outfit.repository';
import { PhotoService } from '../src/images/photo.service';
import { PhotoPromptService } from '../src/images/photo-prompt.service';
import { LlmService } from '../src/llm/llm.service';
import { PhotoCheckService } from '../src/images/photo-check.service';
import {
  loadConfiguredModels,
  loadConfiguredWorkflow,
} from '../src/images/workflow.provider';
import { snapCaption } from './snap-caption';
import { simModelsPath, simWorkflowPaths } from './workflow-paths';

const KEEP = process.argv.includes('--keep');

const SCENE = process.argv.includes('--scene');

const CHECK = process.argv.includes('--check');

const weightAt = process.argv.indexOf('--weight');
const overrideWeight =
  weightAt > -1 ? Number(process.argv[weightAt + 1]) : null;

const LOOKS: Record<string, string> = {
  cold: 'a red, sore-looking nose and watery, tired eyes',
  hungover: 'puffy eyes and a slightly grey complexion',
  tired: 'dark circles under tired eyes',
};
const looksAt = process.argv.indexOf('--looks');
const looks = looksAt > -1 ? LOOKS[process.argv[looksAt + 1]] : undefined;
if (looksAt > -1 && !looks) {
  throw new Error(`--looks takes one of: ${Object.keys(LOOKS).join(', ')}`);
}

const bodyAt = process.argv.indexOf('--body-file');
const bodyFile = bodyAt > -1 ? process.argv[bodyAt + 1] : undefined;

const captionAt = process.argv.indexOf('--caption');
const caption = captionAt > -1 ? process.argv[captionAt + 1] : undefined;
if (captionAt > -1 && !caption) {
  throw new Error('--caption takes the text, quoted');
}

const doingAt = process.argv.indexOf('--doing');
const doing = doingAt > -1 ? process.argv[doingAt + 1] : undefined;
if (doingAt > -1 && !doing)
  throw new Error('--doing takes what she is doing, quoted');
const THERE = process.argv.includes('--there');

const given = process.argv.slice(2);
const args = given.filter(
  (a, i) =>
    a !== '--keep' &&
    a !== '--check' &&
    a !== '--scene' &&
    a !== '--weight' &&
    given[i - 1] !== '--weight' &&
    a !== '--looks' &&
    given[i - 1] !== '--looks' &&
    a !== '--body-file' &&
    given[i - 1] !== '--body-file' &&
    a !== '--caption' &&
    given[i - 1] !== '--caption' &&
    a !== '--doing' &&
    given[i - 1] !== '--doing' &&
    a !== '--there',
);
const [name = 'Blue', what = 'a selfie', fit = 'dressed', closeness = '80'] =
  args;
const framing = args.slice(4).join(' ') || undefined;

function config(): ConfigService {
  return { get: (key: string) => process.env[key] } as unknown as ConfigService;
}

async function main() {
  const workflow = loadConfiguredWorkflow(simWorkflowPaths());
  if (!workflow) return;

  const [companion] = await db
    .select()
    .from(companions)
    .where(eq(companions.name, name))
    .limit(1);
  const [someone] = await db.select().from(users).limit(1);

  if (!companion || !someone) {
    console.log('Need a seeded user and companion.');
    return;
  }

  const stored = toLora(companion.lora);
  const lora =
    stored && overrideWeight !== null
      ? { ...stored, weight: overrideWeight }
      : stored;
  console.log('');
  console.log(`companion : ${companion.name}`);
  console.log(`adapter   : ${lora ? `${lora.file} @ ${lora.weight}` : 'none'}`);
  console.log(`asking    : "${what}" [${fit}] closeness ${closeness}`);
  if (framing) console.log(`framing   : ${framing}`);
  console.log('');

  const real = new PhotoCheckService(config(), new LlmService(config()));
  let verdict: Promise<unknown> | undefined;
  const checker = {
    shadow: (bytes: Buffer, shot: Parameters<PhotoCheckService['look']>[1]) => {
      verdict = real.look(bytes, shot).then((looked) => {
        console.log(
          `check     : ${(looked.ms / 1000).toFixed(1)}s, ${
            looked.seen
              ? `${looked.problems.join(', ') || 'ok'} ${JSON.stringify(looked.seen)}`
              : 'no answer'
          }`,
        );
      });
    },
  };

  const service = new PhotoService(
    new ComfyClient(config()),
    new ImageStore(config()),
    new ImagesRepository(db),

    new OutfitRepository(db),
    new PhotoPromptService(new LlmService(config())),
    workflow,
    loadConfiguredModels(simModelsPath()),
    null,
    CHECK ? (checker as never) : null,
  );

  const started = Date.now();
  const result = await service.take({
    userId: someone.id,
    companionId: companion.id,
    conversationId: null,
    what,
    framing,
    subject: SCENE ? 'scene' : undefined,
    looks,
    fit: fit as never,
    theyAsked: true,

    where: THERE
      ? { doing: [what, ...(framing ? [framing] : [])] }
      : doing
        ? { doing: [doing] }
        : {},
    appearance: toAppearance(
      bodyFile
        ? {
            ...(companion.appearance as object),
            body: JSON.parse(readFileSync(bodyFile, 'utf8')) as unknown,
          }
        : companion.appearance,
    ),
    lora,
    gender: companion.gender,
    closeness: Number(closeness),
  });

  const took = ((Date.now() - started) / 1000).toFixed(1);
  if (verdict) await verdict;

  if (!result.photo) {
    console.log(`REFUSED after ${took}s.`);
    console.log('');
    console.log(result.told);
    console.log('');
    console.log('If that was not the gate, the reason is in the error log');
    console.log('above -- a missing adapter reads as a refusal from here.');
    return;
  }

  const url = resolvePublicAssetUrl(result.photo.path);

  console.log('PROMPT SENT TO COMFYUI');
  console.log('');
  console.log(`  ${result.photo.prompt}`);
  console.log('');
  console.log(`generated : ${took}s, ${result.photo.bytes} bytes`);
  console.log(`seed      : ${result.photo.seed}`);
  console.log(`url       : ${url}`);
  console.log('');

  const res = await fetch(url);
  console.log(
    `served    : ${res.status} ${res.headers.get('content-type') ?? ''}`,
  );

  if (caption && res.ok) {
    const out = join('sim', 'out', 'photo-live');
    mkdirSync(out, { recursive: true });
    const file = join(
      out,
      `${companion.name.toLowerCase()}-${result.photo.seed}-caption.png`,
    );
    writeFileSync(
      file,
      await snapCaption(Buffer.from(await res.arrayBuffer()), caption),
    );
    console.log(`captioned : ${file}`);
  } else if (caption) {
    console.log('captioned : skipped, the picture was not served');
  }
  console.log('');

  if (KEEP) {
    console.log('Left in place. Open the url above to look at it.');
    return;
  }

  const rows = await new ImagesRepository(db).recent(
    someone.id,
    companion.id,
    1,
  );
  if (rows[0]) {
    await db.delete(companionImages).where(eq(companionImages.id, rows[0].id));
  }
  await new ImageStore(config()).remove(result.photo.path);
  console.log('Cleaned up. Pass --keep to look at the picture.');
}

void main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
