import 'dotenv/config';
import { AppModule } from '../src/app.module';
import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { companions, users } from '../db/schema';
import { EmotionService } from '../src/emotion/emotion.service';
import { PromptService } from '../src/prompt/prompt.service';
import { ClaimsRepository } from '../src/memory/claims.repository';

const asTokens = (text: string) => Math.round(text.length / 4);

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? fallback : (process.argv[at + 1] ?? fallback);
}

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error'],
  });
  Logger.overrideLogger(['error']);

  const prompt = app.get(PromptService);
  const emotion = app.get(EmotionService);
  const repo: unknown = app.get(ClaimsRepository);
  const db = (repo as { db: NodePgDatabase }).db;

  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.email, 'dev@example.com'));

  const wanted = arg('companion', '');
  const roster = await db.select().from(companions);
  const chosen = wanted
    ? roster.filter((c) => c.name === wanted)
    : roster.filter((c) => c.name);

  if (!user || !chosen.length) {
    console.log('Need the dev user and at least one companion.');
    await app.close();
    return;
  }

  console.log('');
  console.log('system prompt, as assembled and re-sent every turn');
  console.log('');
  console.log('companion      chars    ~tokens   cacheable  share');
  console.log('-'.repeat(54));

  const sizes: number[] = [];
  const cacheable: number[] = [];

  for (const companion of chosen) {
    const state = await emotion.settledState(user.id, companion.id);
    const { prompt: system } = await prompt.assemble(
      user.id,
      state,
      [],
      companion.id,
      'UTC',
      null,
      'none',
    );

    const moved = await prompt.assemble(
      user.id,
      { ...state, warmth: 12, energy: 88, guard: 71, frustration: 64 },
      [],
      companion.id,
      'UTC',
      null,
      'none',
    );

    let shared = 0;
    while (
      shared < system.length &&
      shared < moved.prompt.length &&
      system[shared] === moved.prompt[shared]
    ) {
      shared += 1;
    }

    sizes.push(asTokens(system));
    cacheable.push(asTokens(system.slice(0, shared)));

    console.log(
      `${(companion.name ?? '?').padEnd(13)} ${String(system.length).padStart(6)} ${String(asTokens(system)).padStart(10)} ` +
        `${String(asTokens(system.slice(0, shared))).padStart(10)} ${String(Math.round((shared / system.length) * 100)).padStart(6)}%`,
    );
  }

  const worst = Math.max(...sizes);
  const typical = Math.round(sizes.reduce((a, b) => a + b, 0) / sizes.length);
  const cached = Math.round(
    cacheable.reduce((a, b) => a + b, 0) / cacheable.length,
  );
  const fresh = typical - cached;

  console.log('');
  console.log(`typical ${typical} tokens, worst ${worst}`);
  console.log(`of which ${cached} cacheable and ${fresh} fresh on every turn`);
  console.log('');
  console.log('turns per week, system prompt alone:');
  for (const budget of [97, 292]) {
    const millions = budget * 1_000_000;
    console.log(
      `  ${String(budget).padStart(3)}M  ->  ${Math.floor(millions / typical).toLocaleString()} uncached, ` +
        `${Math.floor(millions / Math.max(1, fresh)).toLocaleString()} if the prefix caches`,
    );
  }
  console.log('');
  console.log(
    `20M trial bundle  ->  ${Math.floor(20_000_000 / typical).toLocaleString()} uncached, ` +
      `${Math.floor(20_000_000 / Math.max(1, fresh)).toLocaleString()} if the prefix caches`,
  );

  await app.close();

  process.stdout.write('', () => process.exit(0));
}

void main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
