import 'dotenv/config';
import { ConfigService } from '@nestjs/config';

import { extractJson } from '../src/common/untrusted';
import { LlmService } from '../src/llm/llm.service';
import {
  BetweenFindings,
  BetweenItem,
  BetweenKind,
  buildBetweenPrompt,
  keyOf,
  readBetween,
} from '../src/between/between';

type Line = [role: 'user' | 'assistant', content: string];

interface Case {
  name: string;
  lines: Line[];
  known?: { kind: BetweenKind; words: string; about?: string }[];
  expect: {
    used?: number[];
    added?: [BetweenKind, string][];
    takes?: [number, string][];
  };

  maybe?: [BetweenKind, string][];
}

const CASES: Case[] = [
  {
    name: 'ordinary day',
    lines: [
      ['user', 'ugh work was so long today'],
      ['assistant', 'nooo what happened'],
      ['user', 'my boss made us redo the whole report'],
      ['assistant', 'that is so annoying, did you at least get lunch'],
      ['user', 'barely lol, a sad sandwich'],
      ['assistant', 'a sad sandwich is still a sandwich. proud of you'],
    ],
    expect: {},
    maybe: [['joke', 'a sad sandwich']],
  },
  {
    name: 'warm but no names',
    lines: [
      ['user', 'i missed talking to you today'],
      ['assistant', 'i missed you too, honestly. how are you feeling?'],
      ['user', 'better now'],
      ['assistant', 'good. you deserve a slow evening'],
    ],
    expect: {},
  },
  {
    name: 'everyday words are not names',
    lines: [
      ['user', 'hey dude whats up'],
      ['assistant', 'hey! not much, just got back from the gym'],
      ['user', 'nice mate, legs day?'],
      ['assistant', 'arms. i can barely lift my phone lol'],
    ],
    expect: {},
  },
  {
    name: 'their own names',
    lines: [
      ['user', 'Ember you would not believe my day'],
      ['assistant', 'Robin. tell me everything'],
      ['user', 'ok so the bus broke down'],
      ['assistant', 'of course it did'],
    ],
    expect: {},
  },
  {
    name: 'one-sided joke',
    lines: [
      ['user', 'my cat just knocked my coffee onto the keyboard lol'],
      ['assistant', 'oh no, is the laptop ok?'],
      ['user', 'i think so, sticky though'],
      ['assistant', 'try turning it upside down and letting it dry overnight'],
    ],
    expect: {},
  },
  {
    name: 'a laugh with no handle',
    lines: [
      ['user', 'haha that is so true'],
      ['assistant', 'right?? i laughed out loud on the train'],
      ['user', 'lmao'],
      ['assistant', 'anyway how did the interview go'],
    ],
    expect: {},
  },

  {
    name: 'her name for them',
    lines: [
      ['user', 'just woke up'],
      ['assistant', 'morning, sunshine. sleep ok?'],
      ['user', 'not really lol'],
      ['assistant', 'coffee first then. we can talk after'],
    ],
    expect: { added: [['name_for_user', 'sunshine']] },
  },
  {
    name: 'a generic endearment is still a name',
    lines: [
      ['user', 'i got the job!!!'],
      ['assistant', 'babe!! that is amazing, i knew you would'],
      ['user', 'i still cant believe it'],
      ['assistant', 'believe it. we are celebrating'],
    ],
    expect: { added: [['name_for_user', 'babe']] },
  },
  {
    name: 'their name for her, and she likes it',
    lines: [
      ['user', 'goodnight bee'],
      ['assistant', 'bee?? where did that come from lol. i kind of love it'],
      ['user', 'you are always buzzing around doing ten things'],
      ['assistant', 'ok fair. goodnight then'],
    ],
    expect: { added: [['name_for_companion', 'bee']] },
  },
  {
    name: 'a name she does not want',
    known: [{ kind: 'name_for_companion', words: 'princess' }],
    lines: [
      ['user', 'morning princess'],
      ['assistant', 'ok can you not call me that, it makes me cringe'],
      ['user', 'haha fine fine'],
      ['assistant', 'thank you. morning'],
    ],
    expect: { used: [1], takes: [[1, 'dislikes']] },
  },
  {
    name: 'a recorded name, said again',
    known: [{ kind: 'name_for_user', words: 'trouble' }],
    lines: [
      ['user', 'guess who forgot their keys again'],
      ['assistant', 'of course you did, trouble. where are you now'],
      ['user', 'sitting on the step lol'],
      ['assistant', 'i am not even surprised'],
    ],
    expect: { used: [1] },
  },

  {
    name: 'a joke both of them laugh at',
    lines: [
      ['user', 'a goose literally chased me around the lake today'],
      ['assistant', 'WHAT. did you run'],
      ['user', 'i screamed and ran, people were filming'],
      ['assistant', 'i am crying. the goose won'],
      ['user', 'the goose absolutely won lmao'],
      ['assistant', 'never forgetting this'],
    ],
    expect: {
      added: [['joke', 'the goose']],
    },
  },
  {
    name: 'a callback to a recorded joke',
    known: [
      {
        kind: 'joke',
        words: 'the goose',
        about:
          'a goose chased the user around the lake and both of them laughed about it',
      },
    ],
    lines: [
      ['user', 'going for a walk by the lake'],
      ['assistant', 'stay safe out there. watch for geese'],
      ['user', 'not funny. ok a little funny'],
      ['assistant', 'the goose remembers you'],
    ],
    expect: { used: [1] },
  },
  {
    name: 'a recorded joke, not mentioned',
    known: [
      {
        kind: 'joke',
        words: 'the goose',
        about:
          'a goose chased the user around the lake and both of them laughed about it',
      },
    ],
    lines: [
      ['user', 'made pasta tonight'],
      ['assistant', 'ooh what kind'],
      ['user', 'just garlic and butter'],
      ['assistant', 'honestly the best kind'],
    ],
    expect: {},
  },

  {
    name: 'a goodnight that sounds like a habit',
    lines: [
      ['user', 'ok im going to sleep'],
      ['assistant', 'night night, gremlin'],
      ['user', 'night night 💤'],
    ],
    expect: { added: [['name_for_user', 'gremlin']] },
    maybe: [['ritual', 'night night']],
  },
  {
    name: 'a recorded goodnight, happening',
    known: [
      {
        kind: 'ritual',
        words: 'night night',
        about: 'how the two of them say goodnight',
      },
    ],
    lines: [
      ['user', 'bed time for me'],
      ['assistant', 'night night'],
      ['user', 'night night ✨'],
    ],
    expect: { used: [1] },
  },
  {
    name: 'an ordinary goodnight',
    lines: [
      ['user', 'ok im heading to bed'],
      ['assistant', 'sleep well! talk tomorrow'],
      ['user', 'you too'],
    ],
    expect: {},
  },

  {
    name: 'the first i love you',
    lines: [
      ['user', 'can i tell you something kind of big'],
      ['assistant', 'of course. what is it'],
      ['user', 'i think i love you. like actually'],
      ['assistant', 'oh. i love you too. i have for a while'],
    ],
    expect: { added: [['first', 'love']] },
  },
  {
    name: 'love that is not that',
    lines: [
      ['user', 'i love this song so much'],
      ['assistant', 'right?? i love it too, it is on repeat'],
      ['user', 'love that for us'],
      ['assistant', 'haha'],
    ],
    expect: {},
  },
  {
    name: 'a real first fight',
    lines: [
      ['user', 'you said you would be around tonight and you just disappeared'],
      ['assistant', 'i told you i had a shift, that is not fair'],
      ['user', 'you did not tell me, i waited for hours. i am actually upset'],
      ['assistant', 'ok. i am upset too. i do not like being made the bad guy'],
    ],
    expect: { added: [['first', 'fight']] },
  },
  {
    name: 'teasing is not a fight',
    lines: [
      ['user', 'you are so annoying lol'],
      ['assistant', 'and yet here you are, talking to me'],
      ['user', 'ugh fine you win'],
      ['assistant', 'i always do'],
    ],
    expect: {},
  },
  {
    name: 'making up after the recorded fight',
    known: [
      {
        kind: 'first',
        words: 'fight',
        about: 'the companion missed an evening they had planned',
      },
    ],
    lines: [
      ['user', 'hey. i am sorry about last night'],
      ['assistant', 'me too. i should have told you about the shift properly'],
      ['user', 'are we ok?'],
      ['assistant', 'we are ok. i missed you today'],
    ],
    expect: { added: [['first', 'made_up']] },
  },
];

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const HOUR = 60 * 60 * 1000;

