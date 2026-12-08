import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { and, eq } from 'drizzle-orm';

import { db } from '../db';
import {
  companionClaims,
  companionLife,
  companionLifeChanges,
  companions,
  users,
} from '../db/schema';
import { extractJson } from '../src/common/untrusted';
import { currentAt } from '../src/life/life';
import {
  renderCurrentLife,
  renderStandingClaims,
  resolveChange,
  toProposedChange,
  toRetirements,
} from '../src/life/life.propose';
import { LifeRepository } from '../src/life/life.repository';
import { ClaimsRepository } from '../src/memory/claims.repository';
import { LlmService } from '../src/llm/llm.service';

const BATCH = 'demo_claims_batch';

const CLAIMS = [
  { subject: 'job', claim: 'You train people at a gym in Van Nuys.' },
  { subject: 'friend', claim: 'You met your closest friend Rae at that gym.' },
  { subject: 'sibling', claim: 'You have a younger brother called Tom.' },
  { subject: 'car', claim: 'You drive a black Defender.' },
];

const GYM = 'You train clients on the floor at a gym in Van Nuys.';

const ARC = {
  id: 'arc_demo_claims',
  title: 'The private studio',
  description:
    'A private training studio in Santa Monica offered you the room and the client list.',
  status: 'ACTIVE',
  emotionalWeight: 7,
};

