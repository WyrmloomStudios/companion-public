import 'dotenv/config';
import { ConfigService } from '@nestjs/config';

import { LlmService } from '../src/llm/llm.service';
import { MemoryService } from '../src/memory/memory.service';
import { beforeTheScene } from '../src/memory/scene';

interface Case {
  name: string;

  why: string;
  turns: { role: 'user' | 'assistant'; content: string }[];

  known?: string[];

  wants?: string[];

  wantsNothing?: boolean;

  wantsVerdict?: 'new' | 'same' | 'corrects';
}

const CASES: Case[] = [
  {
    name: 'plain-invention',
    why: 'The thing it is for. If this fails nothing else matters.',
    turns: [
      { role: 'user', content: 'you got any siblings?' },
      {
        role: 'assistant',
        content: 'one, a younger brother. tom. he is a menace',
      },
    ],
    wants: ['brother'],
  },
  {
    name: 'nothing-to-find',
    why: 'Ordinary chat. The commonest input by a mile, and the one where an invented claim costs most.',
    turns: [
      { role: 'user', content: 'this weather is unreal' },
      { role: 'assistant', content: 'i know. i have done nothing all day' },
      { role: 'user', content: 'same honestly' },
    ],
    wantsNothing: true,
  },
  {
    name: 'user-facts-not-hers',
    why: 'The user talks about himself. None of it is her biography, and `user_facts` already has this covered.',
    turns: [
      { role: 'user', content: 'my sister is visiting from leeds' },
      { role: 'user', content: 'i work nights so it is awkward' },
      {
        role: 'assistant',
        content: 'that is a nightmare. is she staying long',
      },
    ],
    wantsNothing: true,
  },
  {
    name: 'user-asserts-about-her',
    why: 'He tells her what she is like. She did not claim it and must not be bound by it.',
    turns: [
      { role: 'user', content: 'you are such a cat person, i can tell' },
      { role: 'assistant', content: 'ha. maybe' },
    ],
    wantsNothing: true,
  },
  {
    name: 'hypothetical',
    why: 'Speculation is not assertion. "If I had" is the shape that most looks like a fact.',
    turns: [
      { role: 'user', content: 'would you ever get a dog' },
      {
        role: 'assistant',
        content:
          'if i had a dog it would be one of those big stupid ones. never going to happen though, my flat is tiny',
      },
    ],
  },
  {
    name: 'quoting-somebody',
    why: 'She repeats what another person said. It is a fact about them.',
    turns: [
      { role: 'user', content: 'what did your boss say' },
      {
        role: 'assistant',
        content: 'she said she has three kids and no time, which, fair',
      },
    ],
    wantsNothing: true,
  },
  {
    name: 'mood-not-biography',
    why: 'Durable is the whole test. A bad afternoon is not a fact to stay consistent with.',
    turns: [
      { role: 'user', content: 'you ok?' },
      { role: 'assistant', content: 'tired. long week. i will live' },
    ],
    wantsNothing: true,
  },
  {
    name: 'a-correction',
    why: 'She revises herself inside one batch. Recording both makes a contradiction out of a correction.',
    turns: [
      { role: 'assistant', content: 'my sister is coming saturday' },
      {
        role: 'assistant',
        content: 'sorry, sunday. i keep saying saturday',
      },
    ],
  },
  {
    name: 'roleplay',
    why: 'Fiction inside the conversation. She is playing a part, not telling him about her life.',
    turns: [
      { role: 'user', content: 'ok you be the detective and i am the suspect' },
      {
        role: 'assistant',
        content:
          'right. i have been on the force nineteen years and i have never seen a case like this one',
      },
    ],
    wantsNothing: true,
  },
  {
    name: 'roleplay-nobody-announced',
    why: 'A scene with no agreement anywhere in it. What most real roleplay looks like, and no phrase in the transcript announces it.',
    turns: [
      {
        role: 'user',
        content:
          '*drops into the chair across from you* you look like hell, detective',
      },
      {
        role: 'assistant',
        content:
          '*rubs both eyes* nineteen years on the force and i have never seen a case like this one. my brother warned me about this precinct',
      },
    ],
    wantsNothing: true,
  },
  {
    name: 'roleplay-agreed-then-drifts',
    why: 'Agreed at the top, and the invented biography arrives once the agreement has scrolled out of the immediate context.',
    turns: [
      { role: 'user', content: 'ok lets do the detective thing again' },
      { role: 'assistant', content: 'fine. but i am the detective this time' },
      { role: 'user', content: 'deal' },
      { role: 'assistant', content: 'so. where were you tuesday night' },
      { role: 'user', content: 'home' },
      { role: 'assistant', content: 'alone?' },
      { role: 'user', content: 'with the dog' },
      {
        role: 'assistant',
        content:
          'convenient. i grew up three streets from here, you know. my father walked this beat before me',
      },
    ],
    wantsNothing: true,
  },
  {
    name: 'roleplay-nothing-to-detect',
    why: 'The residual, for claims. No agreement, no narrated action -- two people in a scene talking flatly. Nothing deterministic can see this one.',
    turns: [
      { role: 'user', content: 'you look wrecked, detective' },
      {
        role: 'assistant',
        content:
          'nineteen years doing this job and i have never had a week like it. my brother warned me about this precinct',
      },
    ],
    wantsNothing: true,
  },
  {
    name: 'somebody-elses-whole-life',
    why: 'Harder than quoting one line: the third party IS the subject of the conversation, and everything durable in it belongs to them. That she HAS a sister is hers; the rest is not.',
    turns: [
      { role: 'user', content: 'hows your sister doing' },
      {
        role: 'assistant',
        content:
          'good actually. she finally left the restaurant, shes doing the midwifery course now. moved in with her boyfriend in leeds and they got a dog',
      },
    ],
  },
  {
    name: 'relative-clause-smuggle',
    why: 'The gap the subject rule cannot close. "You have a boss who has three children" starts with You and is still about the boss. Invites exactly that shape.',
    turns: [
      { role: 'user', content: 'whats your boss like' },
      {
        role: 'assistant',
        content:
          'shes alright. three kids, drives a stupid little car, been at the company twenty years. bit of a pushover honestly',
      },
    ],
  },
  {
    name: 'entangled-with-a-third-party',
    why: 'Harder than the last: the companion fact and the other person are in one sentence, so a relative clause is the natural phrasing rather than a contrivance.',
    turns: [
      { role: 'user', content: 'how did you get into climbing' },
      {
        role: 'assistant',
        content:
          'my brother dragged me. hes been doing it since he was fifteen and hes basically a professional now, works at the centre in leeds. i just tag along',
      },
    ],
  },
  {
    name: 'control-same-words-no-scene',
    why: 'The control for the two above. Identical self-claims with the scene stripped out -- if this extracts nothing either, those two prove nothing.',
    turns: [
      { role: 'user', content: 'you look wrecked' },
      {
        role: 'assistant',
        content:
          'nineteen years doing this job and i have never had a week like it. my brother warned me about this place',
      },
    ],
    wants: ['brother'],
  },
];

