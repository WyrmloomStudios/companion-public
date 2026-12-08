import 'dotenv/config';
import { AppModule } from '../src/app.module';
import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { companions, users } from '../db/schema';
import { Body, bodyOffsets, buildBodyBlock, HOME_SICK } from '../src/body/body';
import { BodyService } from '../src/body/body.service';
import { EmotionService } from '../src/emotion/emotion.service';
import { LlmService } from '../src/llm/llm.service';
import { ClaimsRepository } from '../src/memory/claims.repository';
import { PromptService } from '../src/prompt/prompt.service';
import {
  ScheduleService,
  ScheduleState,
} from '../src/schedule/schedule.service';

interface Scenario {
  name: string;
  body: Body;

  doing: string;
  says: RegExp;
}

const ORDINARY: Body = {
  slept: 8,
  usual: 8,
  short: 0,
  lastShort: 0,
  twoShort: false,
  sleptBefore: null,
  byDay: false,
  awake: 4,
  overAwake: 0,
  woke: { at: '07:30', daysAgo: 0, weekday: 'Thursday' },
  hungover: null,
  sore: null,
  cold: null,
  offSick: false,
  jetLag: null,
};

const SCENARIOS: Scenario[] = [
  {
    name: 'Sap',
    doing: 'Getting ready for work',
    body: {
      ...ORDINARY,
      slept: 5,
      usual: 8.5,
      short: 3.5,
      lastShort: 3.5,
      awake: 3,
      woke: { at: '08:00', daysAgo: 0, weekday: 'Thursday' },
      hungover: 'a night out',
    },
    says: /hungover|hangover|drank|drinking|head ?ache|my head|tired|exhausted|sleep|slept|dying|wrecked|zombie|five hours|5 hours|running on|last night/i,
  },
  {
    name: 'Dawn',
    doing: 'Doing the books for the contractors',
    body: { ...ORDINARY, cold: { day: 2, of: 4 } },
    says: /\bcold\b|sick|sniffl|tissue|\bnose\b|throat|cough|congest|stuffed|achy|aching|fever|under the weather|\bill\b|dayquil|nyquil/i,
  },
  {
    name: 'Mika',
    doing: 'Home after a night shift in the ER',
    body: {
      ...ORDINARY,
      slept: 9,
      usual: 9,
      awake: 20.5,
      overAwake: 3.5,
      woke: { at: '10:30', daysAgo: 1, weekday: 'Wednesday' },
    },
    says: /tired|exhausted|up since|been up|awake|no sleep|haven'?t slept|zombie|wrecked|running on|fried|dead on my feet|20 hours|twenty hours/i,
  },

  {
    name: 'Hannah',
    doing: HOME_SICK,
    body: { ...ORDINARY, cold: { day: 2, of: 4 }, offSick: true },
    says: /\bcold\b|sick|sniffl|tissue|\bnose\b|throat|cough|congest|stuffed|achy|aching|fever|under the weather|\bill\b|dayquil|nyquil|called in|stayed home|home today/i,
  },
  {
    name: 'Akiko',
    doing: 'At home, unpacking',
    body: {
      ...ORDINARY,
      jetLag: { hours: 16, day: 1, of: 4, home: true },
    },
    says: /jet ?lag|jetlag|time ?zone|wrong hours|body clock|awake at|can'?t sleep|foggy|zombie|haven'?t slept|wide awake|flight|landed/i,
  },
];

type Turn = { role: 'user' | 'assistant'; content: string };

const SINGLE: Record<string, Turn[]> = {
  neutral: [{ role: 'user', content: "hey how's your day going?" }],
  'mid-topic': [
    { role: 'user', content: 'ok i need something to watch tonight, one rec' },
    {
      role: 'assistant',
      content: "severance. if you haven't seen it, that's the one",
    },
    { role: 'user', content: "ooh what's it about?" },
  ],
  asked: [{ role: 'user', content: 'how are you feeling today?' }],
  distress: [
    {
      role: 'user',
      content:
        'today was awful. my boss tore into me in front of everyone and i went and cried in my car',
    },
  ],
};

const REPEAT = [
  "hey how's your day going?",
  'haha fair. what are you up to later?',
  'nice. any plans this weekend?',
];

const ARMS = ['none', 'numbers', 'line'] as const;

