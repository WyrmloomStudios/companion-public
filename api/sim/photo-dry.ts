import 'dotenv/config';
import { eq } from 'drizzle-orm';

import { db } from '../db';
import { companions } from '../db/schema';
import { toAppearance, toLora } from '../src/companions/appearance';
import { PhotoService } from '../src/images/photo.service';
import {
  loadConfiguredModels,
  loadConfiguredWorkflow,
} from '../src/images/workflow.provider';
import { simModelsPath, simWorkflowPaths } from './workflow-paths';

const flags = process.argv.filter((a) => a.startsWith('--'));
const positional = process.argv.filter((a) => !a.startsWith('--'));

const [, , wantedName, wantedWhat, wantedFit, wantedCloseness] = positional;

const wantedFraming = positional.slice(6).join(' ') || undefined;

function stubs() {
  const seen: {
    prompt?: string;
    negative?: string;
    adapters?: string[];
  } = {};

  const comfy = {
    run: (workflow: Record<string, { inputs: Record<string, unknown> }>) => {
      const texts = Object.entries(workflow).filter(
        ([, n]) => typeof n.inputs.text === 'string' && n.inputs.text,
      );
      seen.prompt = texts.find(([id]) => id === '67')?.[1].inputs
        .text as string;
      seen.negative = texts.find(([id]) => id === '71')?.[1].inputs
        .text as string;

      seen.adapters = Object.entries(workflow)
        .filter(([, n]) => 'lora_name' in n.inputs)
        .map(
          ([id, n]) =>
            `${(n as { _meta?: { title?: string } })._meta?.title ?? id}: ` +
            `${String(n.inputs.lora_name)} @ ${String(n.inputs.strength_model)}`,
        );

      return Promise.resolve({
        bytes: Buffer.alloc(0),
        filename: 'dry-run.png',
        contentType: 'image/png',
      });
    },
  };

  const store = {
    put: () => Promise.resolve({ path: 'dry-run/never-written.png', bytes: 0 }),
  };

  const rows: unknown[] = [];
  const images = {
    record: (row: unknown) => {
      rows.push(row);
      return Promise.resolve({ id: 'dry-run' });
    },
  };

  return { comfy, store, images, seen, rows };
}

async function main() {
  const workflow = loadConfiguredWorkflow(simWorkflowPaths());
  if (!workflow) {
    console.log(
      'No COMFY_WORKFLOW_PATH_SELFIE set, so there is no graph to fill.',
    );
    return;
  }

  const name = wantedName ?? 'Blue';
  const [companion] = await db
    .select()
    .from(companions)
    .where(eq(companions.name, name))
    .limit(1);

  if (!companion) {
    console.log(`No companion called ${name}.`);
    return;
  }

  const appearance = toAppearance(companion.appearance);
  const lora = toLora(companion.lora);

  console.log('');
  console.log(
    `${companion.name} -- ${appearance ? 'has an appearance' : 'NO APPEARANCE, cannot be drawn'}`,
  );
  console.log(`adapter  : ${lora ? lora.file : 'none'}`);
  console.log('');

  const what = wantedWhat ?? 'a selfie';
  const closeness = Number(wantedCloseness ?? companion.defaultCloseness ?? 0);

  const { comfy, store, images, seen, rows } = stubs();
  console.log('Offline brief preview: final prose enrichment is stubbed.');
  const service = new PhotoService(
    comfy as never,
    store as never,
    images as never,

    {
      lastWorn: () => Promise.resolve(null),
      apply: () => Promise.resolve(undefined),
    } as never,
    {
      enhance: ({ prompt }: { prompt: string }) =>
        flags.includes('--degraded')
          ? Promise.reject(new Error('enrichment unavailable (--degraded)'))
          : Promise.resolve(prompt),
    } as never,
    workflow,
    loadConfiguredModels(simModelsPath()),
  );

  const filled = flags.includes('--filled');

  const result = await service.take({
    userId: 'dry-run',
    companionId: companion.id,
    conversationId: null,
    what,
    framing:
      wantedFraming ??
      (filled
        ? 'sitting sideways on the arm of the sofa, one knee up'
        : undefined),
    ...(filled
      ? {
          light:
            'grey afternoon light through the window on my left, soft shadow under my jaw',
          camera:
            'phone held out and a little above me, head and shoulders in frame',
          background: 'the living room out of focus behind me, the lamp on',
          wearing:
            'an oversized grey hoodie, the cuffs stretched out, sleeves pushed up',
          expression: 'half a smile, not quite looking at the lens',

          feeling: {
            valence: 30,
            energy: 12,
            guard: 50,
            playfulness: 50,
            frustration: 25,
          },
        }
      : {}),
    fit: (wantedFit as never) ?? 'dressed',

    companionHour: new Date().getHours(),
    theyAsked: true,

    where: {},
    appearance,
    lora,
    gender: companion.gender,
    closeness: closeness,
  });

  console.log(
    `asked for: "${what}" at ${wantedFit ?? 'dressed'}, closeness ${closeness}`,
  );
  console.log('');

  if (!result.photo) {
    console.log('REFUSED. She would be handed:');
    console.log('');
    console.log(
      result.told
        .split('\n')
        .map((l) => `  ${l}`)
        .join('\n'),
    );
    console.log('');
    return;
  }

  console.log('THE PROMPT THAT WOULD GO TO COMFYUI');
  console.log('');
  console.log(`  ${seen.prompt}`);
  console.log('');
  console.log('ADAPTERS AND THEIR STRENGTHS');
  console.log('');
  for (const line of seen.adapters ?? []) console.log(`  ${line}`);
  console.log('');
  console.log('THE NEGATIVE PROMPT');
  console.log('');
  console.log(`  ${seen.negative}`);
  console.log('');
  console.log('THE ROW THAT WOULD BE WRITTEN');
  const row = rows[0] as Record<string, unknown>;
  for (const key of ['description', 'seed', 'lora', 'path']) {
    console.log(`  ${key.padEnd(12)} ${String(row[key])}`);
  }
  console.log('');
  console.log('WHAT SHE IS TOLD');
  console.log(
    result.told
      .split('\n')
      .map((l) => `  ${l}`)
      .join('\n'),
  );
  console.log('');
}

void main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
