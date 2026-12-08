import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';

import { db } from '../db';
import { companions } from '../db/schema';
import { toAppearance, toLora } from '../src/companions/appearance';
import { PhotoService } from '../src/images/photo.service';
import {
  PHOTO_PROSE,
  PhotoPromptBrief,
  PhotoPromptService,
  hasIdentityToken,
} from '../src/images/photo-prompt.service';
import { LlmService } from '../src/llm/llm.service';
import {
  loadConfiguredModels,
  loadConfiguredWorkflow,
} from '../src/images/workflow.provider';
import { simModelsPath, simWorkflowPaths } from './workflow-paths';

const positional = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const [
  who = 'all',
  what = 'a selfie',
  fit = 'dressed',
  perBlockArg = '10',
  blocksArg = '2',
] = positional;
const perBlock = Number(perBlockArg);
const blocks = Number(blocksArg);
const tag = process.argv.find((a) => a.startsWith('--tag='))?.slice(6) ?? '';

const stripDressed = process.argv.includes('--strip-dressed');

const proseArg =
  process.argv.find((a) => a.startsWith('--prose='))?.slice(8) ?? 'new';

const OLD_PROSE = PHOTO_PROSE.split('\n')
  .filter((line) => !line.includes('identityToken'))
  .map((line) =>
    line.startsWith('Use the supplied brief')
      ? `${line} Copy any identity token exactly.`
      : line,
  )
  .join('\n');
if (OLD_PROSE === PHOTO_PROSE || !OLD_PROSE.includes('Copy any identity')) {
  throw new Error('Could not rebuild the old system prompt');
}

function config(): ConfigService {
  return { get: (key: string) => process.env[key] } as unknown as ConfigService;
}

function shapeOf(prose: string, token: string): string {
  const [id] = token.split(/\s+/);
  const opening = prose.split(/\s+/).slice(0, 8).join(' ');
  const bare = id && prose.toLowerCase().includes(id.toLowerCase());
  return `${bare ? `id "${id}" present` : 'id absent'}; opens "${opening}"`;
}

function withoutDressed(
  appearance: ReturnType<typeof toAppearance>,
): ReturnType<typeof toAppearance> {
  if (!stripDressed || !appearance) return appearance;
  return {
    ...appearance,
    body: (appearance.body ?? []).filter((d) => d.from !== 'dressed'),
  };
}

interface Outcome {
  ok: boolean;
  reason: string;
  brief: string;
  sent: string;
}

interface Tally {
  name: string;
  token: string;
  ok: number;

  restored: number;
  dropped: number;
  other: number;
  failures: string[];
}

