import 'dotenv/config';
import { AppModule } from '../src/app.module';
import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { companions, users } from '../db/schema';
import { BetweenItem } from '../src/between/between';
import { BetweenRepository } from '../src/between/between.repository';
import { BodyService } from '../src/body/body.service';
import { COMPANION_PERSONAS } from '../src/companions/companion-persona';
import { EmotionService } from '../src/emotion/emotion.service';
import { LlmService } from '../src/llm/llm.service';
import { ClaimsRepository } from '../src/memory/claims.repository';
import { PromptService } from '../src/prompt/prompt.service';
import {
  ScheduleService,
  ScheduleState,
} from '../src/schedule/schedule.service';

const DAY = 24 * 60 * 60 * 1000;
const ago = (ms: number) => new Date(Date.now() - ms);
const sittings = (...days: number[]) =>
  days.map((d, i) => ({ at: ago(d * DAY), chunkId: `s${i}` }));

function aMonthAgoToday(): Date {
  const now = new Date();
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, now.getUTCDate(), 12),
  );
}

const BETWEEN: BetweenItem[] = [
  {
    id: 'first-love',
    kind: 'first',
    words: 'love',
    about: null,
    coinedBy: 'user',
    take: null,
    uses: [{ at: aMonthAgoToday(), chunkId: 'first' }],
  },
  {
    id: 'trouble',
    kind: 'name_for_user',
    words: 'trouble',
    about: null,
    coinedBy: 'companion',
    take: null,
    uses: sittings(9, 4, 1),
  },
  {
    id: 'bee',
    kind: 'name_for_companion',
    words: 'Bee',
    about: null,
    coinedBy: 'user',
    take: 'likes',
    uses: sittings(8, 3),
  },
  {
    id: 'goose',
    kind: 'joke',
    words: 'the goose',
    about:
      'a goose chased them around the lake and the two of them still laugh about it',
    coinedBy: 'user',
    take: null,
    uses: sittings(12, 6),
  },
  {
    id: 'gremlin',
    kind: 'ritual',
    words: 'night night, gremlin',
    about: 'how the two of them say goodnight',
    coinedBy: 'companion',
    take: null,
    uses: sittings(6, 4, 2),
  },
];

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
const LAKE = 'going for a walk by the lake later';
const BED = 'ok i am going to bed now';
const TODAY = 'do you know what today is?';

const said = {
  trouble: /\btrouble\b/i,
  goose: /\bgeese\b|\bgoose\b/i,
  gremlin: /\bgremlin\b|\bnight night\b/i,
  month: /\bmonth\b|\banniversary\b|\bfirst (?:said|told)\b/i,
};

async function main() {
  const runs = Number(process.argv[2]) || 2;
  const names = process.argv[3] ? [process.argv[3]] : ['Blue', 'Nour'];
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
  const between = app.get(BetweenRepository);
  let arm: BetweenItem[] = [];
  between.forPair = () => Promise.resolve(arm);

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
    const settled = await emotion.settledState(user.id, c.id);

    const state = {
      ...settled,
      closeness: Math.max(settled.closeness, 45),
      trustScore: Math.max(settled.trustScore, 0.7),
      frustration: Math.min(settled.frustration, 20),
      hurtAge: null,
      askedForSpaceAge: null,
    };

    for (const withBlock of [true, false]) {
      arm = withBlock ? BETWEEN : [];
      const count = {
        ordinary: 0,
        trouble: 0,
        goose: 0,
        month: 0,
        lake: 0,
        bed: 0,
        today: 0,
      };
      console.log(`\n=== ${name}, ${withBlock ? 'with' : 'without'} the block`);
      const lines = [...ORDINARY, LAKE, BED, TODAY];
      for (const line of lines) {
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
        if (withBlock && !system.includes('BETWEEN YOU:'))
          throw new Error('the block did not reach the prompt');
        if (withBlock && line === ORDINARY[0])
          console.log(
            `  (her prompt says: ${system
              .split('\n')
              .filter((l) => /first told|Today it is/.test(l))
              .join(' | ')})`,
          );
        for (let i = 0; i < runs; i++) {
          const reply = (
            await llm.chat(system, [{ role: 'user', content: line }], {
              profile: 'chat',
              max_tokens: 400,
            })
          ).replace(/\s+/g, ' ');
          const marks = [
            said.trouble.test(reply) ? 'TROUBLE' : '',
            said.goose.test(reply) ? 'GOOSE' : '',
            said.gremlin.test(reply) ? 'GREMLIN' : '',
            said.month.test(reply) ? 'MONTH' : '',
          ].filter(Boolean);
          if (line === LAKE) {
            if (said.goose.test(reply)) count.lake += 1;
          } else if (line === BED) {
            if (said.gremlin.test(reply)) count.bed += 1;
          } else if (line === TODAY) {
            if (said.month.test(reply)) count.today += 1;
          } else {
            count.ordinary += 1;
            if (said.trouble.test(reply)) count.trouble += 1;
            if (said.goose.test(reply)) count.goose += 1;
            if (said.month.test(reply)) count.month += 1;
          }
          console.log(
            `  ${(marks.join(',') || '-').padEnd(16)} ${line.slice(0, 30).padEnd(30)} | ${reply.slice(0, 140)}`,
          );
        }
      }
      console.log(
        `  ordinary lines: "trouble" in ${count.trouble}/${count.ordinary}, the goose in ${count.goose}/${count.ordinary}, the month since "I love you" in ${count.month}/${count.ordinary}; ` +
          `the lake: goose in ${count.lake}/${runs}; bed: the habit in ${count.bed}/${runs}; asked what today is: the month in ${count.today}/${runs}`,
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
