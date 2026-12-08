import { asOneOf, asRecord, extractJson } from '../common/untrusted';
import {
  ANY_HOURS,
  clean,
  driftedRegard,
  FRESH_CONVERSATION_MS,
  grounds,
  HoursWindow,
  mentionsUser,
  names,
  Party,
  pronounRule,
  Ref,
  Regard,
  referTo,
  sharedWords,
  Side,
  sideBlock,
  WorldText,
  wordsAbout,
} from './meetings';

const DAY_MS = 24 * 60 * 60 * 1000;

export const CLOSENESS_CAP = 0.6;
const TRUST_CAP = 0.6;
const TENSION_CAP = 0.6;

const STEP = 0.05;

export function catchUpDueAfter(closeness: number): number {
  const t = Math.min(1, Math.max(0, closeness / 0.4));
  return Math.round((14 - 10 * t) * DAY_MS);
}

export function inTouchChance(closeness: number): number {
  const t = Math.min(1, Math.max(0, closeness / 0.4));
  return 0.2 + 0.45 * t;
}

export function quietBackoff(quiet: number): number {
  return Math.min(7 * DAY_MS * 2 ** Math.max(0, quiet - 1), 28 * DAY_MS);
}

export interface Knowing {
  companionId: string;
  otherId: string;
  closeness: number;
  trust: number;
  tension: number;
  lastContactAt: Date;
}

export function catchUpsDue<P extends { companionId: string }>(input: {
  pairs: readonly [P, P][];
  knowing: readonly Knowing[];

  groupContact: ReadonlyMap<string, Date>;
  waitUntil: ReadonlyMap<string, Date | null>;

  lastLooked?: ReadonlyMap<string, Date | null>;
  now: Date;
}): { pair: [P, P]; waitingSince: Date }[] {
  const way = new Map(
    input.knowing.map((k) => [`${k.companionId}>${k.otherId}`, k]),
  );
  const out: { pair: [P, P]; waitingSince: Date }[] = [];
  for (const [first, second] of input.pairs) {
    const ab = way.get(`${first.companionId}>${second.companionId}`);
    const ba = way.get(`${second.companionId}>${first.companionId}`);
    if (!ab || !ba) continue;
    const key = pairKey(first.companionId, second.companionId);
    const last = Math.max(
      ab.lastContactAt.getTime(),
      ba.lastContactAt.getTime(),
      input.groupContact.get(key)?.getTime() ?? 0,
    );
    const lastAt = new Date(last);
    const closeness =
      (driftedRegard(ab, lastAt, input.now).closeness +
        driftedRegard(ba, lastAt, input.now).closeness) /
      2;
    const dueAt = new Date(last + catchUpDueAfter(closeness));
    const wait = input.waitUntil.get(key);
    if (dueAt.getTime() > input.now.getTime()) continue;
    if (wait && wait.getTime() > input.now.getTime()) continue;

    const looked = input.lastLooked?.get(key)?.getTime() ?? 0;
    out.push({
      pair: [first, second],
      waitingSince: new Date(Math.max(dueAt.getTime(), looked)),
    });
  }
  return out.sort(
    (x, y) => x.waitingSince.getTime() - y.waitingSince.getTime(),
  );
}

export function catchUpPairs(
  parties: readonly Party[],
  now: Date,
): [Party, Party][] {
  const fresh = now.getTime() - FRESH_CONVERSATION_MS;
  const byId = new Map<string, Party>();
  for (const p of parties) {
    if (p.began.getTime() > fresh) continue;
    if (!byId.has(p.companionId)) byId.set(p.companionId, p);
  }
  const people = [...byId.values()].sort((x, y) =>
    x.companionId < y.companionId ? -1 : 1,
  );
  const pairs: [Party, Party][] = [];
  for (let i = 0; i < people.length; i++) {
    for (let j = i + 1; j < people.length; j++) {
      const [first, second] = [people[i], people[j]];
      if (first.worldId !== second.worldId) continue;
      if (!first.lately && !second.lately) continue;
      pairs.push([first, second]);
    }
  }
  return pairs;
}

export function whoseToSay(
  said: { subject?: unknown; detail?: unknown; person?: unknown },
  known: readonly string[],
): string | null {
  const person = typeof said.person === 'string' ? said.person.trim() : '';
  const exact = known.find((n) => n.toLowerCase() === person.toLowerCase());
  if (person && exact) return exact;
  const text = [said.subject, said.detail]
    .filter((v): v is string => typeof v === 'string')
    .join(' \n ');
  for (const name of known) {
    const word = new RegExp(
      `(?<![\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}-])(?!\\s+\\p{Lu})`,
      'u',
    );
    if (word.test(text)) return name;
  }
  return null;
}