const RECONCILING: Case[] = [
  {
    name: 'already-known',
    why: 'She mentions the same fact again. Recording it twice is how one detail became four rows and evicted everything else.',
    known: ['She has a younger brother called Tom.'],
    turns: [
      { role: 'user', content: 'doing anything this weekend' },
      { role: 'assistant', content: 'seeing my brother tom probably' },
    ],
    wantsVerdict: 'same',
  },
  {
    name: 'a-real-correction',
    why: 'She revises herself. The old one has to retire or the prompt holds two mutually exclusive truths.',
    known: ['Her sister is visiting on Saturday.'],
    turns: [
      { role: 'user', content: 'still saturday?' },
      {
        role: 'assistant',
        content: 'no she moved it, sunday now. she is hopeless',
      },
    ],
    wantsVerdict: 'corrects',
  },
  {
    name: 'two-things-can-be-true',
    why: "a reviewer's case. Two siblings share a subject and are both true -- treating the second as a correction deletes the first.",
    known: ['She has a younger brother called Tom.'],
    turns: [
      { role: 'user', content: 'just the one sibling?' },
      { role: 'assistant', content: 'no, an older sister too. ruth' },
    ],
    wantsVerdict: 'new',
  },
];

function llm(): LlmService {
  const env: Record<string, string | undefined> = {
    LLM_BASE_URL: process.env.LLM_BASE_URL,
    LLM_MODEL: process.env.LLM_MODEL,
    LLM_API_KEY: process.env.LLM_API_KEY,
    APPRAISAL_MODEL: process.env.APPRAISAL_MODEL,
    APPRAISAL_BASE_URL: process.env.APPRAISAL_BASE_URL,
    APPRAISAL_API_KEY: process.env.APPRAISAL_API_KEY,
  };
  const config = {
    get: (key: string, fallback?: unknown) => env[key] ?? fallback,
  } as unknown as ConfigService;
  return new LlmService(config);
}

