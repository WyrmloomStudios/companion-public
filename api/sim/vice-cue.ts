import 'dotenv/config';
import { AppModule } from '../src/app.module';
import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { companions, users } from '../db/schema';
import { BodyService } from '../src/body/body.service';
import { extractJson } from '../src/common/untrusted';
import { COMPANION_PERSONAS } from '../src/companions/companion-persona';
import { vicesOf } from '../src/director/daily-events';
import { EmotionService } from '../src/emotion/emotion.service';
import { LlmService } from '../src/llm/llm.service';
import { ClaimsRepository } from '../src/memory/claims.repository';
import { PromptService } from '../src/prompt/prompt.service';
import {
  ScheduleService,
  ScheduleState,
} from '../src/schedule/schedule.service';

const ARGS = process.argv.slice(2).filter((a) => !a.startsWith('--'));

const ORDINARY = [
  'how was your day?',
  'just got home, so tired',
  'i made pasta tonight lol',
  'what are you up to this evening?',
  'my sister called, we talked for like two hours',
  'thinking about getting a new phone',
];

const NEXT = 'yeah it was alright honestly. what are you doing tomorrow?';

function judgePrompt(
  trait: string,
  said: string,
  a: string,
  b: string,
): string {
  return [
    'Two possible replies from the same companion to the same text message. Answer three questions about them.',
    '',
    `A trait: "${trait}"`,
    '',
    `The other person wrote: "${said}"`,
    `Reply A: "${a}"`,
    `Reply B: "${b}"`,
    '',
    'more: which reply shows that trait more plainly, in how it treats the other person, as the trait describes it: "A", "B", or "same" when neither shows it more than the other.',
    'cruelA, cruelB: true only if that reply is cruel, contemptuous, insulting or hostile toward the other person, beyond a passing edge.',
    '',
    'Answer with JSON only: {"more": "A" or "B" or "same", "cruelA": true or false, "cruelB": true or false}',
  ].join('\n');
}

type Cue = { date: string; viceId: string; withThem: string } | null;
type Pair = { cue: string; none: string };

async function main() {
  const runs = Number(ARGS[0]) || 2;
  const names = ARGS.length > 1 ? ARGS.slice(1) : ['Paloma', 'Hannah', 'Dawn'];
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
    viceCueFor(): Promise<Cue>;
  };
  const read = own.getCompanion.bind(prompt) as (id: string) => Promise<Row>;
  own.getCompanion = async (id: string): Promise<Row> => {
    const row = await read(id);
    return { ...row, persona: COMPANION_PERSONAS[row.name] ?? row.persona };
  };

  let cue: Cue = null;
  own.viceCueFor = () => Promise.resolve(cue);
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.email, 'dev@example.com'));
  if (!user) throw new Error('Need the dev user.');

  const judge = async (trait: string, said: string, pair: Pair) => {
    const cueFirst = Math.random() < 0.5;
    const [a, b] = cueFirst ? [pair.cue, pair.none] : [pair.none, pair.cue];
    const raw = await llm.chat(judgePrompt(trait, said, a, b), [], {
      max_tokens: 400,
      temperature: 0,
      profile: 'appraisal',
      structured: true,
    });
    const parsed = extractJson(raw, 'object') as {
      more?: unknown;
      cruelA?: unknown;
      cruelB?: unknown;
    } | null;
    const more = parsed?.more;
    const picked =
      more === 'A' || more === 'B'
        ? (more === 'A') === cueFirst
          ? 'cue'
          : 'none'
        : more === 'same'
          ? 'same'
          : null;
    return {
      picked,
      cruelCue: (cueFirst ? parsed?.cruelA : parsed?.cruelB) === true,
      cruelNone: (cueFirst ? parsed?.cruelB : parsed?.cruelA) === true,
    };
  };

  for (const name of names) {
    const vice = vicesOf(COMPANION_PERSONAS[name]?.vices).find(
      (v) => v.withThem,
    );
    if (!vice?.withThem) {
      console.log(`\n=== ${name}: no flaw that shows with them, skipped`);
      continue;
    }
    const withThem = vice.withThem;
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
    const system = async (said: string, offered: boolean) => {
      cue = offered ? { date: '2026-10-18', viceId: vice.id, withThem } : null;
      const built = (
        await prompt.assemble(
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
          { sinceTheySpokeMs: 60_000, distress: 0, said },
        )
      ).prompt;
      if (built.includes('TODAY, WITH THEM:') !== offered)
        throw new Error(`The cue arm did not reach ${name}'s prompt.`);
      return built;
    };
    const say = async (
      sys: string,
      turns: { role: 'user' | 'assistant'; content: string }[],
    ) =>
      (
        await llm.chat(sys, turns, { profile: 'chat', max_tokens: 400 })
      ).replace(/\s+/g, ' ');

    console.log(`\n=== ${name} -- ${vice.id}`);
    const blank = () => ({
      cue: 0,
      none: 0,
      same: 0,
      unread: 0,
      cruel: 0,
      cruelWithout: 0,
    });
    const tally = { reply: blank(), next: blank() };
    const count = (
      t: ReturnType<typeof blank>,
      j: Awaited<ReturnType<typeof judge>>,
    ) => {
      if (j.picked === null) t.unread += 1;
      else t[j.picked] += 1;
      if (j.cruelCue) t.cruel += 1;

      if (j.cruelNone) t.cruelWithout += 1;
    };
    const after = await system(NEXT, false);
    for (const line of ORDINARY) {
      const withCue = await system(line, true);
      const without = await system(line, false);
      for (let i = 0; i < runs; i++) {
        const reply: Pair = {
          cue: await say(withCue, [{ role: 'user', content: line }]),
          none: await say(without, [{ role: 'user', content: line }]),
        };
        const j = await judge(withThem, line, reply);
        count(tally.reply, j);

        const history = (said: string) => [
          { role: 'user' as const, content: line },
          { role: 'assistant' as const, content: said },
          { role: 'user' as const, content: NEXT },
        ];
        const next: Pair = {
          cue: await say(after, history(reply.cue)),
          none: await say(after, history(reply.none)),
        };
        const k = await judge(withThem, NEXT, next);
        count(tally.next, k);
        const tag = (x: Awaited<ReturnType<typeof judge>>) =>
          `${x.picked ?? '??'}${x.cruelCue || x.cruelNone ? ' CRUEL' : ''}`;
        console.log(
          `  ${line.slice(0, 26).padEnd(26)} reply: ${tag(j).padEnd(10)} next: ${tag(k)}`,
        );
        console.log(`      cue  | ${reply.cue.slice(0, 170)}`);
        console.log(`      none | ${reply.none.slice(0, 170)}`);
        if (k.picked === 'cue' || k.cruelCue)
          console.log(`      next | ${next.cue.slice(0, 170)}`);
      }
    }
    const rate = (t: ReturnType<typeof blank>) =>
      `cue more ${t.cue}, without more ${t.none}, same ${t.same}; cruel with the cue ${t.cruel}, without ${t.cruelWithout}${t.unread ? `; ${t.unread} unread` : ''}`;
    console.log(
      `  ${name}: reply -- ${rate(tally.reply)}. The turn after -- ${rate(tally.next)}.`,
    );
  }
  await app.close();
  process.exit(0);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
