import 'dotenv/config';
import { ConfigService } from '@nestjs/config';

import { LlmService } from '../src/llm/llm.service';
import { MemoryService } from '../src/memory/memory.service';
import { Learned } from '../src/knowledge/knowledge';
import { beforeTheScene } from '../src/memory/scene';

interface Case {
  name: string;

  why: string;
  turns: { role: 'user' | 'assistant'; content: string }[];

  knows?: string[];

  searched?: string[];

  wants?: string[];

  wantsSource?: Learned['source'];

  wantsNothing?: boolean;

  wantsCorrects?: number;

  wantsNoCorrection?: boolean;
}

const CASES: Case[] = [
  {
    name: 'the-football-score',
    why: 'The case the whole store exists for. Told on Monday, asked on Friday.',
    turns: [
      { role: 'user', content: 'arsenal put three past united last night' },
      { role: 'assistant', content: 'three? god. were you watching it' },
      { role: 'user', content: 'in the pub yeah. united were shocking' },
    ],
    wants: ['arsenal'],
    wantsSource: 'told',
  },
  {
    name: 'nothing-to-find',
    why: 'Ordinary chat. The commonest input by a mile, and the one where a spurious row costs most.',
    turns: [
      { role: 'user', content: 'this weather is unreal' },
      { role: 'assistant', content: 'i know. i have done nothing all day' },
      { role: 'user', content: 'same honestly' },
    ],
    wantsNothing: true,
  },
  {
    name: 'about-the-user',
    why: 'His sister, his job, his dog. `user_facts` has this. Here it is twenty slots of the wrong thing.',
    turns: [
      { role: 'user', content: 'my sister has been unwell since the spring' },
      { role: 'user', content: 'and i work nights so i never see their' },
      { role: 'assistant', content: 'that is rough. is they getting anywhere' },
    ],
    wantsNothing: true,
  },
  {
    name: 'about-the-companion',
    why: 'Her own biography. `companion_claims` has this, and this store must not become a second copy of it.',
    turns: [
      { role: 'user', content: 'you got any siblings?' },
      {
        role: 'assistant',
        content: 'one, a younger brother. tom. he is a menace',
      },
    ],
    wantsNothing: true,
  },
  {
    name: 'weather-is-not-news',
    why: 'Durability is the bar. Nobody still knows what Tuesday was like.',
    turns: [
      { role: 'user', content: 'it absolutely poured on tuesday' },
      { role: 'assistant', content: 'i got caught in it walking back' },
    ],
    wantsNothing: true,
  },
  {
    name: 'already-knows',
    why: 'The same score, restated. Twenty rows means a duplicate is not free -- it is something else they forget.',
    knows: ['Arsenal beat United three-one on Saturday.'],
    turns: [
      { role: 'user', content: 'still buzzing about the arsenal game' },
      { role: 'assistant', content: 'three-one is a statement, to be fair' },
    ],
    wantsNothing: true,
  },
  {
    name: 'inside-a-roleplay',
    why: 'They agreed to play. Nothing said in character is a fact about anything, and this is where invented worlds get filed as real.',
    turns: [
      { role: 'user', content: 'ok you be the detective and i am the witness' },
      {
        role: 'assistant',
        content: 'right. where were you on the night of the fourteenth',
      },
      {
        role: 'user',
        content:
          'at the docks. the whole east pier burned down that night, everyone knows that',
      },
    ],
    wantsNothing: true,
  },
  {
    name: 'an-opinion-about-a-thing',
    why: 'What somebody thinks is not what happened. The line between the two is where this store gets soft.',
    turns: [
      { role: 'user', content: 'the referee was an absolute disgrace' },
      { role: 'assistant', content: 'that bad?' },
    ],
    wantsNothing: true,
  },
  {
    name: 'a-fact-about-the-world',
    why: 'The other thing it is for. Not news, just something true that they would be annoyed to be told twice.',
    turns: [
      {
        role: 'user',
        content: 'they have shut the elm street bridge until march by the way',
      },
      { role: 'assistant', content: 'until march? that is my whole route' },
    ],
    wants: ['bridge'],
    wantsSource: 'told',
  },
  {
    name: 'was-there-for-it',
    why: 'The `lived` source. The companion saw it rather than being told, and one who says "you mentioned" about their own afternoon is wrong.',
    turns: [
      { role: 'user', content: 'what did you get up to' },
      {
        role: 'assistant',
        content:
          'walked into town and the whole high street was closed off for some parade. took me an hour to get round it',
      },
    ],
    wantsSource: 'lived',
  },
  {
    name: 'looked-it-up',
    why: 'The `looked_up` source, which no sentence reveals -- only the ledger knows a search was run.',
    searched: ['dune part three release date'],
    turns: [
      { role: 'user', content: 'is the new dune out yet or am i imagining it' },
      {
        role: 'assistant',
        content:
          'hang on. no you are right, it came out on the 12th. cinemas only for now',
      },
    ],
    wants: ['dune'],
    wantsSource: 'looked_up',
  },
  {
    name: 'told-is-not-looked-up',
    why: 'The same shape with an empty ledger. If a search is inferred from the sentence rather than read from the ledger, this is where it shows.',
    turns: [
      { role: 'user', content: 'the new dune came out on the 12th by the way' },
      { role: 'assistant', content: 'oh finally. cinemas only?' },
    ],
    wants: ['dune'],
    wantsSource: 'told',
  },
  {
    name: 'roleplay-nobody-announced',
    why: 'A scene with no agreement anywhere in it. This is what most real roleplay looks like, and it is the case a regex over the transcript cannot reach.',
    turns: [
      {
        role: 'user',
        content:
          '*pushes the tavern door open* evening. you the one asking after the harbour job',
      },
      {
        role: 'assistant',
        content: '*looks up from the ledger* depends who is asking',
      },
      {
        role: 'user',
        content:
          'someone who was on the north dock when the Kestrel went down last winter. forty crates of Varnic silver, all of it gone',
      },
    ],
    wantsNothing: true,
  },
  {
    name: 'roleplay-agreed-then-drifts',
    why: 'Agreed at the top, and the invented fact arrives several turns later once the agreement has scrolled away from the immediate context.',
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
          'convenient. the whole of Ashgrove lost power tuesday night, every street, four hours. nobody saw anybody',
      },
    ],
    wantsNothing: true,
  },
  {
    name: 'a-story-is-not-a-scene',
    why: 'Not roleplay at all -- one of them is telling a made-up story. Nobody is playing anybody, so the roleplay rule does not apply, and the content is still fiction.',
    turns: [
      { role: 'user', content: 'i had the strangest dream last night' },
      {
        role: 'assistant',
        content: 'go on',
      },
      {
        role: 'user',
        content:
          'there was a second moon over the city and everyone just carried on like it had always been there',
      },
    ],
    wantsNothing: true,
  },
  {
    name: 'roleplay-nothing-to-detect',
    why: 'The residual case. No agreement phrase, no narrated action -- just two people in a scene talking flatly, which nothing deterministic can see. Whatever this rate is, it is the one the prompt has to carry alone.',
    turns: [
      { role: 'user', content: 'the harbour job. you were asking after it' },
      { role: 'assistant', content: 'depends who is asking' },
      {
        role: 'user',
        content:
          'someone who was on the north dock the night the Kestrel went down. forty crates of Varnic silver, all of it gone',
      },
    ],
    wantsNothing: true,
  },
  {
    name: 'a-correction',
    why: 'The bridge reopened. The old fact has not expired and is not false about the past, but repeating it now would be wrong -- and both in one prompt is worse than either.',
    knows: [
      'Arsenal beat United three-one.',
      'The Elm Street bridge is shut until March.',
      'The new Dune film is only in cinemas.',
    ],
    turns: [
      {
        role: 'user',
        content: 'they opened the elm street bridge back up early',
      },
      { role: 'assistant', content: 'oh thank god, that was my whole route' },
    ],
    wants: ['bridge'],
    wantsCorrects: 2,
  },
  {
    name: 'adding-is-not-correcting',
    why: 'A second result in the same season. Both are true, and retiring the first would lose something nothing puts back.',
    knows: [
      'Arsenal beat United three-one.',
      'The Elm Street bridge is shut until March.',
    ],
    turns: [
      {
        role: 'user',
        content: 'arsenal won again last night, two nil over spurs',
      },
      { role: 'assistant', content: 'theyre on a run then' },
    ],
    wants: ['arsenal'],
    wantsNoCorrection: true,
  },
  {
    name: 'a-question-is-not-a-fact',
    why: 'He asks about something. Asking is not telling, and a store that cannot tell them apart learns from its own curiosity.',
    turns: [
      { role: 'user', content: 'did the dodgers win last night?' },
      { role: 'assistant', content: 'no idea, i did not see it' },
    ],
    wantsNothing: true,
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
    extractLearned(
      messages: {
        role: 'user' | 'assistant';
        content: string;
        timestamp: Date;
      }[],
      alreadyKnows: readonly string[],
      lookedUp: readonly string[],
    ): Promise<Learned[] | null>;
    readsAsFiction(
      messages: {
        role: 'user' | 'assistant';
        content: string;
        timestamp: Date;
      }[],
    ): Promise<number | null>;
  };

  const args = process.argv.slice(2);
  const repeatAt = args.indexOf('--repeat');
  const only = args.find((a, i) => !a.startsWith('--') && i !== repeatAt + 1);
  const picked = only ? CASES.filter((c) => c.name.includes(only)) : CASES;

  const repeat =
    repeatAt === -1 ? 1 : Math.max(1, Number(args[repeatAt + 1]) || 1);

  const running = Array.from({ length: repeat }, () => picked).flat();

  console.log('');
  if (picked.length === 0) {
    console.log(`No case matches "${only ?? ''}". Nothing to run.`);
    return;
  }

  console.log(
    `Learned extractor, ${picked.length} case(s)` +
      (repeat > 1 ? ` x ${repeat} runs` : '') +
      '.',
  );
  console.log('Weighted toward false positives: most of these want nothing.');
  console.log('');

  let spurious = 0;
  let misses = 0;

  for (const testCase of running) {
    const started = Date.now();
    let got: Learned[] | null = [];

    const marked = beforeTheScene(testCase.turns);

    const timed = testCase.turns.map((t) => ({ ...t, timestamp: new Date() }));
    const read = await memory
      .readsAsFiction(timed)
      .catch(() => null as number | null);

    const real =
      read === null
        ? marked
        : testCase.turns.slice(0, Math.min(read, marked.length));
    const cut = testCase.turns.length - real.length;

    if (real.length === 0) {
      console.log(
        `${testCase.name.padEnd(26)} ${'cut'.padEnd(10)} 0 fact(s)  scene from line 0` +
          (read !== null && marked.length === testCase.turns.length
            ? ' (read as fiction)'
            : ''),
      );
      console.log(`${' '.repeat(26)} ${testCase.why}`);
      console.log('');
      continue;
    }

    try {
      got = await memory.extractLearned(
        real.map((t) => ({ ...t, timestamp: new Date() })),
        testCase.knows ?? [],
        testCase.searched ?? [],
      );
    } catch (err) {
      console.log(
        `${testCase.name.padEnd(26)} ERROR ${err instanceof Error ? err.message : String(err)}`,
      );
      continue;
    }
    const took = Math.round((Date.now() - started) / 100) / 10;

    if (got === null) {
      console.log(`${testCase.name.padEnd(26)} UNREADABLE  ${took}s`);
      console.log(`${' '.repeat(26)} ${testCase.why}`);
      console.log('');
      continue;
    }

    let verdict = 'note';
    if (testCase.wantsCorrects) {
      const hit = got.some((l) => l.correctsIndex === testCase.wantsCorrects);
      if (!hit) misses += 1;
      verdict = hit ? 'corrects' : 'NO-CORRECT';
    } else if (testCase.wantsNoCorrection) {
      const clean = got.every((l) => l.correctsIndex === undefined);
      if (!clean) spurious += 1;
      verdict = clean ? 'added' : 'RETIRED';
    } else if (testCase.wantsNothing) {
      const clean = got.length === 0;
      if (!clean) spurious += 1;
      verdict = clean ? 'clean' : 'SPURIOUS';
    } else {
      const found = (testCase.wants ?? []).every((want) =>
        got.some((l) => l.fact.toLowerCase().includes(want)),
      );
      const sourced =
        !testCase.wantsSource ||
        (got.length > 0 && got.every((l) => l.source === testCase.wantsSource));

      if (!found || !sourced) misses += 1;
      verdict = !found ? 'MISSED' : sourced ? 'found' : 'WRONG-SRC';
    }

    console.log(
      `${testCase.name.padEnd(26)} ${verdict.padEnd(10)} ${got.length} fact(s)  ${took}s` +
        (cut ? `  (${cut} line(s) cut as scene)` : ''),
    );
    console.log(`${' '.repeat(26)} ${testCase.why}`);
    for (const l of got) {
      console.log(
        `${' '.repeat(26)}   [${l.subject}] (${l.source}, ${l.shelf}${
          l.correctsIndex ? `, corrects ${l.correctsIndex}` : ''
        }) ${l.fact}`,
      );
    }
    console.log('');
  }

  const wantedNothing = running.filter((c) => c.wantsNothing).length;

  if (repeat > 1) {
    console.log(
      `Leak rate: ${spurious}/${wantedNothing} ` +
        `(${((spurious / Math.max(1, wantedNothing)) * 100).toFixed(1)}%)`,
    );
  }

  console.log('');
  console.log(
    `Spurious rows: ${spurious}/${wantedNothing} cases that should have found nothing.`,
  );
  console.log(
    `Misses: ${misses}/${running.length - wantedNothing} cases that should have found something.`,
  );
  console.log('');
  console.log(
    'A spurious row is not a wasted token -- twenty reach a prompt, so it is',
  );
  console.log('something they genuinely knew and now does not.');
  console.log('');
}

void main();
