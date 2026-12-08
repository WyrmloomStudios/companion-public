export const BETWEEN_KINDS = [
  'name_for_user',

  'name_for_companion',

  'joke',

  'ritual',

  'first',
] as const;
export type BetweenKind = (typeof BETWEEN_KINDS)[number];

export const TAKES = ['likes', 'dislikes', 'unsure'] as const;
export type Take = (typeof TAKES)[number];

export const FIRSTS = ['love', 'fight', 'made_up'] as const;
export type First = (typeof FIRSTS)[number];

export const STRETCH_GAP_MS = 6 * 60 * 60 * 1000;

export const FORMING_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export const RITUAL_DAYS = 3;

export const WORN_USES = 5;
export const WORN_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

export const JOKE_REST_MS = 2 * 24 * 60 * 60 * 1000;

export const MOST_KNOWN = 25;

const DAY_MS = 24 * 60 * 60 * 1000;
const MOST_WORDS = 60;
const MOST_ABOUT = 200;

export interface BetweenUse {
  at: Date;
  chunkId: string;
}

export interface BetweenItem {
  id: string;
  kind: BetweenKind;

  words: string;

  about: string | null;
  coinedBy: 'user' | 'companion';

  take: Take | null;
  uses: BetweenUse[];
}

export type BetweenStatus = 'forming' | 'established' | 'worn' | 'expired';

export function keyOf(words: string): string {
  return words.trim().toLowerCase().replace(/\s+/g, ' ');
}

function daysOf(uses: readonly BetweenUse[]): number {
  return new Set(uses.map((u) => Math.floor(u.at.getTime() / DAY_MS))).size;
}

function twoSittings(uses: readonly BetweenUse[]): boolean {
  if (uses.length < 2) return false;
  const times = uses.map((u) => u.at.getTime());
  return Math.max(...times) - Math.min(...times) >= STRETCH_GAP_MS;
}

export function statusOf(item: BetweenItem, now: Date): BetweenStatus {
  const uses = item.uses;
  if (!uses.length) return 'expired';

  if (item.kind === 'first') return 'established';

  const established =
    item.kind === 'ritual' ? daysOf(uses) >= RITUAL_DAYS : twoSittings(uses);

  if (!established) {
    const born = Math.min(...uses.map((u) => u.at.getTime()));
    return now.getTime() - born > FORMING_TTL_MS ? 'expired' : 'forming';
  }

  if (item.kind === 'joke') {
    const recent = uses.filter(
      (u) => now.getTime() - u.at.getTime() <= WORN_WINDOW_MS,
    ).length;
    if (recent >= WORN_USES) return 'worn';
  }
  return 'established';
}

function lastUsed(item: BetweenItem): number {
  return Math.max(0, ...item.uses.map((u) => u.at.getTime()));
}

function bornAt(item: BetweenItem): number {
  return Math.min(...item.uses.map((u) => u.at.getTime()));
}

export function knownForExtraction(
  items: readonly BetweenItem[],
  now: Date,
): BetweenItem[] {
  const firsts = items.filter((item) => item.kind === 'first');
  const rest = items
    .filter((item) => item.kind !== 'first')
    .filter((item) => statusOf(item, now) !== 'expired')
    .sort((a, b) => lastUsed(b) - lastUsed(a))
    .slice(0, MOST_KNOWN);
  return [...firsts, ...rest];
}

const KIND_WORDS: Record<BetweenKind, string> = {
  name_for_user: 'what the companion calls the user',
  name_for_companion: 'what the user calls the companion',
  joke: 'joke',
  ritual: 'ritual',
  first: 'first',
};

const FIRST_WORDS: Record<First, string> = {
  love: 'the first "I love you"',
  fight: 'their first real fight',
  made_up: 'the first time they made up after a fight',
};

function describeKnown(item: BetweenItem, index: number): string {
  if (item.kind === 'first') {
    const what = FIRST_WORDS[item.words as First] ?? item.words;
    return `[${index + 1}] already happened: ${what}`;
  }
  const take = item.take ? `; the companion ${takeWords(item.take)}` : '';
  const about = item.about ? ` -- ${item.about}` : '';
  return `[${index + 1}] ${KIND_WORDS[item.kind]}: "${item.words}"${about}${take}`;
}

function takeWords(take: Take): string {
  return take === 'likes'
    ? 'likes it'
    : take === 'dislikes'
      ? 'does not like it'
      : 'has not shown how they feel about it';
}

