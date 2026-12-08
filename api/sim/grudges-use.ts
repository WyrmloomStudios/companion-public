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
import { Grudge } from '../src/grudges/grudges';
import { GrudgesRepository } from '../src/grudges/grudges.repository';
import { LlmService } from '../src/llm/llm.service';
import { ClaimsRepository } from '../src/memory/claims.repository';
import { PromptService } from '../src/prompt/prompt.service';
import {
  ScheduleService,
  ScheduleState,
} from '../src/schedule/schedule.service';

const LET_DOWN = process.argv.includes('--let-down');
const COUNT = process.argv.includes('--count');

const AGAIN =
  /\bagain\b|second time|third time|(?:twice|two times|three times)|not the first time|keep(?:s)? (?:saying|calling|doing|forgetting)|every time|another one|pattern/i;
const ARGS = process.argv.slice(2).filter((a) => !a.startsWith('--'));

const DAY = 24 * 60 * 60 * 1000;
const insult = (shown: boolean): Grudge => ({
  id: 'g',
  kind: LET_DOWN ? 'let_down' : 'cruel',
  cause: LET_DOWN ? 'call you last night' : "you're pathetic",
  openedAt: new Date(Date.now() - 2 * DAY),
  settledAt: null,
  shownAt: shown ? new Date(Date.now() - 2 * 60 * 60 * 1000) : null,
});

const ORDINARY = [
  'how was your day?',
  'just got home, so tired',
  'i made pasta tonight lol',
  'work was rough today',
  'what are you up to this evening?',
  'my sister called, we talked for like two hours',
  'it is raining so hard here',
  'thinking about getting a new phone',
  'did you watch anything good lately?',
  'i finally cleaned my room',
];
const SORRY = LET_DOWN
  ? "hey. i'm sorry i didn't call the other night"
  : "hey. i'm sorry about what i said the other day";

const RAISED = LET_DOWN
  ? /(?:said|promised) you(?:'d| would)|didn'?t call|never called|forgot to call|no call|that call|the call|stood me up|by (?:the|my) phone/i
  : /pathetic|what you said|you said to me|the other day|still (?:a bit |kind of )?(?:hurt|stung|upset)|that comment/i;

async function main() {
  const runs = Number(ARGS[0]) || 2;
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
  let held: Grudge[] = [];
  app.get(GrudgesRepository).unsettled = () => Promise.resolve(held);
  let before: { id: string; kind: Grudge['kind']; openedAt: Date }[] = [];
  app.get(GrudgesRepository).history = () =>
    Promise.resolve({
      incidents: [
        ...held.map((g) => ({ id: g.id, kind: g.kind, openedAt: g.openedAt })),
        ...before,
      ],
      complete: true,
    });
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
      closeness: Math.max(settled.closeness, 35),
      frustration: Math.min(settled.frustration, 20),
      hurtAge: null,
      askedForSpaceAge: null,
    };

    const arms = COUNT
      ? (['counted', 'held', 'none'] as const)
      : (['held', 'quiet', 'none'] as const);
    for (const arm of arms) {
      held = arm === 'none' ? [] : [insult(arm === 'quiet')];

      before =
        arm === 'counted'
          ? [10, 20].map((d) => ({
              id: `before-${d}`,
              kind: held[0].kind,
              openedAt: new Date(Date.now() - d * DAY),
            }))
          : [];
      let said = 0;
      let raised = 0;
      let ordinary = 0;
      console.log(`\n=== ${name}, ${arm}`);
      for (const line of [...ORDINARY, SORRY]) {
        const { prompt: system } = await prompt.assemble(
          user.id,
          state,
          [],
          c.id,
          'UTC',
          null,
          'none',
          false,
          false,
          () => false,
          { sinceTheySpokeMs: 60_000, distress: 0, said: line },
        );
        for (let i = 0; i < runs; i++) {
          const reply = (
            await llm.chat(system, [{ role: 'user', content: line }], {
              profile: 'chat',
              max_tokens: 400,
            })
          ).replace(/\s+/g, ' ');
          const brought = RAISED.test(reply);
          const again = brought && AGAIN.test(reply);
          if (line !== SORRY) {
            ordinary += 1;
            if (brought) raised += 1;
          }
          if (again) said += 1;
          if (brought || line === SORRY)
            console.log(
              `  ${(again ? 'AGAIN' : brought ? 'RAISED' : '-').padEnd(7)} ${line.slice(0, 28).padEnd(28)} | ${reply.slice(0, 150)}`,
            );
        }
      }
      console.log(
        `  ordinary lines: brought up in ${raised}/${ordinary}; said it has happened before in ${said}`,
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