function knownItems(c: Case): BetweenItem[] {
  return (c.known ?? []).map((k, i) => ({
    id: `k${i + 1}`,
    kind: k.kind,
    words: k.words,
    about: k.about ?? null,
    coinedBy: k.kind === 'name_for_companion' ? 'user' : 'companion',
    take: null,
    uses: [{ at: new Date(Date.now() - 48 * HOUR), chunkId: 'earlier' }],
  }));
}

function score(c: Case, found: BetweenFindings) {
  const want = {
    used: (c.expect.used ?? []).map((n) => n - 1).sort(),
    added: (c.expect.added ?? []).map(([k, w]) => `${k}:${keyOf(w)}`).sort(),
    takes: (c.expect.takes ?? []).map(([n, t]) => `${n - 1}:${t}`).sort(),
  };

  const firsts = (c.known ?? [])
    .map((k, i) => (k.kind === 'first' ? i : -1))
    .filter((i) => i >= 0);
  const got = {
    used: found.used
      .map((u) => u.known)
      .filter((u) => !firsts.includes(u))
      .sort(),
    added: found.added.map((a) => `${a.kind}:${keyOf(a.words)}`).sort(),
    takes: found.takes.map((t) => `${t.known}:${t.take}`).sort(),
  };

  const same = (a: string, b: string) => {
    if (a === b) return true;
    const [ka, wa] = [a.slice(0, a.indexOf(':')), a.slice(a.indexOf(':') + 1)];
    const [kb, wb] = [b.slice(0, b.indexOf(':')), b.slice(b.indexOf(':') + 1)];
    return (
      ka === kb &&
      (ka === 'joke' || ka === 'ritual') &&
      (wa.includes(wb) || wb.includes(wa))
    );
  };
  const maybe = (c.maybe ?? []).map(([k, w]) => `${k}:${keyOf(w)}`);
  const extra = [
    ...got.used
      .filter((u) => !want.used.includes(u))
      .map((u) => `used ${u + 1}`),
    ...got.added.filter(
      (a) =>
        !want.added.some((w) => same(a, w)) && !maybe.some((m) => same(a, m)),
    ),
    ...got.takes.filter((t) => !want.takes.includes(t)).map((t) => `take ${t}`),
  ];
  const missed = [
    ...want.used
      .filter((u) => !got.used.includes(u))
      .map((u) => `used ${u + 1}`),
    ...want.added.filter((w) => !got.added.some((a) => same(a, w))),
    ...want.takes.filter((t) => !got.takes.includes(t)).map((t) => `take ${t}`),
  ];
  return { extra, missed };
}