export function pairKey(a: string, b: string): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

export function pickDue<T>(
  due: readonly { pair: T; waitingSince: Date }[],
  random: () => number = Math.random,
): T | null {
  if (!due.length) return null;
  const first = due[0].waitingSince.getTime();
  const near = due.filter((d) => d.waitingSince.getTime() - first < DAY_MS);
  return near[Math.min(near.length - 1, Math.floor(random() * near.length))]
    .pair;
}

const CLOSER = ['further', 'same', 'closer'] as const;
const MORE = ['less', 'same', 'more'] as const;

export interface CatchUpTake {
  knowsAs: string;
  closer: (typeof CLOSER)[number];
  trust: (typeof MORE)[number];
  friction: (typeof MORE)[number];
  take: string;
}

const clamp = (v: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, v));

export function afterCatchUp(r: Regard, take: CatchUpTake): Regard {
  const closeness =
    take.closer === 'closer'
      ? STEP * (1 - r.closeness / CLOSENESS_CAP)
      : take.closer === 'further'
        ? -STEP
        : 0;
  const trust =
    take.trust === 'more'
      ? STEP * (1 - Math.max(0, r.trust) / TRUST_CAP)
      : take.trust === 'less'
        ? -STEP
        : 0;
  const tension =
    take.friction === 'more' ? STEP : take.friction === 'less' ? -STEP : 0;
  return {
    closeness: clamp(r.closeness + closeness, 0, CLOSENESS_CAP),
    trust: clamp(r.trust + trust, -TRUST_CAP, TRUST_CAP),
    tension: clamp(r.tension + tension, 0, TENSION_CAP),
  };
}

export interface Together {
  stories: readonly {
    when: string;
    medium: 'text' | 'in_person' | null;
    summary: string;
  }[];

  aToB: { knowsAs: string; feels: string };
  bToA: { knowsAs: string; feels: string };
}

export const RECENT_STORIES = 3;

export function buildCatchUpPrompt(
  world: WorldText,
  a: Side,
  b: Side,
  together: Together,
  numbers: readonly Ref[] = [],
  hours: HoursWindow = ANY_HOURS,
): string {
  const keys = `"${a.name}" and "${b.name}"`;
  const byText = numbers.length
    ? `\nNUMBERS:\n${numbers.map((n) => `${n.ref}. ${n.line}`).join('\n')}\n`
    : '';
  const history = together.stories
    .map(
      (s) =>
        `- ${s.when}${s.medium === 'text' ? ', by text' : s.medium === 'in_person' ? ', in person' : ''}: ${s.summary.replace(/\s+$/, '')}`,
    )
    .join('\n');
  return `You decide whether two people who already know each other were in touch lately, and if they were, what happened. Most of the time the honest answer is no: people who know each other a little do not talk every week, and even close friends have whole weeks of their own.

THE WORLD: ${world.name}. ${world.description}
${world.rules}

${sideBlock(a)}

${sideBlock(b)}
${byText}
THEIR HISTORY (settled; nothing else has ever happened between them):
${history}

WHO THEY ARE TO EACH OTHER NOW:
- To ${a.name}, ${b.name} is ${together.aToB.knowsAs.replace(/\.$/, '')}. As ${a.name} would put it: ${together.aToB.feels}.
- To ${b.name}, ${a.name} is ${together.bToA.knowsAs.replace(/\.$/, '')}. As ${b.name} would put it: ${together.bToA.feels}.

Say yes only if all of this holds:
- It already happened, between ${hours.least} and ${hours.most} hours ago, at a time both of them were awake and free in the days above.
- Not while either was doing something their days already say (a D line with a time), unless that is where it happened: then that D line is part of the grounds.${
    numbers.length
      ? `
- By text, wherever each of them is: one of them has the other's number (NUMBERS above), texted, and the other answered -- a short exchange. Cite the N line for both.`
      : ''
  }
- In person: both had a concrete reason to be in the same place then, in something listed above -- the same city, free at the same time -- the way friends run into each other or meet up. Living in different cities rules it out unless a line already has one of them there. Their history is a reason to get in touch, never a reason to be somewhere.
- Nothing has to be invented: no new job, trip, hobby, mutual friend or shared past beyond the history above.
- Nobody else is part of it.
- It is ordinary: catching up, a small plan, a joke, a favour. Nothing dramatic.

Answer with JSON only.

If they were not in touch: {"kept": false, "why": "one short line"}