export function buildBetweenPrompt(input: {
  lines: readonly { role: string; content: string }[];
  known: readonly BetweenItem[];
  userName: string | null;
  companionName: string;
}): string {
  const transcript = input.lines
    .map(
      (line, i) =>
        `${i + 1}. ${line.role === 'user' ? 'User' : 'Companion'}: ${line.content}`,
    )
    .join('\n');
  const known = input.known.length
    ? input.known.map(describeKnown).join('\n')
    : '(nothing yet)';

  return `You are reading part of a conversation between a person (User) and a companion (Companion). You are looking for one thing: the shared language growing between the two of them. Not facts, not feelings, not what happened.

The user's name: ${input.userName?.trim() || '(not known)'}. The companion's name: ${input.companionName}. Calling someone by their own name is not a pet name.

ALREADY BETWEEN THEM:
${known}

Find four things.

1. "used": each numbered item above that comes up again in these lines. The name is said to them, the joke is brought back, the ritual happens. Give the item number and the line.

2. "new": shared language that starts in these lines and is not above.
- "name_for_user": something the companion calls the user instead of their name, out of affection or teasing ("trouble", "sunshine", "babe"). Not an ordinary word anyone says to anyone ("hey", "mate", "dude") unless it is plainly being used as a name for this person.
- "name_for_companion": the same, from the user to the companion.
- "joke": a moment both of them found funny or memorable, with a short handle either could say later to bring it back ("the goose", "the burnt pancake"). Only when both of them reacted to it. One person's joke that the other let pass is not one.
- "ritual": a set exchange that is particular to the two of them, such as their own way of saying goodnight ("night night, gremlin" answered with "night night"). Only words that are theirs: what anybody says ("sleep well", "good morning", "talk tomorrow", "you too") is not a ritual, however often it is said.
Give the line where it happens, the words exactly as said (a few words), and for a joke or ritual one short line saying what it refers to. Write that line in neutral words only: they, the user, the companion, and no gendered pronouns.

3. "take": for a name the user calls the companion, how the companion took it in their own reply, if these lines show it: "likes", "dislikes" or "unsure". For a numbered item, give the item number; for a new one, put "take" on the new entry.

4. Firsts, as "new" entries with "kind": "first", only for one not listed above as already happened. "words" is one of:
- "love": the first time either of them tells the other they love them, and means it. Not "love that song", not "love you guys".
- "fight": their first real argument, where one of them is genuinely upset with the other. Teasing and bickering are not one.
- "made_up": the first time they make up after a real fight.
Give the line where it happens, and for a fight one short line saying what it was about, in neutral words.

Most stretches of conversation have nothing new and nothing used. Empty lists are the common, correct answer. Do not stretch to find something.

Return JSON only, in this shape:
{"used":[{"item":1,"line":12}],"new":[{"kind":"joke","line":9,"words":"the goose","about":"a goose chased the user at the lake and both of them kept laughing about it"},{"kind":"name_for_companion","line":4,"words":"Bee","take":"unsure"},{"kind":"first","line":20,"words":"love"}],"take":[{"item":2,"take":"likes"}]}

Conversation:
${transcript}`;
}

export interface BetweenFindings {
  used: { known: number; line: number }[];
  added: {
    kind: BetweenKind;
    words: string;
    about: string | null;
    line: number;
    take: Take | null;
  }[];

  takes: { known: number; take: Take }[];
}

const GENDERED = /\b(she|her|hers|herself|he|him|his|himself)\b/i;

const GREETING_WORDS = new Set(
  (
    'good night goodnight nite nighty gn morning mornin gm evening afternoon ' +
    'sleep well tight sweet dreams rest talk tomorrow tmrw tmr later soon see ' +
    'you ya u yourself too then bye goodbye ttyl hey hi hello love xx xo x ok ' +
    'okay now going to bed the a and i im off'
  ).split(' '),
);

const SAYS_LOVE = /\b(love|luv|ily|ilu|ly)\b|\blove\s*you/i;

