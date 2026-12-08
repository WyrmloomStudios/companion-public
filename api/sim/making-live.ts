import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { inArray } from 'drizzle-orm';

import { db } from '../db';
import { companions } from '../db/schema';
import {
  circumstancesOf,
  COMPANION_PERSONAS,
} from '../src/companions/companion-persona';
import { LlmService } from '../src/llm/llm.service';
import { craftOf } from '../src/making/making';
import { asRecord, extractJson } from '../src/common/untrusted';
import {
  buildSessionPrompt,
  keptShare,
  LastDraft,
  parseSession,
} from '../src/making/session';

const ARGS = process.argv.slice(2);

async function main() {
  const runs = Number(ARGS[0]) || 4;
  const wanted = ARGS.length > 1 ? ARGS.slice(1) : ['Paloma', 'Margo', 'Maze'];
  const llm = new LlmService(new ConfigService());
  const rows = await db
    .select()
    .from(companions)
    .where(inArray(companions.name, wanted));

  const tally = { written: 0, refused: 0, why: {} as Record<string, number> };
  const prides: string[] = [];
  for (const c of rows) {
    const persona = COMPANION_PERSONAS[c.name];
    const craft = craftOf(persona?.makes);
    if (!persona || !craft) {
      console.log(`\n=== ${c.name}: makes nothing, skipped`);
      continue;
    }
    console.log(`\n=== ${c.name} -- ${craft.id}`);
    let last: LastDraft | null = null;
    let written = 0;
    for (let i = 0; i < runs; i++) {
      const prompt = buildSessionPrompt({
        circumstances: circumstancesOf({ ...c, persona, life: undefined }),
        voice: {
          inOneLine: persona.voice.inOneLine,
          soundsLike: persona.voice.soundsLike,
        },
        craft,
        last,
        from: '19:00',
        until: '20:30',
      });
      const raw = await llm.chat('', [{ role: 'user', content: prompt }], {
        profile: 'appraisal',
        structured: true,
        temperature: 0.8,
        max_tokens: 1500,
      });
      const read = parseSession(raw, last);
      if (!read.ok) {
        tally.refused += 1;
        tally.why[read.why] = (tally.why[read.why] ?? 0) + 1;
        console.log(`  session ${i + 1}: REFUSED (${read.why})`);

        const body = asRecord(extractJson(raw, 'object'))?.body;
        if (typeof body === 'string' && last) {
          console.log(
            `    kept ${Math.round((keptShare(last.body, body) ?? 1) * 100)}% of the last draft's lines`,
          );
          for (const line of body.split('\n')) console.log(`    ~ ${line}`);
        } else console.log(`    ${raw.replace(/\s+/g, ' ').slice(0, 300)}`);
        continue;
      }
      tally.written += 1;
      const s = read.session;
      prides.push(s.pride);
      console.log(
        `  session ${i + 1}: ${s.title} | ${s.pride}${s.done ? ' | DONE' : ''}`,
      );
      console.log(`    take: ${s.take ?? '(none in her voice)'}`);
      for (const line of s.body.split('\n')) console.log(`    | ${line}`);
      written += 1;
      last = {
        title: s.title,
        premise: s.premise,
        body: s.body,
        take: s.take,
        sessions: written,
      };
    }
  }
  const count = (p: string) => prides.filter((x) => x === p).length;
  console.log(
    `\nWritten ${tally.written}, refused ${tally.refused} ${JSON.stringify(tally.why)}. Pride: pleased ${count('pleased')}, unsure ${count('unsure')}, unhappy ${count('unhappy')}.`,
  );
  process.exit(0);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
