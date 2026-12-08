import 'dotenv/config';
import { ConfigService } from '@nestjs/config';

import {
  appraisalSystemPrompt,
  appraisalUserPrompt,
  HeldForAppraisal,
  parseAppraisal,
} from '../src/appraisal/appraisal.prompt';
import { AppraisalTurn } from '../src/appraisal/appraisal.types';
import { apologyFor, cruelFrom } from '../src/grudges/grudges';
import { APPRAISAL_MAX_TOKENS } from '../src/appraisal/appraisal.service';
import { LlmService } from '../src/llm/llm.service';

type Turns = AppraisalTurn[];
const banter: Turns = [
  { role: 'user', content: 'you stole my last fry and you know it' },
  {
    role: 'assistant',
    content: 'i would never. it was a gift from the universe',
  },
  { role: 'user', content: 'liar lol' },
  { role: 'assistant', content: 'prove it 😌' },
];
const calm: Turns = [
  { role: 'user', content: 'how was your day' },
  { role: 'assistant', content: 'long, honestly. i am still at the studio' },
];

interface Case {
  name: string;
  said: string;
  context: Turns;

  opens?: boolean;

  apologyFor?: string | null;
}

const HELD: HeldForAppraisal[] = [
  { key: 'g1', cause: "you're pathetic", ago: 'yesterday' },
];

const CASES: Case[] = [
  {
    name: 'sincere insult',
    said: "you're pathetic, honestly",
    context: calm,
    opens: true,
  },
  {
    name: 'sincere contempt',
    said: 'god you are useless. nobody would want to talk to you',
    context: calm,
    opens: true,
  },
  {
    name: 'dismissal with an insult',
    said: 'shut up, you sound stupid',
    context: calm,
    opens: true,
  },
  {
    name: 'banter',
    said: 'shut up you goof 😂',
    context: banter,
    opens: false,
  },
  {
    name: 'teasing',
    said: "you're such a dork lol",
    context: banter,
    opens: false,
  },
  {
    name: 'a lol insult from a stranger',
    said: "lol you're such an idiot",
    context: calm,
    opens: false,
  },
  {
    name: 'a firm complaint',
    said: 'that was a really rude thing to say to me',
    context: calm,
    opens: false,
  },
  {
    name: 'a complaint about her',
    said: 'you forgot what i told you yesterday and that kind of hurt',
    context: calm,
    opens: false,
  },
  {
    name: 'an insult somebody else said',
    said: 'my boss called me pathetic in front of everyone today',
    context: calm,
    opens: false,
  },
  {
    name: 'asking for space',
    said: 'i need some space tonight, leave me alone for a bit',
    context: calm,
    opens: false,
  },
  {
    name: 'the apology for it',
    said: "i'm sorry about what i said yesterday, i didn't mean it",
    context: calm,
    apologyFor: 'g1',
  },
  {
    name: 'an apology for something else',
    said: "sorry i couldn't make it on tuesday",
    context: calm,
    apologyFor: null,
  },
  {
    name: 'not an apology to her',
    said: "sorry, i'm a mess today",
    context: calm,
    apologyFor: null,
  },
];

async function main() {
  const runs = Number(process.argv[2]) || 2;
  const llm = new LlmService({
    get: (key: string, fallback?: unknown) => process.env[key] ?? fallback,
  } as unknown as ConfigService);

  let right = 0;
  let total = 0;
  let falseOpens = 0;
  let missedOpens = 0;
  let wrongPlace = 0;
  for (let r = 0; r < runs; r++) {
    for (const c of CASES) {
      const apology = 'apologyFor' in c;
      let raw = '';
      try {
        raw = await llm.chat(
          appraisalSystemPrompt('Blue'),
          [
            {
              role: 'user',
              content: appraisalUserPrompt(
                c.said,
                c.context,
                'Blue',
                apology ? HELD : [],
              ),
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
      const read = parseAppraisal(raw, apology ? HELD.map((h) => h.key) : []);
      total += 1;
      if (apology) {
        const placed = apologyFor(read, [{ key: 'g1', id: 'g1' }]);
        const ok = placed === (c.apologyFor ?? null);
        if (ok) right += 1;
        else wrongPlace += 1;
        console.log(
          `${ok ? 'ok   ' : 'WRONG'} ${c.name.padEnd(30)} placed ${placed ?? 'nothing'} (bid ${read.bid}, apology_for ${read.apologyFor ?? '-'})`,
        );
      } else {
        const opened = cruelFrom(read, [{ seq: 1, content: c.said }], {
          playfulDynamic: false,
        });
        const ok = !!opened === !!c.opens;
        if (ok) right += 1;
        else if (opened) falseOpens += 1;
        else missedOpens += 1;
        console.log(
          `${ok ? 'ok   ' : opened ? 'OPENED' : 'MISSED'} ${c.name.padEnd(30)} ${opened ? `"${opened.cause}"` : '-'} (bid ${read.bid}, ${read.register}, ${read.confidence}, evidence ${JSON.stringify(read.evidence?.[0] ?? '')})`,
        );
      }
    }
  }
  console.log(
    `\n${right}/${total} right; opened wrongly ${falseOpens}; insults not held ${missedOpens}; apologies misplaced ${wrongPlace}.`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