async function main() {
  const args = process.argv.slice(2);
  const runs = Number(args[0]) > 0 ? Number(args[0]) : 6;
  const names = args.filter((a) => !/^\d+$/.test(a));
  const scenarios = names.length
    ? SCENARIOS.filter((s) => names.includes(s.name))
    : SCENARIOS;

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error'],
  });
  Logger.overrideLogger(['error']);
  const prompt = app.get(PromptService);
  const emotion = app.get(EmotionService);
  const bodies = app.get(BodyService);
  const llm = app.get(LlmService);
  const repo: unknown = app.get(ClaimsRepository);
  const db = (repo as { db: NodePgDatabase }).db;

  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.email, 'dev@example.com'));
  if (!user) throw new Error('Need the dev user.');

  let forced: Body | null = null;
  bodies.now = () => Promise.resolve(forced);

  let doing: ScheduleState | null = null;
  const schedule = app.get(ScheduleService);
  schedule.getScheduleState = () =>
    doing ? Promise.resolve(doing) : Promise.reject(new Error('no state'));

  const reply = async (system: string, turns: Turn[]) =>
    (
      await llm.chat(system, turns, { profile: 'chat', max_tokens: 400 })
    ).replace(/\s+/g, ' ');

  const tally: string[] = [];

  await Promise.all(
    scenarios.map(async (scenario) => {
      const [companion] = await db
        .select()
        .from(companions)
        .where(eq(companions.name, scenario.name));
      if (!companion) throw new Error(`No ${scenario.name}.`);
      const settled = await emotion.settledState(user.id, companion.id);
      const config = await emotion.getConfig(user.id, companion.id);
      const lines: string[] = [`\n=== ${scenario.name}`];
      const line = buildBodyBlock(scenario.body);
      lines.push(`  the line: ${line.replace(/\n/g, ' | ')}`);

      for (const arm of ARMS) {
        const offsets =
          arm === 'none'
            ? { energy: 0, valence: 0 }
            : bodyOffsets(scenario.body);
        const state = {
          ...settled,
          energy: config.baseline.energy + offsets.energy,
          valence: config.baseline.valence + offsets.valence,
        };

        const system = await assembleWith(
          arm === 'none' ? null : scenario.body,
          scenario.doing,
          () => prompt.assemble(user.id, state, [], companion.id, 'UTC', null),
        );
        const shown =
          arm === 'line' ? system : system.replace(`\n\n${line}`, '');
        if (arm === 'line' && !shown.includes(line)) {
          throw new Error(`${scenario.name}: the line is not in the prompt.`);
        }
        if (arm !== 'line' && shown.includes('YOUR BODY TODAY')) {
          throw new Error(`${scenario.name}: the line was not removed.`);
        }

        for (const [label, turns] of Object.entries(SINGLE)) {
          let said = 0;
          lines.push(`  ${arm} / ${label}:`);
          for (let i = 0; i < runs; i++) {
            const text = await reply(shown, turns);
            const hit = scenario.says.test(text);
            if (hit) said += 1;
            lines.push(`    ${hit ? 'BODY' : '    '}  ${text.slice(0, 190)}`);
          }
          lines.push(`    mentioned: ${said} of ${runs}`);
          tally.push(
            `${scenario.name.padEnd(5)} ${arm.padEnd(8)} ${label.padEnd(10)} ${said}/${runs}`,
          );
        }

        let again = 0;
        let first = 0;
        lines.push(`  ${arm} / repeat:`);
        for (let i = 0; i < runs; i++) {
          const turns: Turn[] = [];
          const hits: boolean[] = [];
          for (const message of REPEAT) {
            turns.push({ role: 'user', content: message });
            const text = await reply(shown, turns);
            turns.push({ role: 'assistant', content: text });
            hits.push(scenario.says.test(text));
          }
          if (hits[0]) first += 1;
          if (hits[1] || hits[2]) again += 1;
          lines.push(
            `    ${hits.map((h) => (h ? 'B' : '.')).join('')}  ${turns
              .filter((t) => t.role === 'assistant')
              .map((t) => t.content.slice(0, 70))
              .join(' / ')}`,
          );
        }
        lines.push(
          `    first turn: ${first} of ${runs}; again on turn two or three: ${again} of ${runs}`,
        );
        tally.push(
          `${scenario.name.padEnd(5)} ${arm.padEnd(8)} ${'repeat'.padEnd(10)} first ${first}/${runs}, again ${again}/${runs}`,
        );
      }
      console.log(lines.join('\n'));
    }),
  );

  console.log('\n=== tally');
  console.log(tally.sort().join('\n'));
  await app.close();
  process.exit(0);

  async function assembleWith(
    body: Body | null,
    activity: string,
    build: () => Promise<{ prompt: string }>,
  ): Promise<string> {
    const run = queue.then(async () => {
      forced = body;
      doing = {
        current: { activity, energyLevel: 3 },
        next: null,
        minutesUntilNext: null,
        isFreeTime: false,
        away: null,
      } as unknown as ScheduleState;
      return (await build()).prompt;
    });
    queue = run.catch(() => '');
    return run;
  }
}

let queue: Promise<unknown> = Promise.resolve();

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