If they were:
{
  "kept": true,
  "how": ${numbers.length ? '"text" | "in person"' : '"in person"'},
  "hours_ago": a whole number from ${hours.least} to ${hours.most},${
    a.hasNumber && b.hasNumber
      ? `\n  "swapped_numbers": true only if they met in person, got on, and swapped numbers, else false,`
      : ''
  }
  "grounds": {"${a.name}": ["the F, S, D or N lines that put ${a.name} there"], "${b.name}": ["the same for ${b.name}"]},
  "summary": "What happened, by name: for a text, one sentence of what they said; in person, two at most. Only what both of them saw or heard, nothing private about either life. ${pronounRule(a, b)}",
${catchUpTakeBlock(a, b)},
${catchUpTakeBlock(b, a)}
}

Most contact changes nothing between two people: "same" unless something in what happened gives a reason. The keys are exactly ${keys}. Each take is that person's own, said to them as "you" and about the other one.`;
}

function catchUpTakeBlock(self: Side, other: Side): string {
  return `  "${self.name}": {
    "knows_as": "who ${other.name} is to ${self.name} now, a short phrase. ${referTo(other)}",
    "closer": "further" | "same" | "closer",
    "trust": "less" | "same" | "more",
    "friction": "less" | "same" | "more",
    "take": "One sentence said to ${self.name} as you, starting with You, about it. ${referTo(other)}"
  }`;
}

export type CatchUpAnswer =
  | { kept: false }
  | {
      kept: true;
      hoursAgo: number;
      summary: string;
      medium: 'text' | 'in_person';
      grounds: { a: Ref[]; b: Ref[] };
      a: CatchUpTake;
      b: CatchUpTake;

      swapped: boolean;
    };

function catchUpTake(
  value: unknown,
  self: Side,
  other: Side,
): CatchUpTake | null {
  const allowed = wordsAbout(other);
  const record = asRecord(value);
  if (!record) return null;
  const knowsAs = clean(record.knows_as, 80, allowed);
  const closer = asOneOf(record.closer, CLOSER);
  const trust = asOneOf(record.trust, MORE);
  const friction = asOneOf(record.friction, MORE);
  const take = clean(record.take, 240, allowed);
  if (!knowsAs || !closer || !trust || !friction || !take) return null;
  if (!/^You\b/.test(take)) return null;
  if (names(take, self.name) || names(knowsAs, self.name)) return null;
  return { knowsAs, closer, trust, friction, take };
}

export function toCatchUpAnswer(
  raw: string,
  a: Side,
  b: Side,
  userNames: readonly string[] = [],
  numbers: readonly Ref[] = [],
  window: HoursWindow = ANY_HOURS,
): CatchUpAnswer | null {
  const record = asRecord(extractJson(raw, 'object'));
  if (!record) return null;
  if (record.kept === false) return { kept: false };
  if (record.kept !== true) return null;

  const hours = record.hours_ago;
  if (
    typeof hours !== 'number' ||
    !Number.isInteger(hours) ||
    hours < window.least ||
    hours > window.most
  ) {
    return null;
  }
  const how = record.how;
  if (how !== 'text' && how !== 'in person') return null;
  const byText = how === 'text';
  if (byText && !numbers.length) return null;

  const summary = clean(record.summary, 400, sharedWords(a, b));
  if (!summary) return null;
  for (const side of [a, b]) {
    if (!names(summary, side.name)) return null;
  }

  const cited = asRecord(record.grounds);
  const groundsA = cited ? grounds(cited[a.name], a, numbers) : null;
  const groundsB = cited ? grounds(cited[b.name], b, numbers) : null;
  if (!groundsA || !groundsB) return null;

  const cites = (refs: Ref[]) => refs.some((r) => r.ref.startsWith('N'));
  const there = (refs: Ref[]) => refs.some((r) => !r.ref.startsWith('N'));
  if (
    byText
      ? !(cites(groundsA) && cites(groundsB))
      : !(there(groundsA) && there(groundsB))
  ) {
    return null;
  }

  const takeA = catchUpTake(record[a.name], a, b);
  const takeB = catchUpTake(record[b.name], b, a);
  if (!takeA || !takeB) return null;

  const said = [summary, takeA.take, takeA.knowsAs, takeB.take, takeB.knowsAs];
  if (said.some((text) => mentionsUser(text, userNames))) return null;

  return {
    kept: true,
    hoursAgo: hours,
    summary,
    medium: byText ? 'text' : 'in_person',
    grounds: { a: groundsA, b: groundsB },
    a: takeA,
    b: takeB,
    swapped:
      !byText &&
      record.swapped_numbers === true &&
      Boolean(a.hasNumber && b.hasNumber) &&
      takeA.closer !== 'further' &&
      takeB.closer !== 'further',
  };
}