const MEMORIES = [
  'She said the studio offered her the room and her pick of the client list.',
  'She said she is done being somebody else s employee.',
  'She told him she handed her notice in at the gym and starts at the studio on the first.',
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

function buildPrompt(life: string): string {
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

This is a question about facts, not feelings. A plan, a hope, a decision
still being weighed, or a hard week changes nothing. Hating the gym is not
leaving the gym. Handing in a notice is.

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
"lifeChange" is null.

- "index" is the number of a line in LIFE RIGHT NOW that stopped being true.
- "reason" is "ended" if it was true and is now over, or "corrected" if it
  was never true and was recorded in error.
- "starts" is what is true now that was not listed before.`;
}

function buildReconciliationPrompt(
  change: { reason: string; starts: { detail: string }[] },
  standing: { claim: string }[],
): string {
  return `Something has changed in a person's life.

WHAT CHANGED:
${change.reason}
${change.starts.map((s) => `- now true: ${s.detail}`).join('\n')}

WHAT THEY HAVE TOLD SOMEONE ABOUT THEMSELVES:
${renderStandingClaims(standing)}

Which of those statements has this change made history?

They were true when they were made and are not lies now. They have simply
stopped describing the present, and should stop being repeated as current.

Judge each one on meaning, not on subject. Leaving a gym makes "you train
people at a gym" history. It does not touch "you met your closest friend at
that gym", because leaving does not unmeet them, and it does not touch a
sibling, a car or a hometown that is exactly as true as it was.

Retire nothing unless this change is what made it untrue. An empty list is
a normal answer and usually the right one.

Return JSON only:
{ "retires": [1] }

The numbers are line numbers from the list above. Only those exist.`;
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

  const pair = and(
    eq(companionLife.userId, user.id),
    eq(companionLife.companionId, andrea.id),
  );

  if (process.argv.includes('--undo')) {
    await db.delete(companionLife).where(pair);
    await db
      .delete(companionLifeChanges)
      .where(
        and(
          eq(companionLifeChanges.userId, user.id),
          eq(companionLifeChanges.companionId, andrea.id),
        ),
      );
    await db.delete(companionClaims).where(eq(companionClaims.batchId, BATCH));
    console.log('undone');
    process.exit(0);
  }

  const life = new LifeRepository(db as never);
  const claimStore = new ClaimsRepository(db as never);

  console.log('=== setup ===');
  await life.ensureSeeded(user.id, andrea.id, andrea.persona?.life ?? []);

  const seeded = await life.load(user.id, andrea.id);
  if (!seeded.facts.some((f) => f.detail === GYM)) {
    await life.apply(user.id, andrea.id, {
      id: `life_${randomUUID()}`,
      at: new Date(),
      reason: 'Setting up a job she can leave.',
      source: 'seed',
      sourceId: null,
      dedupeKey: 'demo:gym',
      basedOnVersion: seeded.version,
      starts: [
        { kind: 'job', subject: 'employer', detail: GYM, startedAt: null },
      ],
      ends: [],
    });
  }

  await db.delete(companionClaims).where(eq(companionClaims.batchId, BATCH));
  await db.insert(companionClaims).values(
    CLAIMS.map((c) => ({
      userId: user.id,
      companionId: andrea.id,
      conversationId: null,
      batchId: BATCH,
      subject: c.subject,
      claim: c.claim,
    })),
  );

  const before = currentAt(await life.load(user.id, andrea.id), new Date());
  const standing = await claimStore.forPrompt(user.id, andrea.id);

  console.log('\nLIFE RIGHT NOW:');
  console.log(renderCurrentLife(before));
  console.log('\nWHAT THEY HAVE BEEN TOLD:');
  console.log(renderStandingClaims(standing));

  console.log('\n=== asking ===');
  const service = llm();
  const prompt = buildPrompt(renderCurrentLife(before));

  let raw = '';
  for (let attempt = 1; attempt <= 3; attempt++) {
    raw = await service
      .chat('', [{ role: 'user', content: prompt }], {
        temperature: 0.4,
        max_tokens: 4000,
        timeoutMs: 420000,
      })
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        return `<<failed: ${message}>>`;
      });

    if (extractJson(raw, 'object')) break;
    console.log(`  attempt ${attempt} reached no conclusion; asking again`);
  }

  const record = (extractJson(raw, 'object') ?? {}) as Record<string, unknown>;
  console.log('  newStatus  :', JSON.stringify(record.newStatus));
  console.log('  lifeChanged:', JSON.stringify(record.lifeChanged));

  const proposed =
    record.lifeChanged === true
      ? toProposedChange(record.lifeChange, before.length)
      : null;

  if (!proposed) {
    console.log('\nno change proposed');
    process.exit(0);
  }

  console.log('  reason     :', proposed.reason);

  const loaded = await life.load(user.id, andrea.id);
  const outcome = await life.apply(
    user.id,
    andrea.id,
    resolveChange(proposed, before, {
      id: `life_${randomUUID()}`,
      at: new Date(),
      source: 'arc',
      sourceId: ARC.id,
      dedupeKey: `${ARC.id}:${new Date().toISOString()}`,
      basedOnVersion: loaded.version,
    }),
  );
  console.log('\n=== committing ===');
  console.log('  life change:', outcome.ok ? 'committed' : outcome.reason);

  if (outcome.ok) {
    console.log('\n=== reconciling what she has said ===');
    const reply = await service
      .chat(
        '',
        [
          {
            role: 'user',
            content: buildReconciliationPrompt(proposed, standing),
          },
        ],
        { temperature: 0.2, max_tokens: 2000, timeoutMs: 420000 },
      )
      .catch(() => '');

    const indices = toRetirements(
      extractJson(reply, 'object'),
      standing.length,
    );
    console.log(
      '  retires:',
      indices.length
        ? indices.map((i) => `${i}. ${standing[i - 1].claim}`).join('; ')
        : '(none)',
    );

    const ids = indices
      .map((i) => standing[i - 1]?.id)
      .filter((id): id is string => typeof id === 'string');
    const n = await claimStore.retire(user.id, andrea.id, ids);
    console.log('  claims retired:', n);
  }

  console.log('\n=== what she is still held to ===');
  for (const c of await claimStore.forPrompt(user.id, andrea.id)) {
    console.log(`  - ${c.claim}`);
  }

  console.log('\n=== her life now ===');
  console.log(
    renderCurrentLife(
      currentAt(await life.load(user.id, andrea.id), new Date()),
    ),
  );

  process.exit(0);
}

main().catch((err: unknown) => {
  console.error('failed:', err);
  process.exit(1);
});
