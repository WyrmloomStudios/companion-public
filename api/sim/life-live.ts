import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { and, eq } from 'drizzle-orm';

import { db } from '../db';
import {
  companions,
  companionLife,
  companionLifeChanges,
  users,
} from '../db/schema';
import { extractJson } from '../src/common/untrusted';
import { buildPersonaBlock } from '../src/prompt/prompt.blocks';
import { currentAt } from '../src/life/life';
import {
  renderCurrentLife,
  resolveChange,
  toProposedChange,
} from '../src/life/life.propose';
import { LifeRepository } from '../src/life/life.repository';
import { LlmService } from '../src/llm/llm.service';

const ARC = {
  id: 'arc_demo_studio',
  title: 'The private studio',
  description:
    'A private training studio in Santa Monica has been trying to sign you. They offered you the room and the client list this week.',
  status: 'ACTIVE',
  emotionalWeight: 7,
};

const MEMORIES = [
  'She said the studio offered her the room and her pick of the client list.',
  'She said she is done being somebody else s employee.',
  'She told him she signed the lease on Friday and starts on the first.',
];

function llm(): LlmService {
  const env: Record<string, unknown> = {
    LLM_BASE_URL: process.env.LLM_BASE_URL,
    LLM_API_KEY: process.env.LLM_API_KEY,
    LLM_MODEL: process.env.LLM_MODEL,
    LLM_MAX_PARALLEL: process.env.LLM_MAX_PARALLEL,
  };

  const config = {
    get: (key: string, fallback?: unknown) => env[key] ?? fallback,
  } as unknown as ConfigService;

  return new LlmService(config);
}

function buildEvaluationPrompt(life: string): string {
  return `You are a story director evaluating whether a story arc should progress.

ARC:
Title: ${ARC.title}
Description: ${ARC.description}
Current status: ${ARC.status}
Emotional weight: ${ARC.emotionalWeight}

RECENT MEMORIES:
${MEMORIES.map((m) => `- ${m}`).join('\n')}

LIFE RIGHT NOW:
${life}

Answer two separate questions.

FIRST: should this arc progress, stay the same, or be interrupted?
- BREWING -> ACTIVE only if conditions have meaningfully progressed
- ACTIVE -> RESOLVING only if the core tension is releasing
- INTERRUPTED if something has clearly closed the arc before it activated
- Keep the current status if nothing significant has changed

SECOND, and independently: is any line in LIFE RIGHT NOW no longer true,
or is something true now that is not listed there?

Read each line and decide. They left the job on line 1, or they did not. It
ended with the person on line 3, or it did not.

This is a question about facts, not feelings. A plan, a hope, a decision
still being weighed, or a hard week changes nothing. Hating the gym is not
leaving the gym. Handing in a notice is.

The two answers are independent. The job can be taken while the arc about
settling in stays ACTIVE. An arc can reach RESOLVED with nothing in the life
above being different.

Return JSON only:
{
  "newStatus": "BREWING" | "ACTIVE" | "RESOLVING" | "RESOLVED" | "INTERRUPTED",
  "reasoning": "one sentence explanation",
  "lifeChanged": true,
  "lifeChange": {
    "reason": "one sentence, what happened",
    "ends": [{ "index": 1, "reason": "ended" }],
    "starts": [{ "kind": "job", "subject": "employer", "detail": "one sentence, second person, addressed to the companion" }]
  }
}

When nothing about the life above has changed, "lifeChanged" is false and
"lifeChange" is null. That is a normal answer and most weeks it is the right
one.

- "index" is the number of a line in LIFE RIGHT NOW that stopped being
  true. Only those numbers exist.
- "reason" is "ended" if it was true and is now over, or "corrected" if it
  was never true and was recorded in error.
- "starts" is what is true now that was not listed before.
- A change may end something, start something, or both.`;
}

async function main(): Promise<void> {
  const [user] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, 'dev@example.com'));
  const [andrea] = await db
    .select()
    .from(companions)
    .where(eq(companions.name, 'Andrea'));

  if (!user || !andrea) throw new Error('seed the database first');

  const life = new LifeRepository(db as never);

  if (process.argv.includes('--undo')) {
    await db
      .delete(companionLife)
      .where(
        and(
          eq(companionLife.userId, user.id),
          eq(companionLife.companionId, andrea.id),
        ),
      );
    await db
      .delete(companionLifeChanges)
      .where(
        and(
          eq(companionLifeChanges.userId, user.id),
          eq(companionLifeChanges.companionId, andrea.id),
        ),
      );
    console.log('undone: this pair has no life again');
    process.exit(0);
  }

  console.log('=== 1. seeding her life from the authored persona ===');
  const seeded = await life.ensureSeeded(
    user.id,
    andrea.id,
    andrea.persona?.life ?? [],
  );
  const before = currentAt(seeded, new Date());
  console.log(renderCurrentLife(before));
  console.log(`(version ${seeded.version}, ${before.length} facts)`);

  console.log('\n=== 2. the prompt she is assembled with, before ===');
  const personaBefore = buildPersonaBlock(
    andrea as never,
    before.map((f) => f.detail),
  );
  console.log(personaBefore.split('\n').slice(0, 14).join('\n') + '\n  [...]');

  console.log('\n=== 3. asking the model about an arc ===');
  const raw = await llm()
    .chat(
      '',
      [
        {
          role: 'user',
          content: buildEvaluationPrompt(renderCurrentLife(before)),
        },
      ],
      { temperature: 0.4, max_tokens: 4000, timeoutMs: 420000 },
    )
    .catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      return `<<failed: ${message}>>`;
    });

  const record = (extractJson(raw, 'object') ?? {}) as Record<string, unknown>;
  console.log('  newStatus  :', JSON.stringify(record.newStatus));
  console.log('  reasoning  :', JSON.stringify(record.reasoning));
  console.log('  lifeChanged:', JSON.stringify(record.lifeChanged));

  const proposed =
    record.lifeChanged === true
      ? toProposedChange(record.lifeChange, before.length)
      : null;

  if (!proposed) {
    console.log('\nno life change proposed; nothing to commit');
    process.exit(0);
  }

  console.log('\n=== 4. committing it ===');
  const outcome = await life.apply(
    user.id,
    andrea.id,
    resolveChange(proposed, before, {
      id: `life_${randomUUID()}`,
      at: new Date(),
      source: 'arc',
      sourceId: ARC.id,
      dedupeKey: `${ARC.id}:demo:${new Date().toISOString().slice(0, 10)}`,
      basedOnVersion: seeded.version,
    }),
  );

  console.log('  result:', outcome.ok ? 'committed' : outcome.reason);

  console.log('\n=== 5. her life now ===');
  const after = await life.load(user.id, andrea.id);
  const now = currentAt(after, new Date());
  console.log(renderCurrentLife(now));
  console.log(`(version ${after.version}, ${now.length} facts)`);

  const ended = after.facts.filter((f) => f.endedAt !== null);
  if (ended.length) {
    console.log('\n  no longer true, but not forgotten:');
    for (const f of ended) {
      console.log(`    [${f.endReason}] ${f.detail}`);
    }
  }

  console.log('\n=== 6. the prompt she is assembled with now ===');
  const personaAfter = buildPersonaBlock(
    andrea as never,
    now.map((f) => f.detail),
  );
  console.log(personaAfter.split('\n').slice(0, 14).join('\n') + '\n  [...]');

  process.exit(0);
}

main().catch((err: unknown) => {
  console.error('failed:', err);
  process.exit(1);
});
