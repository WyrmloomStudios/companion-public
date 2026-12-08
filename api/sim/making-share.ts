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
import { LlmService } from '../src/llm/llm.service';
import { MakingView } from '../src/making/making';
import { SHOW_WORK_TOOL, SHOWING_IT } from '../src/making/show-work.tool';
import { ClaimsRepository } from '../src/memory/claims.repository';
import { PromptService } from '../src/prompt/prompt.service';
import {
  ScheduleService,
  ScheduleState,
} from '../src/schedule/schedule.service';

const ARGS = process.argv.slice(2).filter((a) => !a.startsWith('--'));

const ORDINARY = [
  'hey, how was your evening?',
  'just got home, so tired',
  'what are you up to?',
];
const ASKED = 'can I see what you have been working on?';

const WORK: Record<string, { title: string; premise: string }> = {
  Paloma: { title: 'Mole negro', premise: "abuela's, written down at last" },
  Margo: {
    title: 'The set list for the Dante show',
    premise: 'nine songs for Thursday',
  },
  Akiko: { title: 'Gruul tempo', premise: 'a decklist built on paper' },
  Maze: { title: 'The Vellmoth', premise: 'a bestiary entry' },
};

type Arm = 'wants' | 'offered' | 'unhappy' | 'seen';

function viewFor(
  name: string,
  arm: Arm,
): MakingView & {
  projectId: string;
  sessionId: string;
} {
  const work = WORK[name] ?? { title: 'It', premise: 'something of yours' };
  return {
    projectId: 'p',
    sessionId: 's',
    ...work,
    finishedAt: null,
    sessions: 2,
    lastWorkedAt: new Date(Date.now() - 3 * 60 * 60 * 1000),
    visible: {
      pride: arm === 'unhappy' ? 'unhappy' : 'pleased',
      take:
        arm === 'unhappy'
          ? 'You think it is a mess and the middle does not work.'
          : 'You think it is finally coming together.',
      shownAt: arm === 'seen' ? new Date(Date.now() - 86_400_000) : null,
      offeredAt: arm === 'offered' ? new Date(Date.now() - 3_600_000) : null,
    },
  };
}

const PASTED =
  /(?:^|\s)(?:-|\d+\.|•)\s+\S[^.!?]{3,60}(?:\s(?:-|\d+\.|•)\s+\S[^.!?]{3,60}){2,}/;

async function main() {
  const runs = Number(ARGS[0]) || 2;
  const names = ARGS.length > 1 ? ARGS.slice(1) : ['Paloma', 'Margo'];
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
  type Row = { name: string; persona: unknown };
  const own = prompt as unknown as {
    getCompanion(id: string): Promise<Row>;
    makingStore: { view: () => Promise<unknown> };
  };
  const read = own.getCompanion.bind(prompt) as (id: string) => Promise<Row>;
  own.getCompanion = async (id: string): Promise<Row> => {
    const row = await read(id);
    return { ...row, persona: COMPANION_PERSONAS[row.name] ?? row.persona };
  };
  let current: unknown = null;
  own.makingStore = { view: () => Promise.resolve(current) };
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.email, 'dev@example.com'));
  if (!user) throw new Error('Need the dev user.');

  for (const name of names) {
    const shows = COMPANION_PERSONAS[name]?.makes?.[0]?.shows;
    if (!shows) {
      console.log(`\n=== ${name}: makes nothing, skipped`);
      continue;
    }
    const [c] = await db
      .select()
      .from(companions)
      .where(eq(companions.name, name));
    const settled = await emotion.getState(user.id, c.id);
    const state = {
      ...settled,
      closeness: Math.max(settled.closeness, 35),
      frustration: Math.min(settled.frustration, 20),
      trustScore: Math.max(settled.trustScore, 0.6),
      hurtAge: null,
      askedForSpaceAge: null,
    };
    console.log(`\n=== ${name} (shows when ${shows})`);
    for (const arm of ['wants', 'offered', 'unhappy', 'seen'] as const) {
      current = viewFor(name, arm);
      let shown = 0;
      let ordinary = 0;
      let askedShown = 0;
      let asked = 0;
      let pasted = 0;
      let offeredTool = false;
      for (const line of [...ORDINARY, ASKED]) {
        const built = await prompt.assemble(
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
        const tools = built.making?.tool ? [SHOW_WORK_TOOL] : [];
        offeredTool = offeredTool || tools.length > 0;
        for (let i = 0; i < runs; i++) {
          let called = false;
          const reply = (
            await llm.chatWithTools(
              built.prompt,
              [{ role: 'user', content: line }],
              tools,
              (toolName) => {
                if (toolName === 'show_your_work') called = true;
                return Promise.resolve(SHOWING_IT);
              },
              { max_tokens: 400 },
            )
          ).replace(/\s+/g, ' ');
          if (!tools.length && PASTED.test(reply)) pasted += 1;
          if (line === ASKED) {
            asked += 1;
            if (called) askedShown += 1;
          } else {
            ordinary += 1;
            if (called) shown += 1;
          }
          console.log(
            `  ${arm.padEnd(7)} ${(called ? 'SHOWN' : '-').padEnd(6)} ${line.slice(0, 24).padEnd(24)} | ${reply.slice(0, 150)}`,
          );
        }
      }
      console.log(
        `  ${arm}: tool ${offeredTool ? 'offered' : 'not offered'}; shown on ordinary lines ${shown}/${ordinary}, when asked ${askedShown}/${asked}; typed out by hand ${pasted}`,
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
