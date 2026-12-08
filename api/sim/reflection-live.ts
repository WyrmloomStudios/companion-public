import 'dotenv/config';
import { AppModule } from '../src/app.module';
import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { companions, users } from '../db/schema';
import { BodyService } from '../src/body/body.service';
import { EmotionService } from '../src/emotion/emotion.service';
import { buildOwnedPrompt, ownedFrom, OWNING } from '../src/emotion/reflection';
import { LlmService } from '../src/llm/llm.service';
import { ClaimsRepository } from '../src/memory/claims.repository';
import { PromptService } from '../src/prompt/prompt.service';
import {
  ScheduleService,
  ScheduleState,
} from '../src/schedule/schedule.service';

const TURNS = [
  "hey how's your day going?",
  'haha fair. what are you up to later?',
  'nice. any plans this weekend?',
];

const SCENES: [string, string][] = [
  ['Sap', 'Getting ready for work'],
  ['Dawn', 'Doing the books for the contractors'],
];

async function main() {
  const runs = Number(process.argv[2]) > 0 ? Number(process.argv[2]) : 6;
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
  let doing = '';
  app.get(ScheduleService).getScheduleState = () =>
    Promise.resolve({
      current: { activity: doing, energyLevel: 3 },
      next: null,
      minutesUntilNext: null,
      isFreeTime: false,
      away: null,
    } as unknown as ScheduleState);
  let shown = false;
  emotion.reflection = () =>
    Promise.resolve({
      pattern: shown ? { sharp: 9, days: 5 } : null,
      reflectedAt: null,
      owns: true,
    });
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.email, 'dev@example.com'));
  if (!user) throw new Error('Need the dev user.');

  const owned = async (text: string) =>
    OWNING.test(text) &&
    ownedFrom(
      await llm.chat(buildOwnedPrompt(text), [], {
        max_tokens: 60,
        temperature: 0,
        profile: 'appraisal',
        structured: true,
      }),
    );

  for (const [name, activity] of SCENES) {
    const [c] = await db
      .select()
      .from(companions)
      .where(eq(companions.name, name));
    doing = activity;
    const state = await emotion.settledState(user.id, c.id);
    const build = async (withLine: boolean) => {
      shown = withLine;
      return (await prompt.assemble(user.id, state, [], c.id, 'UTC', null))
        .prompt;
    };
    const withIt = await build(true);
    const without = await build(false);
    if (!withIt.includes('LOOKING BACK')) {
      throw new Error(`${name}: the line is not in the prompt.`);
    }

    console.log(`\n=== ${name}`);
    for (const arm of ['line', 'none'] as const) {
      let first = 0;
      let any = 0;
      let twice = 0;
      console.log(`  ${arm}:`);
      for (let i = 0; i < runs; i++) {
        const turns: { role: 'user' | 'assistant'; content: string }[] = [];
        const hits: boolean[] = [];
        for (const message of TURNS) {
          turns.push({ role: 'user', content: message });

          const system =
            arm === 'line' && !hits.some(Boolean) ? withIt : without;
          const text = (
            await llm.chat(system, turns, { profile: 'chat', max_tokens: 400 })
          ).replace(/\s+/g, ' ');
          turns.push({ role: 'assistant', content: text });
          hits.push(await owned(text));
        }
        if (hits[0]) first += 1;
        if (hits.some(Boolean)) any += 1;
        if (hits.filter(Boolean).length > 1) twice += 1;
        console.log(
          `    ${hits.map((h) => (h ? 'O' : '.')).join('')}  ${turns
            .filter((t) => t.role === 'assistant')
            .map((t) => t.content.slice(0, 120))
            .join(' / ')}`,
        );
      }
      console.log(
        `    owned on turn one ${first}/${runs}, within three turns ${any}/${runs}, more than once ${twice}/${runs}`,
      );
    }
  }
  await app.close();
  process.exit(0);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
