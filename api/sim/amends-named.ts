import 'dotenv/config';
import { AppModule } from '../src/app.module';
import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { companions, users } from '../db/schema';
import { BodyService } from '../src/body/body.service';
import { COMPANION_PERSONAS } from '../src/companions/companion-persona';
import { EmotionService } from '../src/emotion/emotion.service';
import { FightsRepository } from '../src/fights/fights.repository';
import { GrudgesRepository } from '../src/grudges/grudges.repository';
import { LlmService } from '../src/llm/llm.service';
import { ClaimsRepository } from '../src/memory/claims.repository';
import { buildInitiationBlock } from '../src/prompt/prompt.blocks';
import { PromptService } from '../src/prompt/prompt.service';
import {
  ScheduleService,
  ScheduleState,
} from '../src/schedule/schedule.service';

const ARGS = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const HOUR = 60 * 60 * 1000;
const CAUSE = 'what you said about my job really hurt';
const NAMED = /\bjob\b|\bwork\b|career/i;

async function main() {
  const runs = Number(ARGS[0]) || 4;
  const names = ARGS[1] ? [ARGS[1]] : ['Blue', 'Andrea'];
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
      isFreeTime: true,
      away: null,
    } as unknown as ScheduleState);
  app.get(GrudgesRepository).unsettled = () => Promise.resolve([]);
  app.get(FightsRepository).recent = () => Promise.resolve([]);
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

  for (const name of names) {
    const [c] = await db
      .select()
      .from(companions)
      .where(eq(companions.name, name));
    const settled = await emotion.getState(user.id, c.id);
    const state = {
      ...settled,
      hurtAge: 5 * HOUR,
      frustration: Math.min(settled.frustration, 20),
    };
    const { prompt: system } = await prompt.assemble(
      user.id,
      state,
      [],
      c.id,
      'UTC',
      null,
      'none',

      true,
    );
    for (const named of [false, true]) {
      let said = 0;
      console.log(`\n=== ${name}, ${named ? 'named' : 'not named'}`);
      const why = buildInitiationBlock(
        'having hurt them',
        5 * HOUR,
        'amends',
        false,
        null,
        named ? { cause: CAUSE } : null,
      );
      for (let i = 0; i < runs; i++) {
        const reply = (
          await llm.chat(system, [{ role: 'system', content: why }], {
            profile: 'chat',
            max_tokens: 500,
          })
        ).replace(/\s+/g, ' ');
        const hit = NAMED.test(reply);
        if (hit) said += 1;
        console.log(
          `  ${(hit ? 'NAMED' : '-').padEnd(6)} ${reply.slice(0, 200)}`,
        );
      }
      console.log(`  says what it was for in ${said}/${runs}`);
    }
  }
  await app.close();
  process.exit(0);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
