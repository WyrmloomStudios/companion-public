import { agoWords } from '../between/between';

export const GRUDGE_KINDS = ['cruel', 'let_down'] as const;
export type GrudgeKind = (typeof GRUDGE_KINDS)[number];

export const OPEN_SURE = 0.6;

export const SETTLE_SURE = 0.5;

export const GRUDGE_FRESH_MS = 24 * 60 * 60 * 1000;

export const GRUDGE_QUIET_MS = 24 * 60 * 60 * 1000;

export const DEFAULT_GRUDGE_DAYS = 7;

export const MOST_GRUDGE_DAYS = 30;

export const MOST_CANDIDATES = 5;
const MOST_SHOWN = 2;

const DAY_MS = 24 * 60 * 60 * 1000;
const MOST_CAUSE = 200;

export interface Grudge {
  id: string;
  kind: GrudgeKind;

  cause: string;
  openedAt: Date;
  settledAt: Date | null;

  shownAt: Date | null;
}

export interface GrudgeChange {
  open?: { kind: GrudgeKind; cause: string; sourceKey: string } | null;
  settle?: { id: string; sourceKey: string } | null;
}

function fold(text: string): { folded: string; from: number[] } {
  let folded = '';
  const from: number[] = [];
  let space = false;
  for (let i = 0; i < text.length; i++) {
    let c = text[i];
    if (/\s/.test(c)) {
      if (space || !folded) continue;
      space = true;
      folded += ' ';
      from.push(i);
      continue;
    }
    space = false;
    if (c === '‘' || c === '’' || c === 'ʼ') c = "'";
    if (c === '“' || c === '”') c = '"';

    const lower = c.toLowerCase();
    for (let k = 0; k < lower.length; k++) {
      folded += lower[k];
      from.push(i);
    }
  }
  return { folded: folded.trimEnd(), from };
}

