import { asRecord, extractJson } from '../common/untrusted';
import { Craft } from '../companions/companion-persona';
import { inHerVoice } from '../director/daily-events';

export const BODY_MAX = 2000;
const BODY_MIN = 40;

export const KEEPS_OF_THE_LAST = 1 / 3;

export const SAME_LINE = 0.5;

export const SESSIONS_BEFORE_DONE = 3;

export const PRIDES = ['pleased', 'unsure', 'unhappy'] as const;
export type Pride = (typeof PRIDES)[number];

export interface LastDraft {
  title: string;
  premise: string | null;
  body: string;
  take: string | null;

  sessions: number;
}

export interface SessionInput {
  circumstances: string;
  voice: { inOneLine: string; soundsLike?: string };
  craft: Pick<Craft, 'what' | 'skill'>;

  last: LastDraft | null;

  from: string;
  until: string;
}

export function buildSessionPrompt(input: SessionInput): string {
  const { last } = input;
  const soundsLike = input.voice.soundsLike
    ? `\nWhat they sound like: "${input.voice.soundsLike}"`
    : '';
  const project = last
    ? `WHAT THEY ARE WORKING ON: ${last.title}${last.premise ? `: ${last.premise}` : ''}
Sessions on it so far: ${last.sessions}
THE LAST DRAFT, word for word, between the lines:
---
${last.body}
---${last.take ? `\nWhat they thought of it then: ${last.take}` : ''}`
    : `They start something new today: choose one concrete thing to make, from what they make and their life as it is now. Never about the person they text.`;

  return `You are writing the work of somebody making something of their own, in their own time.

WHO THEY ARE:
${input.circumstances}
How they talk: ${input.voice.inOneLine}${soundsLike}

WHAT THEY MAKE: ${input.craft.what}
HOW GOOD THEY ARE: ${input.craft.skill}

${project}

Today, from ${input.from} to ${input.until}, they work on it.

Write the work itself as it stands at the end of this session. ${
    last
      ? 'Revise and extend the last draft: keep what works, change what does not, and keep most of it as it was.'
      : 'This is a first draft.'
  } Write it the way this person would, at their level: a draft can be rough, and nothing is polished past what they can do. It is in their own words and in the form the thing takes: a recipe reads like their recipe, a set list like their set list. Under 1500 characters: when it is getting long, tighten it rather than adding to it. No em dashes.

Then say in one line, to them, what they think of it now, starting with "You".

Return JSON only:
{
  "title": "a short name for it${last ? ', the same as before' : ''}",
  "premise": "what it is, in one line",
  "body": "the work itself, as one JSON string with \\n for each line break",
  "take": "You ...",
  "pride": "pleased" or "unsure" or "unhappy",
  "done": true only if it is finished and they would call it done
}`;
}

export interface SessionResult {
  title: string;
  premise: string | null;
  body: string;
  take: string | null;
  pride: Pride;
  done: boolean;
}

const normalise = (line: string) =>
  line
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

const linesOf = (body: string) =>
  body
    .split('\n')
    .map(normalise)
    .filter((l) => l.length >= 3);

const wordsOf = (line: string) => new Set(line.split(' '));

function sameness(a: string, b: string): number {
  const x = wordsOf(a);
  const y = wordsOf(b);
  const shared = [...x].filter((w) => y.has(w)).length;
  return shared / (x.size + y.size - shared || 1);
}

export function keptShare(last: string, next: string): number | null {
  const before = linesOf(last);
  if (before.length < 4) return null;
  const after = linesOf(next);
  const whole = after.join(' ');
  const kept = before.filter(
    (l) => whole.includes(l) || after.some((n) => sameness(l, n) >= SAME_LINE),
  ).length;
  return kept / before.length;
}

export function keepsEnough(last: string, next: string): boolean {
  const share = keptShare(last, next);
  return share === null || share >= KEEPS_OF_THE_LAST;
}

function tripleQuoted(raw: string): string {
  return raw.replace(/"""([\s\S]*?)"""/g, (_whole, inner: string) =>
    JSON.stringify(inner.replace(/^\n+|\n+$/g, '')),
  );
}

export function parseSession(
  raw: string,
  last: LastDraft | null,
): { ok: true; session: SessionResult } | { ok: false; why: string } {
  const record = asRecord(
    extractJson(raw, 'object') ?? extractJson(tripleQuoted(raw), 'object'),
  );
  if (!record) return { ok: false, why: 'not an object' };
  const clean = (v: unknown) =>
    typeof v === 'string' ? v.replace(/\s*—\s*/g, ' - ').trim() : '';

  const body = clean(record.body);
  if (body.length < BODY_MIN) return { ok: false, why: 'no body' };
  if (body.length > BODY_MAX) return { ok: false, why: 'too long' };
  if (last && !keepsEnough(last.body, body))
    return { ok: false, why: 'rewrote the last draft' };

  const pride = PRIDES.find((p) => p === record.pride);
  if (!pride) return { ok: false, why: 'no pride' };

  const title = last ? last.title : clean(record.title).slice(0, 80);
  if (!title) return { ok: false, why: 'no title' };
  const premise = last
    ? last.premise
    : clean(record.premise).slice(0, 200) || null;

  const said = clean(record.take);
  const take = said && inHerVoice(said) ? said.slice(0, 240) : null;

  return {
    ok: true,
    session: {
      title,
      premise,
      body,
      take,
      pride,
      done:
        record.done === true &&
        (last?.sessions ?? 0) + 1 >= SESSIONS_BEFORE_DONE,
    },
  };
}
