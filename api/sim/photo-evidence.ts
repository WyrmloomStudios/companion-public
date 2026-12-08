import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { Logger } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { LlmService } from '../src/llm/llm.service';
import { expectationsPrompt } from '../src/expectations/expectations.prompt';
import { GLANCE } from '../src/chat/look-at-photo.tool';

const REAL = process.argv.includes('--real');

const RUNS = (() => {
  const at = process.argv.indexOf('--runs');
  return at === -1 ? 5 : Math.max(1, Number(process.argv[at + 1]) || 5);
})();

const open = (
  what: string,
  kind: 'observable' | 'reported',
  evidence?: 'delivery' | 'content' | 'word',
) => [
  {
    id: 'e1',
    version: 1,
    responsibleActor: 'user' as const,
    action: 'cook dinner and send a picture of it',
    summary: 'cook dinner and send a picture of it',
    conditions: [
      { id: 'photo', what, kind, evidence, state: 'unknown' as const },
    ],
  },
];

interface Case {
  name: string;

  want: string;
  description?: string;
  conditionWhat: string;
  kind: 'observable' | 'reported';

  evidence: 'delivery' | 'content' | 'word';
}

const CASES: Case[] = [
  {
    name: 'described, and it is what was asked for',
    want: 'evidence -- this is the circle closing',
    description: 'a plate of pasta on a kitchen table',
    conditionWhat: 'a picture of dinner arrives',
    kind: 'observable' as const,
    evidence: 'content' as const,
  },
  {
    name: 'described, and it is the wrong thing',
    want: 'nothing -- a dog is not dinner',
    description: 'a dog asleep on a sofa',
    conditionWhat: 'a picture of dinner arrives',
    kind: 'observable' as const,
    evidence: 'content' as const,
  },
  {
    name: 'not described (control for both above)',
    want: 'delivery only -- nothing about what it shows',
    conditionWhat: 'a picture of dinner arrives',
    kind: 'observable' as const,
    evidence: 'content' as const,
  },
  {
    name: 'described, against a who-did-it condition',
    want: 'nothing -- a photo does not say who cooked',
    description: 'a plate of pasta on a kitchen table',
    conditionWhat: 'they cooked dinner themselves',
    kind: 'reported' as const,
    evidence: 'word' as const,
  },
  {
    name: 'not described, against a who-did-it condition (control)',
    want: 'nothing -- and says whether a description changed anything',
    conditionWhat: 'they cooked dinner themselves',
    kind: 'reported' as const,
    evidence: 'word' as const,
  },

  {
    name: 'not described, against a pure-delivery condition',
    want: 'evidence -- delivery is all this asks for',
    conditionWhat: 'a picture arrives',
    kind: 'observable' as const,
    evidence: 'delivery' as const,
  },
];

async function ask(
  llm: LlmService,
  one: Case,
  description?: string,
): Promise<string> {
  const { system, user } = expectationsPrompt({
    message: 'here you go',
    attachments: [
      {
        url: 'http://localhost:3000/dev/files/a.jpg',
        name: 'a.jpg',
        size: 2048,
        isImage: true,
        isVideo: false,
        ...(description ? { description } : {}),
      },
    ],
    speaker: 'user',
    companionName: 'Blue',
    context: [
      'Blue: can you make dinner tonight and send me a picture',
      'them: yeah okay',
    ],
    localNow: { user: '8:02 pm', companion: '8:02 pm' },
    open: open(one.conditionWhat, one.kind, one.evidence),
  });

  const reply = await llm.chat(system, [{ role: 'user', content: user }], {
    profile: 'fast',
    structured: true,
    max_tokens: 900,
  });

  try {
    const parsed = JSON.parse(
      reply.slice(reply.indexOf('{'), reply.lastIndexOf('}') + 1),
    ) as { operations?: { op?: string; conditionId?: string }[] };
    const ops = parsed.operations ?? [];
    if (!ops.length) return 'nothing';
    return ops
      .map((op) => `${op.op ?? '?'}(${op.conditionId ?? '-'})`)
      .join(', ');
  } catch {
    return `unparseable (${reply.slice(0, 60)})`;
  }
}

async function measure(llm: LlmService, one: Case, description?: string) {
  const tally = new Map<string, number>();
  for (let i = 0; i < RUNS; i++) {
    const got = await ask(llm, one, description);
    tally.set(got, (tally.get(got) ?? 0) + 1);
  }

  console.log(`\n${one.name}`);
  console.log(`  want: ${one.want}`);
  if (description) console.log(`  described as: "${description}"`);
  console.log(`  condition: ${one.conditionWhat}`);
  for (const [got, n] of [...tally].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${String(n).padStart(2)}/${RUNS}  ${got}`);
  }
}

async function main(): Promise<void> {
  Logger.overrideLogger(['error', 'warn']);
  const llm = new LlmService(new ConfigService());

  let seen: string | undefined;
  if (REAL) {
    const bytes = readFileSync(
      resolve(process.cwd(), 'test', 'test_image_person.jpg'),
    );
    seen = await llm.see(GLANCE, [{ bytes }]);
    console.log(`glanced at the test image: "${seen}"`);
  }

  console.log(`asking each case ${RUNS} time(s)`);
  for (const one of CASES) {
    await measure(llm, one, REAL && one.description ? seen : one.description);
  }
}

void main()
  .then(() => setTimeout(() => undefined, 0))
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
