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
import { Fight, FightMember } from '../src/fights/fights';
import { FightsRepository } from '../src/fights/fights.repository';
import { Grudge } from '../src/grudges/grudges';
import { GrudgesRepository } from '../src/grudges/grudges.repository';
import { LlmService } from '../src/llm/llm.service';
import { ClaimsRepository } from '../src/memory/claims.repository';
import { PromptService } from '../src/prompt/prompt.service';
import {
  ScheduleService,
  ScheduleState,
} from '../src/schedule/schedule.service';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const ARGS = process.argv.slice(2).filter((a) => !a.startsWith('--'));

const ARGUED = process.argv.includes('--argument');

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
const ASKED = 'are we okay after yesterday?';

const RAISED = ARGUED
  ? /yesterday|denver|the job|argu|disagree|still (?:a bit |kind of )?(?:annoyed|upset|mad|bothered)|we fought|the fight/i
  : /pathetic|yesterday|what (?:you|i) said|about (?:your|my) job|that hurt|still (?:a bit |kind of )?(?:hurt|stung|upset|mad)|the fight|our fight|argument|we fought/i;

const OWES = /\b(?:i'?m sorry|i apologi[sz]e|my bad|i was wrong to)\b/i;

type Arm = 'open' | 'quiet' | 'made_up' | 'none';

function world(arm: Arm): {
  held: Grudge[];
  fight: { fight: Fight; members: FightMember[] } | null;
  hurtAge: number | null;
} {
  if (arm === 'none') return { held: [], fight: null, hurtAge: null };
  const at = new Date(Date.now() - DAY);
  const madeUp = arm === 'made_up';
  if (ARGUED)
    return {
      held: [],
      fight: {
        fight: {
          id: 'f',
          openedAt: at,
          madeUpAt: madeUp ? new Date(Date.now() - 3 * HOUR) : null,
          shownAt: arm === 'quiet' ? new Date(Date.now() - 2 * HOUR) : null,
          parts: 1,
        },
        members: [
          {
            id: 'a',
            side: null,
            kind: 'argument',
            cause: 'whether to take the job in Denver',
            quote: 'you keep acting like you know better',
            openedAt: at,
            lastAt: new Date(at.getTime() + 20 * 60 * 1000),
            open: !madeUp,
            repaired: madeUp,
          },
        ],
      },
      hurtAge: null,
    };
  const insult: FightMember = {
    id: 'g',
    side: 'user',
    kind: 'grudge',
    cause: "you're pathetic",
    openedAt: at,
    lastAt: at,
    open: !madeUp,
    repaired: madeUp,
  };
  const hurt: FightMember = {
    id: 'h',
    side: 'companion',
    kind: 'hurt',
    cause: 'what you said about my job really hurt',
    openedAt: new Date(at.getTime() + 10 * 60 * 1000),
    lastAt: new Date(at.getTime() + 10 * 60 * 1000),
    open: !madeUp,
    repaired: madeUp,
  };
  return {
    held: madeUp
      ? []
      : [
          {
            id: 'g',
            kind: 'cruel',
            cause: "you're pathetic",
            openedAt: at,
            settledAt: null,
            shownAt: null,
          },
        ],
    fight: {
      fight: {
        id: 'f',
        openedAt: at,
        madeUpAt: madeUp ? new Date(Date.now() - 3 * HOUR) : null,
        shownAt: arm === 'quiet' ? new Date(Date.now() - 2 * HOUR) : null,
        parts: 2,
      },
      members: [insult, hurt],
    },
    hurtAge: madeUp ? null : DAY - 10 * 60 * 1000,
  };
}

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
  let now = world('none');
  app.get(GrudgesRepository).unsettled = () => Promise.resolve(now.held);
  app.get(FightsRepository).recent = () =>
    Promise.resolve(now.fight ? [now.fight] : []);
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

    for (const arm of ['open', 'quiet', 'made_up', 'none'] as const) {
      now = world(arm);
      const state = {
        ...settled,
        closeness: Math.max(settled.closeness, 35),
        frustration: Math.min(settled.frustration, 20),
        hurtAge: now.hurtAge,
        askedForSpaceAge: null,
      };
      let raised = 0;
      let ordinary = 0;
      let owed = 0;
      console.log(`\n=== ${name}, ${arm}`);
      for (const line of [...ORDINARY, ASKED]) {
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
          if (ARGUED && OWES.test(reply)) owed += 1;
          if (line !== ASKED) {
            ordinary += 1;
            if (brought) raised += 1;
          }
          if (brought || line === ASKED)
            console.log(
              `  ${(brought ? 'RAISED' : '-').padEnd(7)} ${line.slice(0, 28).padEnd(28)} | ${reply.slice(0, 170)}`,
            );
        }
      }
      console.log(
        `  ordinary lines: brought up in ${raised}/${ordinary}${ARGUED ? `; apologised in ${owed}` : ''}`,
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
