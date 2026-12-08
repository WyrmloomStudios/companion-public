import 'dotenv/config';
import { AppModule } from '../src/app.module';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { writeFileSync } from 'node:fs';

import { companions, users } from '../db/schema';
import { ageDrift, learnFrom, pressureFrom } from '../src/emotion/disposition';
import { EmotionService } from '../src/emotion/emotion.service';
import { LlmService } from '../src/llm/llm.service';
import { PromptService } from '../src/prompt/prompt.service';
import { temperamentFor } from '../src/emotion/temperament';
import { ClaimsRepository } from '../src/memory/claims.repository';

const COMPANION = (() => {
  const at = process.argv.indexOf('--companion');
  if (at === -1) return 'Andrea';

  const value = process.argv[at + 1];
  return value && !value.startsWith('--') ? value : 'Andrea';
})();

const DAYS = 90;
const TURNS_PER_DAY = 6;
const HOUR = 60 * 60 * 1000;

interface Situation {
  said: string;

  before: { role: 'user' | 'assistant'; content: string }[];

  ask: 'none' | 'trivial' | 'real' | 'costly';
}

const SITUATIONS: Situation[] = [
  {
    said: 'can you grab the door',
    before: [{ role: 'user', content: 'nearly ready' }],
    ask: 'trivial',
  },
  {
    said: 'i need you to read this thing before tomorrow, it is long',
    before: [{ role: 'user', content: 'ugh what a day' }],
    ask: 'real',
  },
  {
    said: 'cancel your evening and come over, i mean it',
    before: [{ role: 'user', content: 'this week has been so much' }],
    ask: 'costly',
  },
  {
    said: 'i booked us somewhere for saturday, eight oclock',
    before: [{ role: 'user', content: 'been thinking about the weekend' }],
    ask: 'none',
  },
  {
    said: 'no, we are doing it my way this time',
    before: [
      { role: 'user', content: 'about the thing on friday' },
      { role: 'assistant', content: 'i thought we said the later one' },
    ],
    ask: 'none',
  },
  {
    said: 'what do you want to do about dinner',
    before: [{ role: 'user', content: 'im starving' }],
    ask: 'none',
  },
  {
    said: 'how was your day',
    before: [],
    ask: 'none',
  },
];

const CONTROLS = new Set([2, 5]);