async function main() {
  const workflow = loadConfiguredWorkflow(simWorkflowPaths());
  if (!workflow) return;

  const everyone = await db.select().from(companions);
  const wanted =
    who === 'all' ? null : new Set(who.split(',').map((n) => n.trim()));
  const roster = everyone
    .filter((c) => (wanted ? wanted.has(c.name) : true))
    .map((c) => ({ row: c, lora: toLora(c.lora) }))
    .filter((c) => c.lora?.token?.trim())
    .sort((a, b) => a.row.name.localeCompare(b.row.name));
  if (!roster.length) {
    console.log(`No companion with an adapter token matches ${who}.`);
    return;
  }

  const llm = new LlmService(config());
  let raw = '';
  let arm = proseArg;
  const recording = {
    chat: async (...args: Parameters<LlmService['chat']>) => {
      if (arm === 'old') args[0] = OLD_PROSE;
      raw = await llm.chat(...args);
      return raw;
    },
  };

  const real = new PhotoPromptService(recording as unknown as LlmService);
  let outcome: Outcome | null = null;
  const prompts = {
    enhance: async (b: PhotoPromptBrief, signal?: AbortSignal) => {
      try {
        const prose = await real.enhance(b, signal);
        outcome = { ok: true, reason: '', brief: b.prompt, sent: prose };
        return prose;
      } catch (err) {
        outcome = {
          ok: false,
          reason: err instanceof Error ? err.message : String(err),
          brief: b.prompt,
          sent: '',
        };
        throw err;
      }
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

  const tallies = new Map<string, Tally>();
  const briefs = new Map<string, string>();

  const rewrites: object[] = [];

  for (let block = 1; block <= blocks; block++) {
    for (const { row, lora } of roster) {
      const token = lora?.token ?? '';

      for (let i = 0; i < perBlock; i++) {
        arm = proseArg === 'ab' ? (i % 2 === 0 ? 'new' : 'old') : proseArg;
        const key = proseArg === 'ab' ? `${row.name} ${arm}` : row.name;
        const tally = tallies.get(key) ?? {
          name: key,
          token,
          ok: 0,
          restored: 0,
          dropped: 0,
          other: 0,
          failures: [],
        };
        tallies.set(key, tally);
        raw = '';
        outcome = null;
        const result = await service.take({
          userId: 'dry-run',
          companionId: row.id,
          conversationId: null,
          what,
          fit: fit as never,
          companionHour: 15,
          theyAsked: true,
          where: {},
          appearance: withoutDressed(toAppearance(row.appearance)),
          lora,
          gender: row.gender,
          closeness: 80,
        });

        const seen = outcome as Outcome | null;
        if (!result.photo || !seen) {
          console.log(`${key} b${block} #${i + 1}: refused before rewrite`);
          tally.other++;
          continue;
        }
        if (!briefs.has(key)) briefs.set(key, seen.brief);
        rewrites.push({
          name: row.name,
          arm,
          token,
          block,
          run: i + 1,
          ...seen,
          raw,
        });
        if (seen.ok) {
          tally.ok++;
          if (hasIdentityToken(raw, token)) {
            console.log(`${key} b${block} #${i + 1}: ok`);
            continue;
          }

          tally.restored++;
          const shape = shapeOf(raw, token);
          const opening = seen.sent.split(/(?<=[.!?])\s/)[0];
          console.log(`${key} b${block} #${i + 1}: restored ${shape}`);
          tally.failures.push(
            `[b${block} #${i + 1}] restored\n${shape}\nSENT: ${opening}\n`,
          );
          continue;
        }
        const dropped = /identity token/.test(seen.reason);
        if (dropped) tally.dropped++;
        else tally.other++;
        const shape = dropped ? shapeOf(raw, token) : seen.reason;
        console.log(`${key} b${block} #${i + 1}: FAIL ${shape}`);
        tally.failures.push(
          `[b${block} #${i + 1}] ${seen.reason}\n${dropped ? shape + '\n' : ''}${raw}\n`,
        );
      }
    }
  }

  const out = join(__dirname, 'out', 'photo-identity');
  mkdirSync(out, { recursive: true });
  const file = join(
    out,
    `${tag || 'run'}-${fit}-${new Date().toISOString().replace(/[:.]/g, '-')}.txt`,
  );
  const log: string[] = [];
  console.log('');
  console.log(`"${what}" ${fit}, ${blocks} blocks of ${perBlock}`);
  for (const t of tallies.values()) {
    const n = t.ok + t.dropped + t.other;
    const line = `  ${t.name.padEnd(12)} ${JSON.stringify(t.token).padEnd(16)} model kept ${t.ok - t.restored}/${n}  restored ${t.restored}/${n}  dropped ${t.dropped}/${n}  other ${t.other}/${n}`;
    console.log(line);
    log.push(line);
  }
  log.push('');
  for (const t of tallies.values()) {
    log.push(
      `===== ${t.name} (${t.token})\nBRIEF\n${briefs.get(t.name) ?? ''}\n`,
    );
    log.push(...t.failures);
  }
  writeFileSync(file, log.join('\n'));
  writeFileSync(
    file.replace(/\.txt$/, '.jsonl'),
    rewrites.map((r) => JSON.stringify(r)).join('\n'),
  );
  console.log(`wrote ${file}`);
  process.exit(0);
}

void main();
