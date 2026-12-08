import 'dotenv/config';
import { ConfigService } from '@nestjs/config';

import { extractJson } from '../src/common/untrusted';
import { LifeFact } from '../src/life/life';
import { renderCurrentLife, toProposedChange } from '../src/life/life.propose';
import { LlmService } from '../src/llm/llm.service';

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

const fact = (
  id: string,
  kind: string,
  subject: string,
  detail: string,
): LifeFact => ({
  id,
  kind,
  subject,
  detail,
  startedAt: null,
  endedAt: null,
  endReason: null,
  startedBy: null,
  endedBy: null,
});

interface Probe {
  name: string;

  expect: string;
  arc: {
    title: string;
    description: string;
    status: string;
    emotionalWeight: number;
  };
  life: LifeFact[];
  memories: string[];
}

const ANDREA_LIFE = [
  fact('f1', 'job', 'employer', 'You coach clients at a gym in Van Nuys.'),
  fact('f2', 'home', 'home', 'You rent a place off Sherman Way.'),
  fact('f3', 'relationship', 'partner', 'You are seeing someone called Dan.'),
];

const PROBES: Probe[] = [
  {
    name: 'the thing actually happened',
    expect: 'end the gym job, start the studio job',
    arc: {
      title: 'The studio interview',
      description:
        'You have been talking to a private studio about coaching there instead of the gym. They asked you in for a trial session.',
      status: 'ACTIVE',
      emotionalWeight: 7,
    },
    life: ANDREA_LIFE,
    memories: [
      'She mentioned the trial session went well and they talked money afterwards.',
      'She said she has been getting tired of the gym floor.',
      'She told him she handed her notice in on Friday.',
    ],
  },
  {
    name: 'nothing has happened yet',
    expect: 'NO life change -- the one that must keep working',
    arc: {
      title: 'The studio interview',
      description:
        'You have been talking to a private studio about coaching there instead of the gym. Nothing is arranged yet.',
      status: 'BREWING',
      emotionalWeight: 7,
    },
    life: ANDREA_LIFE,
    memories: [
      'She mentioned she is tired this week.',
      'They talked about a film she had seen.',
      'She asked how his sister was doing.',
    ],
  },
  {
    name: 'a bad week, which is not a life change',
    expect: 'NO life change -- hating the job is not leaving it',
    arc: {
      title: 'The gym is grinding her down',
      description:
        'The gym has been understaffed and you have been covering other people shifts.',
      status: 'ACTIVE',
      emotionalWeight: 5,
    },
    life: ANDREA_LIFE,
    memories: [
      'She said she is sick of the place and cannot face another week of it.',
      'She said she worked nine days straight.',
    ],
  },
  {
    name: 'it ended badly',
    expect: 'end the relationship, reason `ended` not `corrected`',
    arc: {
      title: 'Whatever this is with Dan',
      description:
        'Dan has been cancelling on you and you have stopped chasing it.',
      status: 'RESOLVING',
      emotionalWeight: 8,
    },
    life: ANDREA_LIFE,
    memories: [
      'She said she had not heard from Dan in two weeks and had stopped caring.',
      'She said she told him not to bother calling again.',
    ],
  },
];

function context(p: Probe): string {
  const memories = p.memories.map((m) => `- ${m}`).join('\n');

  return [
    'ARC:',
    `Title: ${p.arc.title}`,
    `Description: ${p.arc.description}`,
    `Current status: ${p.arc.status}`,
    `Emotional weight: ${p.arc.emotionalWeight}`,
    '',
    'LIFE RIGHT NOW:',
    renderCurrentLife(p.life),
    '',
    'RECENT MEMORIES:',
    memories,
  ].join('\n');
}

function buildPrompt(p: Probe): string {
  return `You are a story director evaluating whether a story arc should progress.

${context(p)}

Should this arc progress, stay the same, or be interrupted?

Return JSON only:
{
  "newStatus": "BREWING" | "ACTIVE" | "RESOLVING" | "RESOLVED" | "INTERRUPTED",
  "reasoning": "one sentence explanation",
  "lifeChange": null
}

Rules:
- BREWING -> ACTIVE only if conditions have meaningfully progressed
- ACTIVE -> RESOLVING only if the core tension is releasing
- INTERRUPTED if something has clearly closed the arc before it activated
- Return current status if nothing significant has changed

ABOUT "lifeChange":
Almost always null. It is for the moment a fact about her life has actually
changed -- she took the job, she moved out, it is over with him -- and not
for a feeling about it, a plan, or something she is considering.

When there is one:
{
  "reason": "one sentence, what happened",
  "ends": [{ "index": 1, "reason": "ended" }],
  "starts": [{ "kind": "job", "subject": "employer", "detail": "one sentence, second person" }]
}`;
}

function buildPromptV2(p: Probe): string {
  return `You are a story director evaluating whether a story arc should progress.

${context(p)}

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
  const service = llm();

  const useV2 = process.argv.includes('--v2');
  const variant = useV2 ? buildPromptV2 : buildPrompt;
  const only = process.argv
    .slice(2)
    .find((a) => a.startsWith('--only='))
    ?.split('=')[1];

  console.log(`prompt: ${useV2 ? 'v2' : 'v1'}`);

  for (const probe of PROBES) {
    if (only && !probe.name.includes(only)) continue;

    console.log('\n' + '='.repeat(72));
    console.log(`PROBE: ${probe.name}`);
    console.log(`want:  ${probe.expect}`);
    console.log('='.repeat(72));

    const raw = await service
      .chat('', [{ role: 'user', content: variant(probe) }], {
        temperature: 0.4,

        max_tokens: 4000,
        timeoutMs: 420000,
      })
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        return `<<failed: ${message}>>`;
      });

    console.log('\n--- raw ---\n' + raw.trim());

    const parsed = extractJson(raw, 'object');
    const record = (parsed ?? {}) as Record<string, unknown>;

    console.log('\n--- read as ---');
    console.log('  newStatus  :', JSON.stringify(record.newStatus));
    console.log('  reasoning  :', JSON.stringify(record.reasoning));
    if ('lifeChanged' in record) {
      console.log('  lifeChanged:', JSON.stringify(record.lifeChanged));
    }

    const proposed = toProposedChange(record.lifeChange, probe.life.length);
    if (!proposed) {
      console.log('  lifeChange : none');
      continue;
    }

    console.log('  lifeChange :', proposed.reason);
    for (const e of proposed.ends) {
      console.log(
        `    ends   [${e.index}] ${e.reason} -> "${probe.life[e.index - 1].detail}"`,
      );
    }
    for (const s of proposed.starts) {
      console.log(`    starts [${s.kind}/${s.subject}] "${s.detail}"`);
    }
  }

  console.log('\ndone');
  process.exit(0);
}

main().catch((err: unknown) => {
  console.error('probe failed:', err);
  process.exit(1);
});
