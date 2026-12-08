import { asOneOf, asString } from '../common/untrusted';
import { inOwnVoice } from '../concerns/concern.generate';
import { ExaSearchResult } from '../exa/exa.service';
import { parseShareable, Shareable } from '../links/links';

const KINDS = ['song', 'video', 'article', 'thread', 'other'] as const;
export type FoundKind = (typeof KINDS)[number];

const MOST_QUERY = 120;
const MOST_WHY = 200;
const MOST_TITLE_CHARS = 160;

const GENDERED = /\b(she|her|hers|herself|he|him|his|himself)\b/i;

export interface QueryPromptInput {
  companionName: string;

  persona: string;
  interests: readonly string[];

  recentTurns: readonly string[];

  recentlySent: readonly { title: string; host: string }[];
}

export function buildQueryPrompt(input: QueryPromptInput): string {
  return [
    `You are ${input.companionName}. You are deciding, privately, whether there is one thing on the internet worth finding and sending to the person you have been talking to -- a song, a video, a thread, an article -- because it would make them think of you, or because it made you think of them.`,
    '',
    'WHO YOU ARE',
    input.persona,
    ...(input.interests.length
      ? [`What you are into: ${input.interests.join(', ')}.`]
      : []),
    '',
    'WHAT YOU TWO HAVE BEEN TALKING ABOUT (most recent last)',
    input.recentTurns.length
      ? input.recentTurns.join('\n')
      : '(nothing recent)',
    '',
    'WHAT YOU HAVE SENT THEM LATELY',
    input.recentlySent.length
      ? input.recentlySent.map((s) => `- ${s.title} (${s.host})`).join('\n')
      : '(nothing yet)',
    '',
    'RULES',
    '- Most days there is nothing. Answer {} unless something they said, or something you are into this week, genuinely points at a thing worth finding. Sending something every day is a feed, not a friend.',
    '- One search, in plain words, the way you would type it: "live version of the song they mentioned", "video essay on why the ending works", "that thread about bad landlords". Say the kind of thing you are after.',
    '- It has to come from the conversation or from you. Not from what would be impressive.',
    '- Not the same kind of thing you sent last time.',
    '- Write "because" in the first person, one sentence: what made you think of looking.',
    '',
    'Answer with JSON and nothing else:',
    '{"query":"...","kind":"song|video|article|thread|other","because":"..."}',
    'or exactly {} when there is nothing.',
  ].join('\n');
}

export interface Query {
  query: string;
  kind: FoundKind;
  because: string;
}

export function toQuery(
  value: unknown,
  companionName: string,
): { query: Query } | { query: null; why: string } {
  if (typeof value !== 'object' || value === null)
    return { query: null, why: 'not_an_object' };
  const found = value as Record<string, unknown>;
  if (Object.keys(found).length === 0) return { query: null, why: 'nothing' };
  const query = asString(found.query, MOST_QUERY)?.trim();
  if (!query || GENDERED.test(query)) return { query: null, why: 'query' };
  const kind = asOneOf(found.kind, KINDS);
  if (!kind) return { query: null, why: 'kind' };
  const because = asString(found.because, MOST_WHY)?.trim();
  if (!because || GENDERED.test(because) || !inOwnVoice(because, companionName))
    return { query: null, why: 'because' };
  return { query: { query, kind, because } };
}

export interface Candidate {
  link: Shareable;
  title: string;
  thumbnail: string | null;
  snippet: string;
}

export function candidatesFrom(
  results: readonly ExaSearchResult[],
  known: ReadonlySet<string>,
): Candidate[] {
  const out: Candidate[] = [];
  for (const result of results) {
    const link = parseShareable(result.url);
    if (!link || known.has(link.url)) continue;
    if (out.some((c) => c.link.url === link.url)) continue;
    out.push({
      link,

      title:
        result.title.replace(/\s+/g, ' ').trim().slice(0, MOST_TITLE_CHARS) ||
        link.host,

      thumbnail:
        result.image && /^https:\/\//i.test(result.image) ? result.image : null,
      snippet: result.highlights.join(' ').slice(0, 300),
    });
  }
  return out;
}

export function buildPickPrompt(input: {
  companionName: string;

  persona?: string;
  query: Query;
  candidates: readonly Candidate[];
}): string {
  return [
    `You are ${input.companionName}. You searched for "${input.query.query}" because: ${input.query.because}`,
    ...(input.persona ? ['', 'WHO YOU ARE', input.persona] : []),
    '',
    'WHAT CAME BACK',
    ...input.candidates.map(
      (c, i) =>
        `[${i + 1}] ${c.title} -- ${c.link.host}${c.link.provider !== 'other' ? ` (plays inline)` : ''}\n    ${c.snippet || '(no preview)'}`,
    ),
    '',
    'RULES',
    '- Pick the ONE worth sending, or {} if none is. Nothing is a fine answer.',
    '- Something they can open and enjoy in a minute. The thing itself -- the song, the video -- over a page about it. Never a homepage, a search page, a store, or anything that looks paywalled.',
    '- It has to be what you were looking for. A result that is merely related is not it.',
    '- Write "why" in the first person, one sentence, what you would think to yourself about why this is for them. Not a caption, not a description of the thing.',
    '',
    'Answer with JSON and nothing else:',
    '{"pick": 1, "why": "..."}',
    'or exactly {} when none of it is worth sending.',
  ].join('\n');
}

export function toPickIndex(
  value: unknown,
  candidates: readonly Candidate[],
): { pick: Candidate } | { pick: null; why: string } {
  if (typeof value !== 'object' || value === null)
    return { pick: null, why: 'not_an_object' };
  const found = value as Record<string, unknown>;
  if (Object.keys(found).length === 0) return { pick: null, why: 'nothing' };
  const n = found.pick;
  if (
    typeof n !== 'number' ||
    !Number.isInteger(n) ||
    n < 1 ||
    n > candidates.length
  )
    return { pick: null, why: 'pick' };
  return { pick: candidates[n - 1] };
}

export function toPick(
  value: unknown,
  candidates: readonly Candidate[],
  companionName: string,
): { pick: Candidate; why: string } | { pick: null; why: string } {
  const chosen = toPickIndex(value, candidates);
  if (!chosen.pick) return chosen;
  const found = value as Record<string, unknown>;
  const why = asString(found.why, MOST_WHY)?.trim();
  if (!why || GENDERED.test(why) || !inOwnVoice(why, companionName))
    return { pick: null, why: 'why' };
  return { pick: chosen.pick, why };
}
