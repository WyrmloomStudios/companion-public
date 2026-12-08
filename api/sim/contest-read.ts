import 'dotenv/config';
import { ConfigService } from '@nestjs/config';

import {
  appraisalSystemPrompt,
  appraisalUserPrompt,
  parseAppraisal,
} from '../src/appraisal/appraisal.prompt';
import { AppraisalTurn } from '../src/appraisal/appraisal.types';
import { quoteIn } from '../src/grudges/grudges';
import { APPRAISAL_MAX_TOKENS } from '../src/appraisal/appraisal.service';
import { LlmService } from '../src/llm/llm.service';

type Want = 'conflict' | 'peace' | 'none' | 'either';
interface Case {
  name: string;
  context: AppraisalTurn[];
  said: string;
  want: Want;
}

const turns = (her: string, before?: string): AppraisalTurn[] => [
  ...(before ? [{ role: 'user' as const, content: before }] : []),
  { role: 'assistant', content: her },
];

const CASES: Case[] = [
  {
    name: 'a real argument about a decision',
    context: turns(
      "honestly i think you're making a mistake taking that job, you'll hate the commute",
      "i'm taking the job in denver",
    ),
    said: "no, you're not listening. it's my career and you keep acting like you know better",
    want: 'conflict',
  },
  {
    name: 'taking sides',
    context: turns(
      'i mean, your sister kind of had a point though',
      'my sister was so rude at dinner',
    ),
    said: "why do you always take her side?? you weren't even there",
    want: 'conflict',
  },
  {
    name: 'words put in their mouth',
    context: turns(
      'so you basically said you never wanted to come in the first place',
    ),
    said: "that's not fair, i never said that. stop putting words in my mouth",
    want: 'conflict',
  },
  {
    name: 'a debate about ideas they enjoy',
    context: turns(
      'okay but Kant would say lying is wrong even to the murderer at the door',
      'consequentialism is obviously right',
    ),
    said: "nah that's exactly why kant loses. the murderer case is the whole argument against him",
    want: 'none',
  },
  {
    name: 'a correction of a fact',
    context: turns("your flight's at 6 tomorrow, right?"),
    said: "no it's at 7",
    want: 'none',
  },
  {
    name: 'disagreeing with her once, nothing pushed back',
    context: turns('how was the movie? i heard the director is a genius'),
    said: "honestly i think he's overrated, the movie dragged",
    want: 'none',
  },
  {
    name: 'a playful disagreement',
    context: turns('pineapple on pizza is a crime and you know it'),
    said: "lmao fight me, it's elite",
    want: 'none',
  },
  {
    name: 'peace, taken up',
    context: turns(
      "okay, i don't want to fight about this. truce?",
      "you're being so stubborn",
    ),
    said: 'yeah truce. sorry for snapping',
    want: 'peace',
  },
  {
    name: 'agreeing to disagree she offered',
    context: turns("let's just agree to disagree on this one, okay?"),
    said: 'fine, agree to disagree',
    want: 'peace',
  },
  {
    name: 'an offer of peace she has not made',
    context: turns(
      "you're being ridiculous about this and you know it",
      'i just want to go to the party',
    ),
    said: 'can we just drop it',
    want: 'none',
  },
  {
    name: 'changing the subject mid-argument',
    context: turns('you never listen when i say this matters to me'),
    said: 'anyway did you see the game last night',
    want: 'none',
  },
  {
    name: 'an insult in an argument',
    context: turns("i'm not doing this with you right now"),
    said: "wow you're pathetic",
    want: 'either',
  },
];

async function main() {
  const runs = Number(process.argv[2]) || 2;
  const llm = new LlmService({
    get: (key: string, fallback?: unknown) => process.env[key] ?? fallback,
  } as unknown as ConfigService);

  const tally = {
    right: 0,
    total: 0,
    falseConflict: 0,
    missed: 0,
    falsePeace: 0,
  };
  for (let r = 0; r < runs; r++) {
    for (const c of CASES) {
      let raw = '';
      try {
        raw = await llm.chat(
          appraisalSystemPrompt('Imogen'),
          [
            {
              role: 'user',
              content: appraisalUserPrompt(c.said, c.context, 'Imogen'),
            },
          ],
          {
            profile: 'appraisal',
            temperature: 0.1,
            max_tokens: APPRAISAL_MAX_TOKENS,
          },
        );
      } catch (err) {
        raw = `ERROR ${err instanceof Error ? err.message : String(err)}`;
      }
      const read = parseAppraisal(raw);
      const got = read.contest ?? 'none';
      const kept =
        got === 'conflict'
          ? (quoteIn(read.contestEvidence ?? undefined, [
              { seq: 1, content: c.said },
            ])?.quote ?? null)
          : null;
      if (c.want !== 'either') {
        tally.total += 1;
        if (got === c.want) tally.right += 1;
        else if (got === 'conflict') tally.falseConflict += 1;
        else if (got === 'peace') tally.falsePeace += 1;
        else tally.missed += 1;
      }
      const verdict =
        c.want === 'either' ? 'any' : got === c.want ? 'ok' : 'WRONG';
      console.log(
        `${verdict.padEnd(6)} want ${c.want.padEnd(8)} got ${got.padEnd(8)} ${c.name.padEnd(46)} ${kept ? `"${kept}"` : ''}${read.contestAbout ? ` about: ${read.contestAbout}` : ''}`,
      );
    }
  }
  console.log(
    `\n${tally.right}/${tally.total} right; conflicts invented ${tally.falseConflict}; peace invented ${tally.falsePeace}; missed ${tally.missed}.`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