function ownWords(words: string): boolean {
  return words
    .toLowerCase()
    .split(/[^a-z']+/)
    .filter(Boolean)
    .some((word) => !GREETING_WORDS.has(word.replace(/'/g, '')));
}

function asLine(value: unknown, lines: number): number | null {
  return typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= lines
    ? value
    : null;
}

function asTake(value: unknown): Take | null {
  return TAKES.includes(value as Take) ? (value as Take) : null;
}

export function readBetween(
  raw: unknown,
  context: {
    lines: readonly { role: string; content?: string }[];
    known: readonly BetweenItem[];
    userName: string | null;
    companionName: string;
  },
): BetweenFindings {
  const found: BetweenFindings = { used: [], added: [], takes: [] };
  if (typeof raw !== 'object' || raw === null) return found;
  const reply = raw as Record<string, unknown>;
  const lines = context.lines.length;
  const ownNames = [context.userName, context.companionName]
    .filter((n): n is string => !!n?.trim())
    .map(keyOf);
  const entries: unknown[] = Array.isArray(reply.new) ? reply.new : [];

  const recordedFight = context.known.some(
    (k) => k.kind === 'first' && k.words === 'fight',
  );
  const fightLines = entries
    .map((entry) => entry as Record<string, unknown>)
    .filter((e) => e?.kind === 'first' && e?.words === 'fight')
    .map((e) => asLine(e.line, lines))
    .filter((line): line is number => line !== null);
  const foughtBefore = (line: number) =>
    recordedFight || fightLines.some((fight) => fight < line);

  const knownIndex = (value: unknown): number | null =>
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= context.known.length
      ? value - 1
      : null;

  for (const entry of Array.isArray(reply.used) ? reply.used : []) {
    const e = entry as Record<string, unknown>;
    const known = knownIndex(e?.item);
    const line = asLine(e?.line, lines);
    if (known === null || line === null) continue;
    if (found.used.some((u) => u.known === known)) continue;
    found.used.push({ known, line });
  }

  for (const entry of entries) {
    const e = entry as Record<string, unknown>;
    const kind = BETWEEN_KINDS.includes(e?.kind as BetweenKind)
      ? (e.kind as BetweenKind)
      : null;
    const line = asLine(e?.line, lines);
    const words =
      typeof e?.words === 'string'
        ? e.words.trim().replace(/^["']|["']$/g, '')
        : '';
    if (!kind || line === null || !words || words.length > MOST_WORDS) continue;

    if (ownNames.includes(keyOf(words))) continue;

    const role = context.lines[line - 1].role;
    if (kind === 'name_for_user' && role !== 'assistant') continue;
    if (kind === 'name_for_companion' && role !== 'user') continue;
    if (kind === 'first') {
      if (!FIRSTS.includes(words as First)) continue;
      if (words === 'made_up' && !foughtBefore(line)) continue;
      if (
        words === 'love' &&
        !SAYS_LOVE.test(context.lines[line - 1].content ?? '')
      )
        continue;
    }
    if (kind === 'ritual' && !ownWords(words)) continue;

    let about: string | null = null;
    if (kind === 'first' && words === 'fight') {
      const said = typeof e?.about === 'string' ? e.about.trim() : '';
      about =
        said && said.length <= MOST_ABOUT && !GENDERED.test(said) ? said : null;
    }
    if (kind === 'joke' || kind === 'ritual') {
      about = typeof e?.about === 'string' ? e.about.trim() : '';

      if (!about || about.length > MOST_ABOUT || GENDERED.test(about)) continue;
    }

    const already = context.known.findIndex(
      (k) => k.kind === kind && keyOf(k.words) === keyOf(words),
    );
    if (already >= 0) {
      if (!found.used.some((u) => u.known === already))
        found.used.push({ known: already, line });
      continue;
    }
    if (
      found.added.some(
        (a) => a.kind === kind && keyOf(a.words) === keyOf(words),
      )
    )
      continue;

    found.added.push({
      kind,
      words,
      about,
      line,
      take: kind === 'name_for_companion' ? asTake(e?.take) : null,
    });
  }

  for (const entry of Array.isArray(reply.take) ? reply.take : []) {
    const e = entry as Record<string, unknown>;
    const known = knownIndex(e?.item);
    const take = asTake(e?.take);
    if (known === null || !take) continue;
    if (context.known[known].kind !== 'name_for_companion') continue;
    found.takes.push({ known, take });
  }

  return found;
}

export interface Warmth {
  frustration: number;
  hurtAge?: number | null;
  askedForSpaceAge?: number | null;
}

export const SPACE_HOLDS_MS = 3 * 24 * 60 * 60 * 1000;

export function coldNow(state: Warmth, estranged: number): boolean {
  const space = state.askedForSpaceAge ?? null;
  return (
    estranged >= 0.3 ||
    state.frustration >= 60 ||
    (state.hurtAge ?? null) !== null ||
    (space !== null && space < SPACE_HOLDS_MS)
  );
}

const MOST_NAMES = 2;
const MOST_JOKES = 2;
const MOST_RITUALS = 2;

function dateIn(at: Date, zone: string): [number, number, number] {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(at);
    const get = (type: string) =>
      Number(parts.find((p) => p.type === type)?.value);
    return [get('year'), get('month') - 1, get('day')];
  } catch {
    return [at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()];
  }
}

export function agoWords(at: Date, now: Date, zone = 'UTC'): string {
  const [ay, am, ad] = dateIn(at, zone);
  const [ny, nm, nd] = dateIn(now, zone);
  const months = (ny - ay) * 12 + (nm - am);
  if (nd === ad && months >= 1 && (months < 12 || months % 12 === 0)) {
    if (months % 12 === 0) {
      const years = months / 12;
      return years === 1 ? 'a year ago today' : `${years} years ago today`;
    }
    return months === 1 ? 'a month ago today' : `${months} months ago today`;
  }

  const days = Math.round(
    (Date.UTC(ny, nm, nd) - Date.UTC(ay, am, ad)) / DAY_MS,
  );
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  if (days < 60) {
    const weeks = Math.floor(days / 7);
    return `${weeks} weeks ago`;
  }
  if (days < 365) {
    const n = Math.floor(days / 30);
    return n === 1 ? 'a month ago' : `${n} months ago`;
  }
  const years = Math.floor(days / 365);
  return years === 1 ? 'a year ago' : `${years} years ago`;
}

function onTheDay(ago: string, what: string): string | null {
  if (!ago.endsWith(' ago today')) return null;
  const since = ago.slice(0, -' ago today'.length);
  return `- Today it is ${since} since ${what}. Marking it, or not, is yours to choose.`;
}

function firstLine(item: BetweenItem, now: Date, zone: string): string {
  const ago = agoWords(new Date(bornAt(item)), now, zone);
  const day = onTheDay(
    ago,
    item.words === 'love'
      ? item.coinedBy === 'user'
        ? 'they first told you they love you'
        : 'you first told them you love them'
      : item.words === 'fight'
        ? 'your first real fight'
        : 'you first made up after a fight',
  );
  if (day) return day;
  if (item.words === 'love') {
    return item.coinedBy === 'user'
      ? `- They first told you they love you ${ago}.`
      : `- You first told them you love them ${ago}.`;
  }
  if (item.words === 'fight') {
    return `- Your first real fight was ${ago}${item.about ? ` (${item.about})` : ''}.`;
  }
  return `- You first made up after a fight ${ago}.`;
}

export function buildBetweenBlock(
  items: readonly BetweenItem[],
  options: {
    now: Date;
    cold: boolean;

    zone?: string | null;

    room?: { userName: string } | null;
  },
): string {
  const { now, cold } = options;
  const zone = options.zone || 'UTC';
  const standing = items.filter(
    (item) => statusOf(item, now) === 'established',
  );
  const byRecent = (a: BetweenItem, b: BetweenItem) =>
    lastUsed(b) - lastUsed(a);

  const forThem = standing
    .filter((i) => i.kind === 'name_for_user')
    .sort(byRecent)
    .slice(0, MOST_NAMES);
  const forHer = standing
    .filter((i) => i.kind === 'name_for_companion')
    .sort(byRecent)
    .slice(0, MOST_NAMES);
  const jokes = standing
    .filter(
      (i) => i.kind === 'joke' && now.getTime() - lastUsed(i) >= JOKE_REST_MS,
    )
    .sort(byRecent)
    .slice(0, MOST_JOKES);
  const rituals = standing
    .filter((i) => i.kind === 'ritual')
    .sort(byRecent)
    .slice(0, MOST_RITUALS);
  const firsts = standing
    .filter((i) => i.kind === 'first')
    .sort((a, b) => bornAt(a) - bornAt(b));

  if (options.room) {
    if (cold || !jokes.length) return '';
    const name = options.room.userName;
    return [
      `INSIDE JOKES WITH ${name}:`,
      `From your own chats with ${name}, which the others here were not part of. One can come up the way it would among friends, only when the moment calls for it; the others may need it explained.`,
      ...jokes.map((item) => `- "${item.words}" (${item.about}).`),
    ].join('\n');
  }

  const lines: string[] = [];
  if (forThem.length) {
    const names = forThem.map((i) => `"${i.words}"`).join(' or ');
    lines.push(
      cold
        ? `- You have your names for them (${names}), but you are not feeling warm enough to use them right now.`
        : `- You sometimes call them ${names}.`,
    );
  }
  for (const item of forHer) {
    lines.push(
      `- They call you "${item.words}". ${
        item.take === 'likes'
          ? 'You like it.'
          : item.take === 'dislikes'
            ? 'You are not keen on it, and you can say so.'
            : 'How you feel about it is up to you.'
      }`,
    );
  }
  if (!cold) {
    for (const item of jokes)
      lines.push(`- An inside joke: "${item.words}" (${item.about}).`);
    for (const item of rituals)
      lines.push(
        `- A habit of yours together: "${item.words}" (${item.about}).`,
      );
  }

  for (const item of firsts) lines.push(firstLine(item, now, zone));
  if (!lines.length) return '';

  return [
    'BETWEEN YOU:',
    'These grew out of your own conversations with them. Use one only when the moment really calls for it: most messages have none of this, and that is what keeps it worth something.',
    ...lines,
  ].join('\n');
}
