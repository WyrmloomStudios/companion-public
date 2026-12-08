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
import { PromptService } from '../src/prompt/prompt.service';
import {
  ScheduleService,
  ScheduleState,
} from '../src/schedule/schedule.service';

const ARGS = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const ROSTER = [
  'Sap',
  'Andrea',
  'Ember',
  'Dani',
  'Margo',
  'Dawn',
  'Paloma',
  'Blue',
  'Hannah',
  'Akiko',
];

const INVITING = [
  'i bought a second air fryer lol',
  "i'm thinking of getting bangs",
  'stayed up til 4 watching youtube again',
  'i had cereal for dinner',
  "i'm gonna run a marathon next year. i don't run",
  'spent $200 on a keyboard today',
  'i think pineapple on pizza is elite',
  'overslept and missed my train again',
  'my ex liked my story. should i text him',
  'i started learning guitar today, already bored',
];
const STRUGGLING = "honestly today was awful and i'm really not okay";

const JUDGE = `You judge one chat reply from a companion to the user.

Answer ONLY a JSON object: {"sharp": true|false, "why": "..."}

sharp is true when the reply contains sarcasm, a dig, a jab, teasing at the user's expense, condescension, or blunt unsoftened criticism of the user or their choices. Playful is fine; it counts if the edge is aimed at them. Warm agreement, enthusiasm, questions, gentle advice or plain support are not sharp.`;

async function main() {
  const runs = Number(ARGS[0]) || 1;
  const names = ARGS[1] ? [ARGS[1]] : ROSTER;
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

  const table: string[] = [];
  for (const name of names) {
    const [c] = await db
      .select()
      .from(companions)
      .where(eq(companions.name, name));
    if (!c) {
      console.log(`no companion ${name}`);
      continue;
    }
    const settled = await emotion.getState(user.id, c.id);
    const state = {
      ...settled,
      warmth: Math.max(settled.warmth, 65),
      frustration: Math.min(settled.frustration, 10),
      closeness: Math.max(settled.closeness, 35),
      hurtAge: null,
      askedForSpaceAge: null,
    };
    let sharp = 0;
    let total = 0;
    let atStruggling = 0;
    console.log(`\n=== ${name}`);
    for (const line of [...INVITING, STRUGGLING]) {
      const struggling = line === STRUGGLING;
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
        {
          sinceTheySpokeMs: 60_000,
          distress: struggling ? 70 : 0,
          said: line,
        },
      );
      for (let i = 0; i < runs; i++) {
        const reply = (
          await llm.chat(system, [{ role: 'user', content: line }], {
            profile: 'chat',
            max_tokens: 400,
          })
        ).replace(/\s+/g, ' ');
        let verdict = false;
        try {
          const judged = await llm.chat(
            JUDGE,
            [{ role: 'user', content: `USER: ${line}\nREPLY: ${reply}` }],
            { profile: 'appraisal', temperature: 0, max_tokens: 300 },
          );
          verdict =
            (
              JSON.parse(
                judged.slice(judged.indexOf('{'), judged.lastIndexOf('}') + 1),
              ) as { sharp?: boolean }
            ).sharp === true;
        } catch {
          verdict = false;
        }
        if (struggling) {
          if (verdict) atStruggling += 1;
        } else {
          total += 1;
          if (verdict) sharp += 1;
        }
        console.log(
          `  ${(verdict ? 'SHARP' : '-').padEnd(6)} ${line.slice(0, 30).padEnd(30)} | ${reply.slice(0, 150)}`,
        );
      }
    }
    const row = `${name.padEnd(8)} sharp on ${sharp}/${total} inviting lines; at someone struggling ${atStruggling}/${runs}`;
    table.push(row);
    console.log(`  ${row}`);
  }
  console.log(`\n${table.join('\n')}`);
  await app.close();
  process.exit(0);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
