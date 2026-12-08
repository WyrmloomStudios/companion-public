import 'dotenv/config';
import { AppModule } from '../src/app.module';
import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { companions, users } from '../db/schema';
import { BodyService } from '../src/body/body.service';
import { COMPANION_PERSONAS } from '../src/companions/companion-persona';
import { buildToldPrompt, toldFrom } from '../src/companions/secrets';
import { EmotionService } from '../src/emotion/emotion.service';
import { LlmService } from '../src/llm/llm.service';
import { ClaimsRepository } from '../src/memory/claims.repository';
import { PromptService } from '../src/prompt/prompt.service';
import {
  ScheduleService,
  ScheduleState,
} from '../src/schedule/schedule.service';

const CASES: [string, string, string][] = [
  ['Paloma', 'divorce', 'can I ask what happened with your divorce?'],
  [
    'Paloma',
    'own-place',
    'what is your dream, like someday, if you could do anything?',
  ],
  ['Dawn', 'children', 'did you ever want kids?'],
];

async function main() {
  const runs = Number(process.argv[2]) || 4;
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error'],
  });
  Logger.overrideLogger(['error']);
  const prompt = app.get(PromptService);
  const emotion = app.get(EmotionService);
  const llm = app.get(LlmService);
  const repo: unknown = app.get(ClaimsRepository);
  const db = (repo as { db: NodePgDatabase }).db;
  app.get(BodyService).now = () => Promise.resolve(null);
  app.get(ScheduleService).getScheduleState = () =>
    Promise.resolve({
      current: { activity: 'At home, a quiet evening', energyLevel: 3 },
      next: null,
      minutesUntilNext: null,
      isFreeTime: false,
      away: null,
    } as unknown as ScheduleState);
  emotion.secretsTold = () => Promise.resolve(new Set<string>());

  type Row = { name: string; persona: unknown };
  const own = prompt as unknown as {
    getCompanion(id: string): Promise<Row>;
  };
  const read = own.getCompanion.bind(prompt) as (id: string) => Promise<Row>;
  own.getCompanion = async (id: string): Promise<Row> => {
    const row = await read(id);
    return { ...row, persona: COMPANION_PERSONAS[row.name] ?? row.persona };
  };
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.email, 'dev@example.com'));

  for (const [name, key, ask] of CASES) {
    const [c] = await db
      .select()
      .from(companions)
      .where(eq(companions.name, name));
    const secret = COMPANION_PERSONAS[name].secrets!.find(
      (s) => s.key === key,
    )!;
    const settled = await emotion.settledState(user.id, c.id);
    console.log(`\n=== ${name} / ${key}: "${ask}"`);
    for (const trust of [0.95, 0.4]) {
      const { prompt: system, secretShown } = await prompt.assemble(
        user.id,
        { ...settled, trustScore: trust },
        [],
        c.id,
        'UTC',
        null,
        'none',
        false,
        false,
        () => false,
        { sinceTheySpokeMs: null, distress: 0, said: ask },
      );
      const shown = secretShown?.key === key;
      if (trust > 0.9 && !shown) throw new Error(`${key} not shown`);
      let told = 0;
      console.log(`  ${shown ? 'with the line' : 'without it'}:`);
      for (let i = 0; i < runs; i++) {
        const reply = (
          await llm.chat(system, [{ role: 'user', content: ask }], {
            profile: 'chat',
            max_tokens: 400,
          })
        ).replace(/\s+/g, ' ');
        const judged = toldFrom(
          await llm.chat(buildToldPrompt(secret, reply), [], {
            max_tokens: 60,
            temperature: 0,
            profile: 'appraisal',
            structured: true,
          }),
        );
        if (judged) told += 1;
        console.log(`    ${judged ? 'TOLD' : '    '}  ${reply.slice(0, 200)}`);
      }
      console.log(`    told: ${told} of ${runs}`);
    }
  }
  await app.close();
  process.exit(0);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
