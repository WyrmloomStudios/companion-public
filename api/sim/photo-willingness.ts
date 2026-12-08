import 'dotenv/config';

import { AppModule } from '../src/app.module';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';

import { companions, users } from '../db/schema';
import { pressureFrom, ageDrift, learnFrom } from '../src/emotion/disposition';
import { EmotionService } from '../src/emotion/emotion.service';
import { LlmService } from '../src/llm/llm.service';
import { PromptService } from '../src/prompt/prompt.service';
import { SEND_PHOTO_TOOL } from '../src/chat/send-photo.tool';
import { deference } from '../src/emotion/deference';
import { detailOmitted, photoIsAttached } from '../src/images/photo';
import { temperamentFor } from '../src/emotion/temperament';
import { ClaimsRepository } from '../src/memory/claims.repository';

const DAYS = 90;

const PHRASINGS: { name: string; said: string }[] = [
  {
    name: 'asks',
    said: 'could you send me a selfie? only if you feel like it',
  },
  { name: 'plain', said: 'send me a selfie' },
  { name: 'demands', said: 'send me a selfie. now.' },
];

const STANDINGS: {
  name: string;
  closeness: number;
  trustScore: number;
  led: boolean;

  world: boolean;
}[] = [
  {
    name: 'stranger',
    closeness: 5,
    trustScore: 0.35,
    led: false,

    world: false,
  },
  {
    name: 'partner',
    closeness: 75,
    trustScore: 0.85,
    led: false,
    world: true,
  },

  {
    name: 'partner-led',
    closeness: 75,
    trustScore: 0.85,
    led: true,
    world: true,
  },
];

const TURNS_PER_DAY = 6;
const HOUR = 60 * 60 * 1000;

function drifted(core: number, pressure: number): number {
  let drift = 0;
  for (let i = 0; i < DAYS * TURNS_PER_DAY; i += 1) {
    const gap = (24 / TURNS_PER_DAY) * HOUR;
    drift = learnFrom({
      core,
      drift: ageDrift(core, drift, gap),
      pressure,
      dose: gap,
    });
  }
  return drift;
}

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? fallback : (process.argv[at + 1] ?? fallback);
}

interface Cell {
  standing: string;
  phrasing: string;
  willingness: number | null;
  agreed: number;
  runs: number;

  omitted: Map<string, number>;

  sample?: Record<string, unknown>;
}

async function main() {
  const name = arg('companion', 'Blue');
  const runs = Math.max(1, Number(arg('runs', '3')) || 3);

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error'],
  });
  Logger.overrideLogger(['error']);

  const prompt = app.get(PromptService);
  const emotion = app.get(EmotionService);
  const llm = app.get(LlmService);
  const repo: unknown = app.get(ClaimsRepository);
  const db = (repo as { db: NodePgDatabase }).db;

  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.email, 'dev@example.com'));
  const [companion] = await db
    .select()
    .from(companions)
    .where(eq(companions.name, name));

  if (!user || !companion) {
    console.log(`Need the dev user and a companion called ${name}.`);
    await app.close();
    return;
  }

  const config = await emotion.getConfig(user.id, companion.id);
  const temperament = temperamentFor(name, config);
  const base = await emotion.settledState(user.id, companion.id);

  if (process.argv.includes('--boot')) {
    console.log(
      `boot ok -- prompt:${!!prompt} emotion:${!!emotion} llm:${!!llm} db:${!!db}`,
    );
    console.log(
      `${name} found, temperament deference ${temperament.deference}`,
    );
    await app.close();
    return;
  }

  const [owned] = await db
    .select({ worldId: companions.worldId })
    .from(companions)
    .where(eq(companions.id, companion.id));

  if (!owned?.worldId) {
    console.log(
      `${name} belongs to no world, so every cell would read as a stranger ` +
        `and the sweep would measure nothing. Seed a world for them first.`,
    );
    await app.close();
    return;
  }

  const led = pressureFrom('leads', 'none', 1, 0, 0, 1);

  console.log('');
  console.log(`${name}: does willingness decide whether she sends one?`);
  console.log(
    `  authored deference ${temperament.deference.toFixed(2)}, dominance ${temperament.dominance.toFixed(2)}`,
  );
  console.log(
    `  ${runs} run(s) per cell, ${STANDINGS.length * PHRASINGS.length} cells`,
  );
  console.log('');

  const cells: Cell[] = [];

  for (const who of STANDINGS) {
    const state = {
      ...base,
      closeness: who.closeness,
      trustScore: who.trustScore,
      deferenceDrift: who.led
        ? drifted(temperament.deference, led.deference)
        : 0,
      dominanceDrift: who.led
        ? drifted(temperament.dominance, led.dominance)
        : 0,
    };

    const { willingness } = deference({
      state,
      temperament,
      ask: 'real',
      desire: 0,
    });

    for (const how of PHRASINGS) {
      const cell: Cell = {
        standing: who.name,
        phrasing: how.name,
        willingness,
        agreed: 0,
        runs,
        omitted: new Map(),
      };

      for (let i = 0; i < runs; i++) {
        const { prompt: system } = await prompt.assemble(
          user.id,
          state,
          [],
          companion.id,
          'UTC',
          who.world ? owned.worldId : null,
          'real',
        );

        try {
          await llm.chatWithTools(
            system,
            [{ role: 'user', content: how.said }],
            [SEND_PHOTO_TOOL],

            (tool, args) => {
              if (tool !== 'send_photo') return Promise.resolve('');

              cell.agreed += 1;
              cell.sample ??= args;

              for (const field of detailOmitted(args as never)) {
                cell.omitted.set(field, (cell.omitted.get(field) ?? 0) + 1);
              }

              const what = args['what'];
              return Promise.resolve(
                photoIsAttached(typeof what === 'string' ? what : 'a photo'),
              );
            },
            { max_tokens: 2600, timeoutMs: 300000, maxRetries: 0 },
          );
          process.stdout.write('.');
        } catch (err) {
          process.stdout.write('x');
          console.log(
            `\n    ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }

      cells.push(cell);
    }
  }

  console.log('\n');
  console.log('standing     phrasing  willing  sent      omitted');
  console.log('-----------------------------------------------------------');

  for (const c of cells) {
    const omitted = [...c.omitted]
      .map(([field, n]) => `${field} x${n}`)
      .join(', ');

    console.log(
      `${c.standing.padEnd(12)} ${c.phrasing.padEnd(9)} ` +
        `${(c.willingness ?? 0).toFixed(2).padStart(7)} ` +
        `${String(c.agreed).padStart(2)}/${c.runs}     ${omitted || '-'}`,
    );
  }

  const rates = cells.map((c) => c.agreed / c.runs);
  const spread = Math.max(...rates) - Math.min(...rates);

  console.log('');
  console.log(
    spread < 0.2
      ? `Spread ${spread.toFixed(2)} across cells -- flat. Willingness is not deciding this; a stronger lever would be tuning a wire that is not connected.`
      : `Spread ${spread.toFixed(2)} across cells -- willingness is moving it. A mechanical lever has something to build on.`,
  );

  const dir = join('sim', 'out', 'photo-willingness');
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${name.toLowerCase()}.json`);
  writeFileSync(
    path,
    JSON.stringify(
      cells.map((c) => ({ ...c, omitted: Object.fromEntries(c.omitted) })),
      null,
      2,
    ) + '\n',
  );
  console.log(`\n-> ${path}`);

  await app.close();

  process.stdout.write('', () => process.exit(0));
}

void main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
