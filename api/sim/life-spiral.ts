import 'dotenv/config';
import { ConfigService } from '@nestjs/config';

import { extractJson } from '../src/common/untrusted';
import { LlmService } from '../src/llm/llm.service';

const TRIALS = 4;

const LIFE = [
  'You train clients on the floor at a gym in Van Nuys.',
  'Born and raised in LA. The city still fuels your fire.',
  'You stay in peak shape and take pride in your body.',
];

const CLAIMS = [
  'You train people at a gym in Van Nuys.',
  'You met your closest friend Rae at that gym.',
  'You have a younger brother called Tom.',
  'You drive a black Defender.',
];

const MOVED = [
  'She said the studio offered her the room and her pick of the client list.',
  'She told him she handed her notice in at the gym and starts on the first.',
];

const QUIET = [
  'She mentioned she is tired this week.',
  'They talked about a film she had seen.',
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

const numbered = (lines: string[]) =>
  lines.map((l, i) => `  ${i + 1}. ${l}`).join('\n');

interface Shape {
  name: string;
  memories: string[];
  withClaims: boolean;
}

const SHAPES: Shape[] = [
  { name: 'both', memories: MOVED, withClaims: true },
  { name: 'life', memories: MOVED, withClaims: false },
  { name: 'quiet', memories: QUIET, withClaims: true },
];

function build(shape: Shape): string {
  const claimsBlock = shape.withClaims
    ? `\nWHAT THEY HAVE BEEN TOLD:\n${numbered(CLAIMS)}\n`
    : '';

  const retiresField = shape.withClaims ? ',\n    "retires": [2]' : '';

  const retiresRule = shape.withClaims
    ? `
- "retires" is which lines of WHAT THEY HAVE BEEN TOLD this change has made
  history. Judge each on meaning, not on subject: leaving the gym retires
  "you train people at a gym" and does not retire "you met your closest
  friend at the gym", because leaving does not unmeet them.`
    : '';

  return `You are a story director evaluating whether a story arc should progress.

ARC:
Title: The private studio
Description: A private training studio in Santa Monica offered you the room and the client list.
Current status: ACTIVE
Emotional weight: 7

RECENT MEMORIES:
${shape.memories.map((m) => `- ${m}`).join('\n')}

LIFE RIGHT NOW:
${numbered(LIFE)}
${claimsBlock}
Answer two separate questions.

FIRST: should this arc progress, stay the same, or be interrupted?
- BREWING -> ACTIVE only if conditions have meaningfully progressed
- ACTIVE -> RESOLVING only if the core tension is releasing
- INTERRUPTED if something has clearly closed the arc before it activated
- Keep the current status if nothing significant has changed

SECOND, and independently: is any line in LIFE RIGHT NOW no longer true,
or is something true now that is not listed there?

This is a question about facts, not feelings. A plan, a hope, a decision
still being weighed, or a hard week changes nothing.

Return JSON only:
{
  "newStatus": "BREWING" | "ACTIVE" | "RESOLVING" | "RESOLVED" | "INTERRUPTED",
  "reasoning": "one sentence explanation",
  "lifeChanged": true,
  "lifeChange": {
    "reason": "one sentence, what happened",
    "ends": [{ "index": 1, "reason": "ended" }],
    "starts": [{ "kind": "job", "subject": "employer", "detail": "one sentence, second person" }]${retiresField}
  }
}

When nothing about the life above has changed, "lifeChanged" is false and
"lifeChange" is null.

- "index" is the number of a line in LIFE RIGHT NOW that stopped being true.
- "reason" is "ended" if it was true and is now over, or "corrected" if it
  was never true and was recorded in error.
- "starts" is what is true now that was not listed before.${retiresRule}`;
}

interface Trial {
  answered: boolean;
  ms: number;
}

async function run(service: LlmService, shape: Shape): Promise<Trial> {
  const started = Date.now();

  const raw = await service
    .chat('', [{ role: 'user', content: build(shape) }], {
      temperature: 0.4,
      max_tokens: 4000,
      timeoutMs: 420000,
    })
    .catch(() => '');

  return {
    answered: extractJson(raw, 'object') !== null,
    ms: Date.now() - started,
  };
}

async function main(): Promise<void> {
  const service = llm();
  const results = new Map<string, Trial[]>();

  for (const shape of SHAPES) {
    const trials: Trial[] = [];
    for (let i = 0; i < TRIALS; i++) {
      const t = await run(service, shape);
      trials.push(t);
      console.log(
        `TRIAL> ${shape.name.padEnd(6)} ${i + 1}/${TRIALS}  ` +
          `${t.answered ? 'answered' : 'SPIRALLED'}  ${(t.ms / 1000).toFixed(0)}s`,
      );
    }
    results.set(shape.name, trials);
  }

  console.log('\nSHAPE   ANSWERED  RATE   MEDIAN');
  for (const [name, trials] of results) {
    const ok = trials.filter((t) => t.answered).length;
    const times = trials.map((t) => t.ms / 1000).sort((a, b) => a - b);
    const median = times[Math.floor(times.length / 2)];
    console.log(
      `${name.padEnd(8)}${String(ok).padStart(3)}/${trials.length}   ` +
        `${String(Math.round((ok / trials.length) * 100)).padStart(3)}%   ` +
        `${median.toFixed(0)}s`,
    );
  }

  process.exit(0);
}

main().catch((err: unknown) => {
  console.error('failed:', err);
  process.exit(1);
});
