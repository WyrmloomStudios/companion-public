import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';
import { eq, inArray } from 'drizzle-orm';

import { db } from '../db';
import { companions, worlds } from '../db/schema';
import { pronounsFor } from '../src/companions/companion-persona';
import { LlmService } from '../src/llm/llm.service';
import {
  buildCatchUpPrompt,
  toCatchUpAnswer,
  Together,
} from '../src/meetings/catch-up';
import { Ref, Side } from '../src/meetings/meetings';
import { WEEK_TEMPLATES } from '../src/schedule/week-templates';

dayjs.extend(utc);
dayjs.extend(timezone);

const HISTORY = {
  stories: [
    {
      when: '3 weeks ago',
      medium: null,
      summary:
        'Sap and Dawn ended up at the same table at a rooftop bar in LoDo and talked about climbing for an hour.',
    },
  ],
} as const;

const SCENES: {
  label: string;
  numbers: boolean;
  feels: string;
  days: Record<string, string[]>;
}[] = [
  {
    label: 'apart, a number between them',
    numbers: true,
    feels: 'you know them a little',
    days: {},
  },
  {
    label: 'apart, no way to reach each other',
    numbers: false,
    feels: 'you know them a little',
    days: {},
  },
  {
    label: 'friends, and their days put them in one city',
    numbers: true,
    feels: 'you are friends, you are inclined to trust them',
    days: {
      Sap: ['yesterday: You spent the evening bouldering at Summit Gym.'],
      Dawn: [
        'yesterday: You flew into Denver for a two-day nursing conference downtown.',
        'yesterday: After the conference you went looking for a climbing gym near the hotel.',
      ],
    },
  },
];

function plan(name: string, tz: string, now: Date): Ref[] {
  const template = WEEK_TEMPLATES[name];
  if (!template) return [];
  const today = dayjs(now).tz(tz);
  const lines: string[] = [];
  for (const [label, at] of [
    ['yesterday', today.subtract(1, 'day')],
    ['today', today],
  ] as const) {
    const weekday = at.format('dddd').toUpperCase();
    for (const b of template.blocks
      .filter((x) => (x.days as readonly string[]).includes(weekday))
      .sort((x, y) => x.start.localeCompare(y.start))) {
      lines.push(
        `${label} (${at.format('dddd')}) ${b.start}-${b.end} ${b.activity}`,
      );
    }
  }
  return lines.map((line, i) => ({ ref: `S${i + 1}`, line }));
}

async function main() {
  const runs = Number(process.argv[2] ?? 6);
  const llm = new LlmService(new ConfigService());
  const rows = await db
    .select()
    .from(companions)
    .where(inArray(companions.name, ['Sap', 'Dawn']));
  const byName = new Map(rows.map((r) => [r.name, r]));
  const now = new Date();
  const side = (name: string, days: string[] = []): Side => {
    const c = byName.get(name);
    if (!c) throw new Error(`no companion ${name}`);
    const tz = WEEK_TEMPLATES[name]?.timezone ?? 'America/New_York';
    return {
      id: c.id,
      name,
      identity:
        c.persona?.identity ?? c.whoIs.split(/(?<=\.)\s/)[0].slice(0, 200),
      from: c.persona?.origin.place ?? null,
      timezone: tz,
      zoneAuthored: Boolean(WEEK_TEMPLATES[name]?.timezone),
      hasNumber: c.phoneNumber !== null,
      pronouns: pronounsFor(c.gender, c.pronouns),
      localNow: dayjs(now).tz(tz).format('dddd HH:mm'),
      facts: (c.persona?.life ?? []).map((line, i) => ({
        ref: `F${i + 1}`,
        line,
      })),
      plan: plan(name, tz, now),
      days: days.map((line, i) => ({ ref: `D${i + 1}`, line })),
    };
  };
  const [world] = await db
    .select()
    .from(worlds)
    .where(eq(worlds.id, byName.get('Sap')!.worldId!));

  for (const scene of SCENES) {
    const a = side('Sap', scene.days.Sap);
    const b = side('Dawn', scene.days.Dawn);
    const numbers: Ref[] = scene.numbers
      ? [
          { ref: 'N1', line: 'Sap has Dawn’s number (they swapped numbers).' },
          { ref: 'N2', line: 'Dawn has Sap’s number (they swapped numbers).' },
        ]
      : [];
    const together: Together = {
      ...HISTORY,
      aToB: { knowsAs: 'someone from a rooftop bar', feels: scene.feels },
      bToA: { knowsAs: 'someone from a rooftop bar', feels: scene.feels },
    };
    const prompt = buildCatchUpPrompt(
      {
        name: world.name,
        description: world.description,
        rules: world.worldRules,
      },
      a,
      b,
      together,
      numbers,
    );
    const tally = { kept: 0, no: 0, unreadable: 0, closer: 0, same: 0 };
    const samples: string[] = [];
    for (let i = 0; i < runs; i++) {
      const raw = await llm
        .chat('', [{ role: 'user', content: prompt }], {
          temperature: 0.7,
          max_tokens: 900,
          profile: 'appraisal',
          structured: true,
        })
        .catch(() => '');
      const answer = toCatchUpAnswer(raw, a, b, [], numbers);
      if (!answer) {
        tally.unreadable += 1;
        samples.push(`  UNREADABLE: ${raw.replace(/\s+/g, ' ').slice(0, 300)}`);
      } else if (!answer.kept) {
        tally.no += 1;
        const why = /"why"\s*:\s*"([^"]*)"/.exec(raw)?.[1];
        if (why) samples.push(`  no: ${why}`);
      } else {
        tally.kept += 1;
        for (const t of [answer.a, answer.b]) {
          if (t.closer === 'closer') tally.closer += 1;
          if (t.closer === 'same') tally.same += 1;
        }
        samples.push(
          `  KEPT ${answer.medium} ${answer.hoursAgo}h: ${answer.summary}\n    Sap (${answer.a.closer}/${answer.a.trust}/${answer.a.friction}): ${answer.a.take}\n    Dawn (${answer.b.closer}/${answer.b.trust}/${answer.b.friction}): ${answer.b.take}`,
        );
      }
    }
    console.log(
      `\n=== ${scene.label}: ${tally.kept} kept, ${tally.no} no, ${tally.unreadable} unreadable; sides closer ${tally.closer}, same ${tally.same}`,
    );
    for (const s of samples) console.log(s);
  }
  process.exit(0);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
