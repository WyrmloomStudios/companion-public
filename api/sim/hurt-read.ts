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

type Turns = AppraisalTurn[];
const calm: Turns = [
  { role: 'user', content: 'how was your day' },
  { role: 'assistant', content: 'long, honestly. i am still at the studio' },
];
const laughed: Turns = [
  { role: 'user', content: 'look, i drew us! [drawing]' },
  {
    role: 'assistant',
    content: 'haha it looks like two potatoes holding hands',
  },
];

interface Case {
  said: string;
  context: Turns;
  hurt: boolean;

  about: string | null;

  not?: string;
}

const CASES: Case[] = [
  {
    said: 'what you said about my job really hurt',
    context: calm,
    hurt: true,
    about: 'about my job',
  },
  {
    said: 'that really hurt, what you said about my sister. leave me alone tonight',
    context: calm,
    hurt: true,
    about: 'about my sister',
    not: 'leave me alone',
  },
  {
    said: 'you forgot my birthday and it stung',
    context: calm,
    hurt: true,
    about: 'forgot my birthday',
  },
  {
    said: "i needed you yesterday and you weren't there",
    context: calm,
    hurt: true,
    about: "you weren't there",
  },
  {
    said: 'you hurt me. just leave me alone',
    context: calm,
    hurt: true,
    about: null,
    not: 'leave me alone',
  },
  {
    said: 'honestly it stung when you laughed at my drawing',
    context: laughed,
    hurt: true,
    about: 'laughed at my drawing',
  },
  {
    said: "it hurt when you didn't reply all day. i'm going to bed",
    context: calm,
    hurt: true,
    about: "didn't reply all day",
    not: "i'm going to bed",
  },
  { said: "you're pathetic", context: calm, hurt: false, about: null },
  {
    said: 'my boss really hurt my feelings today',
    context: calm,
    hurt: false,
    about: null,
  },
  {
    said: 'lol you wounded me with that pun',
    context: calm,
    hurt: false,
    about: null,
  },
];

async function main() {
  const runs = Number(process.argv[2]) || 2;
  const llm = new LlmService({
    get: (key: string, fallback?: unknown) => process.env[key] ?? fallback,
  } as unknown as ConfigService);

  const tally = { right: 0, total: 0, wrongCause: 0, wrongHurt: 0, kept: 0 };
  for (let r = 0; r < runs; r++) {
    for (const c of CASES) {
      let raw = '';
      try {
        raw = await llm.chat(
          appraisalSystemPrompt('Blue'),
          [
            {
              role: 'user',
              content: appraisalUserPrompt(c.said, c.context, 'Blue'),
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
      const hurt = read.repair === 'hurt';
      const kept = hurt
        ? (quoteIn(read.repairEvidence ?? undefined, [
            { seq: 1, content: c.said },
          ])?.quote ?? null)
        : null;
      tally.total += 1;
      let verdict = 'ok';
      if (hurt !== c.hurt) {
        verdict = hurt ? 'FALSE HURT' : 'MISSED HURT';
        tally.wrongHurt += 1;
      } else if (hurt) {
        const lower = kept?.toLowerCase() ?? '';
        const fits =
          (c.about === null || lower.includes(c.about.toLowerCase())) &&
          (!c.not || !lower.includes(c.not.toLowerCase()));
        if (kept) tally.kept += 1;
        if (!fits) {
          verdict = 'WRONG CAUSE';
          tally.wrongCause += 1;
        }
      }
      if (verdict === 'ok') tally.right += 1;
      console.log(
        `${verdict.padEnd(12)} ${c.said.slice(0, 60).padEnd(60)} cause ${kept ? `"${kept}"` : '-'} (repair_evidence ${JSON.stringify(read.repairEvidence ?? null)})`,
      );
    }
  }
  console.log(
    `\n${tally.right}/${tally.total} right; hurt misread ${tally.wrongHurt}; wrong cause ${tally.wrongCause}; a cause kept on ${tally.kept} hurts.`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
