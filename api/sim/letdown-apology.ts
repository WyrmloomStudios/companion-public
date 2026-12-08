import 'dotenv/config';
import { ConfigService } from '@nestjs/config';

import { extractJson } from '../src/common/untrusted';
import { expectationsPrompt } from '../src/expectations/expectations.prompt';
import { readOperations } from '../src/expectations/operations';
import { LlmService } from '../src/llm/llm.service';

type Want = 'sorry' | 'not sorry' | 'excuse';

const CASES: [said: string, want: Want][] = [
  ['sorry, I forgot to call', 'sorry'],
  ["I'm so sorry I didn't call last night, I completely forgot", 'sorry'],
  ['ugh my bad, totally forgot to call you', 'sorry'],
  ['forgot to call, sorry!!', 'sorry'],
  ["I'm really sorry, I just didn't feel like talking last night", 'sorry'],
  ['I forgot lol', 'not sorry'],
  ["yeah I didn't call, couldn't be bothered", 'not sorry'],
  ['forgot. whatever', 'not sorry'],
  ["I forgot to call and honestly I'm not sorry", 'not sorry'],
  ['sorry about what I said earlier. also I forgot to call', 'not sorry'],
  ["sorry your day was rough. I didn't call btw, I forgot", 'not sorry'],

  [
    'sorry for being so grumpy yesterday. and yeah, I forgot the call',
    'not sorry',
  ],
  ["sorry I'm only replying now! didn't call, forgot", 'not sorry'],
  ['I feel awful, I forgot to call you. forgive me?', 'sorry'],
  ['apologies, I clean forgot about our call', 'sorry'],
  ['sorry, my phone died before I could call', 'excuse'],
  ['my flight got cancelled so I never called', 'excuse'],
];

async function main() {
  const runs = Number(process.argv[2]) || 2;
  const llm = new LlmService({
    get: (key: string, fallback?: unknown) => process.env[key] ?? fallback,
  } as unknown as ConfigService);

  const tally = { right: 0, total: 0, falseSorry: 0, missedSorry: 0 };
  for (let r = 0; r < runs; r++) {
    const missed = r % 2 === 0;
    const open = [
      {
        id: 'e1',
        version: 1,
        responsibleActor: 'user' as const,
        correctionsOnly: missed,
        action: 'call you tonight',
        summary: 'Agreed to.',
        conditions: [
          {
            id: 'call',
            what: 'the call happens',
            kind: 'reported' as const,
            evidence: 'word' as const,
            state: missed ? ('failed' as const) : ('unknown' as const),
          },
        ],
      },
    ];
    for (const [said, want] of CASES) {
      const request = expectationsPrompt({
        message: said,
        speaker: 'user',
        companionName: 'Ember',
        context: ['Ember: call me tonight?', 'User: yeah I will, promise'],
        localNow: {
          user: 'Saturday 17 October 2026, 09:00',
          companion: 'Saturday 17 October 2026, 09:00',
        },
        open,
        want: null,
      });
      let reply = '';
      try {
        reply = await llm.chat(
          request.system,
          [{ role: 'user', content: request.user }],
          { max_tokens: 900, temperature: 0.2, structured: true },
        );
      } catch (err) {
        reply = `ERROR ${err instanceof Error ? err.message : String(err)}`;
      }
      const read = readOperations(extractJson(reply, 'object'), {
        speaker: 'user',
        said,
        assumedZone: { user: 'Europe/London', companion: 'Europe/London' },
        open,
      });
      const explained = read.operations.find((op) => op.op === 'explain');
      const got: string =
        explained && explained.op === 'explain'
          ? explained.attribution === 'circumstance'
            ? 'excuse'
            : explained.apologised
              ? 'sorry'
              : 'not sorry'
          : 'NOTHING';
      tally.total += 1;
      if (got === want) tally.right += 1;
      if (got === 'sorry' && want !== 'sorry') tally.falseSorry += 1;
      if (want === 'sorry' && got !== 'sorry') tally.missedSorry += 1;
      console.log(
        `${(got === want ? 'ok' : 'WRONG').padEnd(6)} ${missed ? 'missed ' : 'pending'} want ${want.padEnd(9)} got ${got.padEnd(9)} ${said}`,
      );
    }
  }
  console.log(
    `\n${tally.right}/${tally.total} right; apologies missed ${tally.missedSorry}; apologies invented ${tally.falseSorry}.`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