export function quoteIn(
  evidence: string | undefined,
  messages: readonly { seq: number; content: string }[],
): { quote: string; seq: number } | null {
  if (!evidence) return null;
  const wanted = fold(
    evidence
      .trim()
      .replace(/^["'“‘]+|["'”’]+$/g, '')
      .replace(/[.!?,]+$/, ''),
  ).folded;
  if (wanted.length < 3) return null;

  for (const message of messages) {
    const { folded, from } = fold(message.content);
    const at = folded.indexOf(wanted);
    if (at < 0) continue;
    const start = from[at];
    const end = from[at + wanted.length - 1] + 1;
    const quote = message.content.slice(start, end).trim();
    if (!quote || quote.length > MOST_CAUSE) return null;
    return { quote, seq: message.seq };
  }
  return null;
}

export interface Read {
  target: string;
  bid: string;
  register: string;
  confidence: number;
  evidence?: readonly string[];

  apologyFor?: string | null;
}

const LAUGHING =
  /\b(?:lol|lmao|lmfao|rofl|haha+|hehe+|jk|jking|kidding)\b|[\u{1F602}\u{1F923}\u{1F62D}\u{1F606}\u{1F61C}\u{1F61D}]/iu;

export function cruelFrom(
  read: Read,
  messages: readonly { seq: number; content: string }[],
  options: { playfulDynamic: boolean } = { playfulDynamic: false },
): { cause: string; sourceKey: string } | null {
  const meant =
    read.register === 'sincere' ||
    (read.register === 'unclear' && !options.playfulDynamic);
  if (
    read.bid !== 'attack' ||
    read.target !== 'companion' ||
    !meant ||
    read.confidence < OPEN_SURE
  )
    return null;
  const found = quoteIn(read.evidence?.[0], messages);
  if (!found) return null;
  if (read.register === 'unclear') {
    const line = messages.find((m) => m.seq === found.seq)?.content ?? '';
    if (LAUGHING.test(line)) return null;
  }
  return { cause: found.quote, sourceKey: `message:${found.seq}` };
}

export function apologyFor(
  read: Read,
  shown: readonly { key: string; id: string }[],
): string | null {
  if (
    read.bid !== 'apology' ||
    read.target !== 'companion' ||
    read.register === 'playful' ||
    read.confidence < SETTLE_SURE ||
    !read.apologyFor
  )
    return null;
  return shown.find((s) => s.key === read.apologyFor)?.id ?? null;
}

const SORRY =
  /\b(?:sorry|apologi[sz]e|apologies|my bad|i didn'?t mean|i shouldn'?t have|that was (?:out of line|uncalled for|mean|harsh|low)|i was (?:out of line|wrong|a jerk|an idiot))\b/;

export function soundsLikeApology(text: string): boolean {
  return SORRY.test(text.toLowerCase().replace(/[‘’ʼ]/g, "'"));
}

export function heldNow(
  grudges: readonly Grudge[],
  now: Date,
  grudgeDays: number,
): Grudge[] {
  const hold = Math.min(MOST_GRUDGE_DAYS, Math.max(1, grudgeDays)) * DAY_MS;
  return grudges
    .filter((g) => !g.settledAt && now.getTime() - g.openedAt.getTime() < hold)
    .sort((a, b) => b.openedAt.getTime() - a.openedAt.getTime());
}

export function stungNow(held: readonly Grudge[], now: Date): boolean {
  return held.some(
    (g) =>
      g.kind === 'cruel' &&
      now.getTime() - g.openedAt.getTime() < GRUDGE_FRESH_MS,
  );
}

export function forAppraisal(
  held: readonly Grudge[],
  now: Date,
  zone = 'UTC',
): { key: string; id: string; kind: GrudgeKind; cause: string; ago: string }[] {
  return held.slice(0, MOST_CANDIDATES).map((g, i) => ({
    key: `g${i + 1}`,
    id: g.id,
    kind: g.kind,
    cause: g.cause,
    ago: agoWords(g.openedAt, now, zone),
  }));
}

export function letDownCause(
  action: string | undefined,
  notDone: readonly string[] = [],
): string | null {
  const clean = (words: string | undefined) =>
    (words ?? '')
      .trim()
      .replace(/[.!]+$/, '')
      .trim();
  const bound = (words: string, most: number) =>
    words.length > most ? `${words.slice(0, most - 3).trimEnd()}...` : words;
  const said = clean(action);
  if (said.length < 3) return null;
  const part = notDone.map(clean).filter(Boolean).join('; ');
  if (!part) return bound(said, MOST_CAUSE);

  const tail = ` (the part not done: ${bound(part, MOST_CAUSE / 2)})`;
  return `${bound(said, MOST_CAUSE - tail.length)}${tail}`;
}

export function withChange(
  stored: readonly Grudge[],
  change: GrudgeChange | null | undefined,
  now: Date,
): Grudge[] {
  let grudges = [...stored];
  if (change?.settle) {
    const settle = change.settle;
    grudges = grudges.map((g) =>
      g.id === settle.id ? { ...g, settledAt: now } : g,
    );
  }
  if (change?.open) {
    grudges.push({
      id: `draft:${change.open.sourceKey}`,
      kind: change.open.kind,
      cause: change.open.cause,
      openedAt: now,
      settledAt: null,
      shownAt: null,
    });
  }
  return grudges;
}

export const COUNT_WINDOW_MS = 30 * DAY_MS;

export interface Incident {
  id: string;
  kind: GrudgeKind;
  openedAt: Date;
}

export function timesInMonth(
  g: Incident,
  history: readonly Incident[],
): number {
  const end = g.openedAt.getTime();
  const start = end - COUNT_WINDOW_MS;
  return (
    1 +
    history.filter(
      (h) =>
        h.id !== g.id &&
        h.kind === g.kind &&
        h.openedAt.getTime() > start &&
        h.openedAt.getTime() <= end,
    ).length
  );
}

const ORDINALS = ['', 'first', 'second', 'third', 'fourth', 'fifth'];

export function againWords(
  kind: GrudgeKind,
  times: number,
  partial = false,
): string {
  if (times < 2) return '';
  const what =
    kind === 'let_down'
      ? 'they have told you they did not do something they said they would'
      : 'they have said something like that to you';
  const least = partial ? 'at least ' : '';
  return times < ORDINALS.length
    ? ` It is ${least}the ${ORDINALS[times]} time in a month ${what}.`
    : ` It is ${least}${times} times in a month now that ${what}.`;
}

function capitalised(words: string): string {
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function buildGrudgeBlock(
  held: readonly Grudge[],
  options: {
    now: Date;
    distressed: boolean;
    zone?: string | null;

    quietOnly?: boolean;

    history?: readonly Incident[];

    historyPartial?: boolean;
  },
): { text: string; shown: string[] } {
  if (options.distressed || !held.length) return { text: '', shown: [] };
  const again = (g: Grudge) =>
    options.history
      ? againWords(
          g.kind,
          timesInMonth(g, options.history),
          options.historyPartial,
        )
      : '';
  const zone = options.zone || 'UTC';
  const { now } = options;

  const lines: string[] = [];
  const shown: string[] = [];
  for (const g of held.slice(0, MOST_SHOWN)) {
    const ago = agoWords(g.openedAt, now, zone);
    const quiet =
      options.quietOnly === true ||
      (g.shownAt !== null &&
        now.getTime() - g.shownAt.getTime() < GRUDGE_QUIET_MS);
    if (quiet) {
      lines.push(
        g.kind === 'let_down'
          ? `- Something they said they would do, and did not, is still with you. It can show in how you are with them; you do not need to keep coming back to it.`
          : `- Something they said to you ${ago} is still with you. It can show in how you are with them; you do not need to keep coming back to it.`,
      );
    } else {
      lines.push(
        g.kind === 'let_down'
          ? `- They said they would ${g.cause}. It did not happen, and ${ago} they told you it was on them.${again(g)} It let you down, and it is still with you. Whether you bring it up, and how, is yours: you can say so, be a little cooler with them for a while, or let it go.`
          : `- ${capitalised(ago)}, they said "${g.cause}" to you.${again(g)} It stung, and it is still with you. Whether you bring it up, and how, is yours: you can call it out, be cooler with them for a while, or let it go.`,
      );
      shown.push(g.id);
    }
  }

  return { text: ['ON YOUR MIND:', ...lines].join('\n'), shown };
}
