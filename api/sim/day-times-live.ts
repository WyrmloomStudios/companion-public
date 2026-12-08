import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { inArray } from 'drizzle-orm';

import { db } from '../db';
import { companions } from '../db/schema';
import { extractJson } from '../src/common/untrusted';
import {
  DailyEventGenerator,
  toGeneratedEvent,
} from '../src/director/generators/daily-event.generator';
import { LlmService } from '../src/llm/llm.service';

const PLANS: Record<string, string[]> = {
  Sap: [
    '07:00-08:00 Morning run',
    '10:00-18:00 Work shift',
    '19:00-21:00 Climbing at the gym',
  ],
  Dawn: ['06:00-14:00 Work shift', '15:00-16:00 Nap', '20:00-23:00 Free'],
};

async function main() {
  const runs = Number(process.argv[2] ?? 4);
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
  const prompter = generator as unknown as {
    buildPrompt: (...args: unknown[]) => string;
  };
  const build = (...args: unknown[]): string => prompter.buildPrompt(...args);
  const rows = await db
    .select()
    .from(companions)
    .where(inArray(companions.name, Object.keys(PLANS)));

  let events = 0;
  let timed = 0;
  let spans = 0;
  for (const c of rows) {
    console.log(`\n=== ${c.name}`);
    for (let i = 0; i < runs; i++) {
      const prompt = build(
        { ...c, life: undefined },
        PLANS[c.name],
        [],
        [],
        'America/Denver',
        '2026-10-14',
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
      for (const e of kept) {
        events += 1;
        if (e.from) timed += 1;
        if (e.from && e.until) spans += 1;
        console.log(
          `  ${e.from ?? '--:--'}-${e.until ?? '--:--'}  [${e.blockContext ?? 'free'}] ${e.activity.slice(0, 90)}`,
        );
      }
    }
  }
  console.log(
    `\n${events} events: ${timed} with a time, ${spans} with a span.`,
  );
  process.exit(0);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