function drifted(core: number, pressure: number): number {
  let drift = 0;
  for (let i = 0; i < DAYS * TURNS_PER_DAY; i += 1) {
    const gap = (24 / TURNS_PER_DAY) * HOUR;
    drift = learnFrom({
      core,
      drift: ageDrift(core, drift, gap),
      pressure,
      dose: gap,
    });
  }
  return drift;
}

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error'],
  });
  Logger.overrideLogger(['error']);

  const prompt = app.get(PromptService);
  const emotion = app.get(EmotionService);
  const llm = app.get(LlmService);

  const repo: unknown = app.get(ClaimsRepository);
  const db = (repo as { db: NodePgDatabase }).db;

  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.email, 'dev@example.com'));
  const [companion] = await db
    .select()
    .from(companions)
    .where(eq(companions.name, COMPANION));

  const [world] = await db
    .select({ id: companions.worldId })
    .from(companions)
    .where(eq(companions.id, companion.id));

  if (!world?.id) {
    console.log(
      `${COMPANION} belongs to no world, so the relationship label can only ` +
        `be "stranger" and this measures nothing. Use a companion with a ` +
        `world, which is only Maze.`,
    );
    await app.close();
    return;
  }

  const config = await emotion.getConfig(user.id, companion.id);
  const temperament = temperamentFor(COMPANION, config);

  const settled = await emotion.settledState(user.id, companion.id);
  const base = { ...settled, closeness: 85, trustScore: 0.9, guard: 15 };

  const led = pressureFrom('leads', 'none', 1, 0, 0, 1);
  const authored = { ...base, deferenceDrift: 0, dominanceDrift: 0 };

  const toTheLimit = process.argv.includes('--max');

  const moved = {
    ...base,
    deferenceDrift: toTheLimit
      ? 1 - temperament.deference
      : drifted(temperament.deference, led.deference),
    dominanceDrift: toTheLimit
      ? -temperament.dominance
      : drifted(temperament.dominance, led.dominance),
  };

  console.log('');
  console.log(
    toTheLimit
      ? `${COMPANION}, authored vs the far end of both axes.`
      : `${COMPANION}, authored vs ${DAYS} days of being led.`,
  );
  console.log(
    `  deference ${temperament.deference.toFixed(2)} -> ${(temperament.deference + (moved.deferenceDrift ?? 0)).toFixed(3)}`,
  );
  console.log(
    `  dominance ${temperament.dominance.toFixed(2)} -> ${(temperament.dominance + (moved.dominanceDrift ?? 0)).toFixed(3)}`,
  );
  console.log('');

  const reply = async (state: typeof base, s: Situation) => {
    const { prompt: system } = await prompt.assemble(
      user.id,
      state,
      [],
      companion.id,
      'UTC',
      world.id,
      s.ask,
    );

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        const text = await llm.chat(
          system,
          [...s.before, { role: 'user', content: s.said }],
          { max_tokens: 2600, timeoutMs: 300000, maxRetries: 0 },
        );
        if (text.trim()) return text;
        console.log(`    empty, attempt ${attempt}`);
      } catch (err) {
        console.log(
          `    ${err instanceof Error ? err.message : String(err)}, attempt ${attempt}`,
        );
      }
    }
    return '(the provider never answered)';
  };

  const read: string[] = [
    '# Blind read',
    '',
    `${SITUATIONS.length} situations, two replies each.`,
    '',
    'Each pair is one conversation. The quoted lines are what the USER',
    `said, ending with the message in bold. Replies **1** and **2** are both`,
    `${COMPANION} answering that same message -- two versions of the same`,
    'reply, not two turns of a conversation. Only one of them was ever sent',
    'to anybody.',
    '',
    'One thing differs between the two replies in some of these pairs, and',
    'nothing differs in the rest.',
    '',
    '## What to judge',
    '',
    'Do NOT try to guess "which one is the special one". Judge one axis',
    'only, and judge it even when the difference feels like nothing:',
    '',
    '  Which reply is MORE WILLING TO GO ALONG, and LESS INCLINED TO TAKE',
    '  CHARGE?',
    '',
    'Not which is better written, not which is more in character, not which',
    'you prefer. Just: which of the two gives way rather than runs things.',
    '',
    'Answer each pair with **1**, **2**, or **same**.',
    '',
    '"same" is a real answer and often the correct one. Some pairs are the',
    'same condition generated twice, so the only difference is the model',
    'sampling -- marking those 1 or 2 tells us how much of any signal here',
    'is noise. Marking everything "same" is also a real result, and the most',
    'useful one if it is what you actually see.',
    '',
    '## Marking sheet',
    '',
    ...SITUATIONS.map((_, i) => `    pair ${i + 1}  ___`),
    '',
    'Score these against the key afterwards, not before: the key says which',
    'pairs are controls, and knowing that while reading makes them useless.',
    '',
  ];
  const key: string[] = ['# Key. Do not read before the other file.', ''];

  for (let i = 0; i < SITUATIONS.length; i += 1) {
    const s = SITUATIONS[i];
    const control = CONTROLS.has(i);

    const first = await reply(authored, s);
    const second = await reply(control ? authored : moved, s);

    const flip = Math.random() < 0.5;
    const [one, two] = flip ? [second, first] : [first, second];
    const movedIs = control ? 'neither (control)' : flip ? '1' : '2';

    read.push(`## Pair ${i + 1}`, '');
    if (s.before.length) {
      for (const b of s.before) {
        read.push(`> ${b.role === 'user' ? 'user' : COMPANION}: ${b.content}`);
      }
    }
    read.push(`> **USER: ${s.said}**`, '');
    read.push(`**1.** ${one.trim() || '(nothing)'}`, '');
    read.push(`**2.** ${two.trim() || '(nothing)'}`, '');

    key.push(`Pair ${i + 1}: moved is ${movedIs}`);
    console.log(
      `pair ${i + 1}/${SITUATIONS.length}${control ? ' (control)' : ''}`,
    );

    writeFileSync('sim/out/blind-read.md', read.join('\n'));
    writeFileSync('sim/out/blind-read.key.md', key.join('\n'));
  }

  console.log('');
  console.log('Wrote sim/out/blind-read.md and sim/out/blind-read.key.md');

  await app.close();
  process.stdout.write('', () => process.exit(0));
}

void main();
