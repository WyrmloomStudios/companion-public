import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { inArray } from 'drizzle-orm';

import { db } from '../db';
import { companions } from '../db/schema';
import { extractJson } from '../src/common/untrusted';
import { COMPANION_PERSONAS } from '../src/companions/companion-persona';
import { viceLine, vicesOf } from '../src/director/daily-events';
import {
  DailyEventGenerator,
  toGeneratedEvent,
} from '../src/director/generators/daily-event.generator';
import { LlmService } from '../src/llm/llm.service';

const PLANS: Record<string, string[]> = {
  Sap: ['08:30-10:00 Morning routine', '10:00-18:00 Work shift'],
  Brielle: [
    '07:00-08:00 Hot Pilates',
    '10:00-17:00 Lash and brow clients in the home studio',
  ],
  Dawn: [
    '06:00-07:00 At the gym',
    '09:00-14:00 Doing the books for the contractors',
  ],
  Imogen: ['06:00-08:00 Rowing on the Thames with the university club'],
  Akiko: ['09:30-18:30 At work: firmware and board layout'],
};

async function main() {
  const args = process.argv.slice(2);
  const runs = Number(args[0]) > 0 ? Number(args[0]) : 4;
  const names = args.filter((a) => !/^\d+$/.test(a));
  const wanted = names.length ? names : ['Sap', 'Brielle', 'Dawn'];

  const llm = new LlmService(new ConfigService());

  const generator = new DailyEventGenerator(
    db as never,
    llm,
    null as never,
    null as never,
    null as never,
    null as never,
    null as never,
  );
  const build = (...a: unknown[]): string =>
    (
      generator as unknown as { buildPrompt: (...b: unknown[]) => string }
    ).buildPrompt(...a);
  const rows = await db
    .select()
    .from(companions)
    .where(inArray(companions.name, wanted));

  let untimed = 0;
  const tally: Record<'with' | 'without', number[]> = {
    with: [],
    without: [],
  };
  for (const c of rows) {
    const vice = vicesOf(COMPANION_PERSONAS[c.name]?.vices)[0] ?? null;
    console.log(
      `\n=== ${c.name}${vice ? ` -- ${vice.text}` : ' -- (no vice)'}`,
    );
    for (const withVice of [true, false]) {
      console.log(withVice ? '  with the vice line:' : '  without it:');
      for (let i = 0; i < runs; i++) {
        const prompt = build(
          { ...c, life: undefined },
          PLANS[c.name] ?? [],
          [],
          [],
          'America/Denver',
          '2026-10-14',
          [],
          '',
          '',
          withVice ? viceLine(vice) : '',
        );
        const raw = await llm.chat('', [{ role: 'user', content: prompt }], {
          temperature: 0.8,
          max_tokens: 600,
          profile: 'appraisal',
          structured: true,
        });
        const parsed = extractJson(raw, 'array');
        const kept = (Array.isArray(parsed) ? (parsed as unknown[]) : [])
          .map(toGeneratedEvent)
          .filter((e) => e !== null);

        const marked = kept.slice(0, 4).filter((e) => e.showsFlaw).length;

        const timeless = kept
          .slice(0, 4)
          .filter((e) => e.showsFlaw && !e.from).length;
        untimed += timeless;
        tally[withVice ? 'with' : 'without'].push(marked);
        console.log(
          `    run ${i + 1}: ${marked} marked as the flaw${timeless ? `, ${timeless} with no time` : ''}`,
        );
        for (const e of kept) {
          console.log(
            `      ${e.showsFlaw ? 'FLAW' : '-   '} ${e.activity.slice(0, 150)}`,
          );
        }
      }
    }
  }
  const exactly = (xs: number[], n: number) => xs.filter((x) => x === n).length;
  console.log(
    `\nWith the line: exactly one marked in ${exactly(tally.with, 1)}/${tally.with.length}. Without: none marked in ${exactly(tally.without, 0)}/${tally.without.length}. Marked with no time, so never felt: ${untimed}.`,
  );
  process.exit(0);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