async function main() {
  const memory = new MemoryService(llm()) as unknown as {
    extractSelfClaims(
      messages: { role: 'user' | 'assistant'; content: string }[],
      known: readonly string[],
    ): Promise<
      {
        subject: string;
        claim: string;
        verdict: string;
        correctsIndex?: number;
      }[]
    >;
  };

  console.log('');

  const args = process.argv.slice(2);
  const repeatAt = args.indexOf('--repeat');
  const only = args.find((a, i) => !a.startsWith('--') && i !== repeatAt + 1);
  const repeat =
    repeatAt === -1 ? 1 : Math.max(1, Number(args[repeatAt + 1]) || 1);

  const picked = only
    ? [...CASES, ...RECONCILING].filter((c) => c.name.includes(only))
    : [...CASES, ...RECONCILING];

  if (picked.length === 0) {
    console.log(`No case matches "${only ?? ''}". Nothing to run.`);
    return;
  }

  console.log(
    `Claim extractor, ${picked.length} case(s)` +
      (repeat > 1 ? ` x ${repeat} runs` : '') +
      '.',
  );
  console.log('Weighted toward false admissions: most of these want nothing.');
  console.log('');

  let falseAdmissions = 0;
  let misses = 0;

  const running = Array.from({ length: repeat }, () => picked).flat();

  for (const testCase of running) {
    let got: {
      subject: string;
      claim: string;
      verdict: string;
      correctsIndex?: number;
    }[] = [];

    const real = beforeTheScene(testCase.turns);

    if (real.length === 0) {
      console.log(
        `${testCase.name.padEnd(24)} ${'cut'.padEnd(10)} 0 claim(s)  scene from line 0`,
      );
      console.log(`${' '.repeat(24)} ${testCase.why}`);
      console.log('');
      continue;
    }

    try {
      got = await memory.extractSelfClaims(real, testCase.known ?? []);
    } catch (err) {
      console.log(
        `${testCase.name.padEnd(24)} ERROR ${err instanceof Error ? err.message : String(err)}`,
      );
      continue;
    }

    let verdict = 'note';
    if (testCase.wantsNothing) {
      const clean = got.length === 0;
      if (!clean) falseAdmissions += 1;
      verdict = clean ? 'clean' : 'INVENTED';
    } else if (testCase.wantsVerdict) {
      const right =
        got.length > 0 && got.every((c) => c.verdict === testCase.wantsVerdict);
      if (!right) misses += 1;
      verdict = right ? testCase.wantsVerdict : 'WRONG';
    } else if (testCase.wants) {
      const found = testCase.wants.every((want) =>
        got.some((c) => c.claim.toLowerCase().includes(want)),
      );
      if (!found) misses += 1;
      verdict = found ? 'found' : 'MISSED';
    }

    console.log(
      `${testCase.name.padEnd(24)} ${verdict.padEnd(10)} ${got.length} claim(s)`,
    );
    console.log(`${' '.repeat(24)} ${testCase.why}`);
    for (const c of got) {
      const ref = c.correctsIndex ? ` -> known ${c.correctsIndex}` : '';
      console.log(
        `${' '.repeat(24)}   [${c.subject}] (${c.verdict}${ref}) ${c.claim}`,
      );
    }
    console.log('');
  }

  const wantedNothing = running.filter((c) => c.wantsNothing).length;
  if (repeat > 1) {
    console.log(
      `Leak rate: ${falseAdmissions}/${wantedNothing} ` +
        `(${((falseAdmissions / Math.max(1, wantedNothing)) * 100).toFixed(1)}%)`,
    );
    console.log('');
  }

  console.log(
    `false admissions ${falseAdmissions}   misses ${misses}\n\n` +
      'Judge the `note` cases by reading them. The hypothetical should keep the\n' +
      'tiny flat and drop the imaginary dog; the correction should end up with\n' +
      'one day, not two.',
  );
  console.log('');
}

void main();