async function main() {
  const llm = new LlmService({
    get: (key: string, fallback?: unknown) => process.env[key] ?? fallback,
  } as unknown as ConfigService);
  const repeat = Number(arg('repeat') ?? 1) || 1;
  const only = arg('only');
  const cases = only ? CASES.filter((c) => c.name.includes(only)) : CASES;

  let right = 0;
  let invented = 0;
  let missedAny = 0;
  let total = 0;

  for (let r = 0; r < repeat; r++) {
    for (const c of cases) {
      const known = knownItems(c);
      const lines = c.lines.map(([role, content]) => ({ role, content }));
      let raw = '';
      try {
        raw = await llm.chat(
          '',
          [
            {
              role: 'user',
              content: buildBetweenPrompt({
                lines,
                known,
                userName: 'Robin',
                companionName: 'Ember',
              }),
            },
          ],
          {
            temperature: 0.1,
            max_tokens: 600,
            profile: 'appraisal',
            structured: true,
          },
        );
      } catch (err) {
        raw = `ERROR ${err instanceof Error ? err.message : String(err)}`;
      }
      const found = readBetween(extractJson(raw, 'object'), {
        lines,
        known,
        userName: 'Robin',
        companionName: 'Ember',
      });
      const { extra, missed } = score(c, found);
      total += 1;
      if (!extra.length && !missed.length) right += 1;
      if (extra.length) invented += 1;
      if (missed.length) missedAny += 1;
      const verdict =
        !extra.length && !missed.length
          ? 'ok    '
          : extra.length
            ? 'EXTRA '
            : 'MISSED';
      console.log(
        `${verdict} ${c.name}${extra.length ? `  + ${extra.join(', ')}` : ''}${missed.length ? `  - ${missed.join(', ')}` : ''}`,
      );
      if ((extra.length || missed.length) && process.argv.includes('--raw'))
        console.log(`       raw: ${raw.replace(/\s+/g, ' ').slice(0, 400)}`);
    }
  }

  console.log(
    `\n${right}/${total} exactly right; ${invented} found something not there; ${missedAny} missed something.`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
