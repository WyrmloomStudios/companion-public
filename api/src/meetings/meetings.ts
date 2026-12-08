import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';

import { asOneOf, asRecord, extractJson } from '../common/untrusted';
import { nameKey } from '../people/people';

dayjs.extend(utc);
dayjs.extend(timezone);

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export const MEET_ACTIVE_MS = 14 * DAY_MS;

export const LOOK_BUDGET_MS = 20 * HOUR_MS;

export const MEET_COOLDOWN_MS = 14 * DAY_MS;

export const FRESH_CONVERSATION_MS = 2 * HOUR_MS;

export const RETRY_AFTER_MS = 3 * DAY_MS;

export const FIRST_NO_MS = 21 * DAY_MS;
export const LONGEST_NO_MS = 120 * DAY_MS;

export const HOURS_AGO = { min: 1, max: 30 } as const;

export interface HoursWindow {
  least: number;
  most: number;
}

export const ANY_HOURS: HoursWindow = {
  least: HOURS_AGO.min,
  most: HOURS_AGO.max,
};

export function shiftDate(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) + days * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

const ALWAYS: [Date, Date] = [new Date(-8.64e15), new Date(8.64e15)];

export function drawnWeek(drawnFor: string | null, zone: string): [Date, Date] {
  if (!drawnFor) return ALWAYS;
  return [
    dayjs.tz(`${drawnFor} 00:00`, zone).toDate(),
    dayjs.tz(`${shiftDate(drawnFor, 7)} 00:00`, zone).toDate(),
  ];
}

export function hoursWindow(
  sides: readonly { began: Date; zone: string; drawn: [Date, Date] }[],
  now: Date,
): HoursWindow | null {
  let after = -Infinity;
  let from = -Infinity;
  let latest = now.getTime() - HOURS_AGO.min * HOUR_MS;
  for (const side of sides) {
    const today = dayjs(now).tz(side.zone).format('YYYY-MM-DD');
    const yesterday = dayjs.tz(`${shiftDate(today, -1)} 00:00`, side.zone);
    after = Math.max(after, side.began.getTime());
    from = Math.max(from, yesterday.valueOf(), side.drawn[0].getTime());
    latest = Math.min(latest, side.drawn[1].getTime() - 1);
  }
  const least = Math.max(
    HOURS_AGO.min,
    Math.ceil((now.getTime() - latest) / HOUR_MS),
  );
  const most = Math.min(
    HOURS_AGO.max,
    Math.ceil((now.getTime() - after) / HOUR_MS) - 1,
    Math.floor((now.getTime() - from) / HOUR_MS),
  );
  return least <= most ? { least, most } : null;
}

const DAY_SLACK_MS = 30 * 60 * 1000;

export interface Busy {
  ref?: string;
  start: Date;
  end: Date;
}

export function fitsTheDays(
  at: Date,
  busy: readonly Busy[],
  cited: readonly Ref[],
): boolean {
  const grounds = new Set(cited.map((c) => c.ref));
  const t = at.getTime();
  return busy.every(
    (b) =>
      (b.ref !== undefined && grounds.has(b.ref)) ||
      t < b.start.getTime() - DAY_SLACK_MS ||
      t > b.end.getTime() + DAY_SLACK_MS,
  );
}

export function busyFrom(
  date: string,
  from: string,
  until: string | null,
  zone: string,
): { start: Date; end: Date } {
  const start = dayjs.tz(`${date} ${from}`, zone);
  const minutes = (time: string) => {
    const [h, m] = time.split(':').map(Number);
    return h * 60 + m;
  };
  const length = until ? (minutes(until) - minutes(from) + 1440) % 1440 : 0;
  return {
    start: start.toDate(),
    end: start.add(length, 'minute').toDate(),
  };
}

export function nextLookAfterNo(looks: number, now: Date): Date {
  const wait = Math.min(
    FIRST_NO_MS * 2 ** Math.max(0, looks - 1),
    LONGEST_NO_MS,
  );
  return new Date(now.getTime() + wait);
}

export function ordered(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

export function pick<T>(
  pairs: readonly T[],
  random: () => number = Math.random,
): T | null {
  if (!pairs.length) return null;
  return pairs[Math.min(pairs.length - 1, Math.floor(random() * pairs.length))];
}

export interface Party {
  companionId: string;
  name: string;
  worldId: string;

  conversationId: string | null;

  profileId: string | null;

  began: Date;

  lately: boolean;

  hasNumber?: boolean;
}

export function eligiblePairs(input: {
  parties: readonly Party[];
  met: readonly { companionId: string; otherId: string; metAt: Date }[];
  looks: readonly {
    firstId: string;
    secondId: string;
    nextLookAt: Date | null;
  }[];
  names: readonly { companionId: string; nameKey: string }[];
  now: Date;
}): [Party, Party][] {
  const { now } = input;
  const key = (a: string, b: string) => ordered(a, b).join(':');

  const metPairs = new Set(input.met.map((m) => key(m.companionId, m.otherId)));
  const cooldown = now.getTime() - MEET_COOLDOWN_MS;
  const justMet = new Set(
    input.met
      .filter((m) => m.metAt.getTime() > cooldown)
      .flatMap((m) => [m.companionId, m.otherId]),
  );
  const waiting = new Set(
    input.looks
      .filter((l) => l.nextLookAt && l.nextLookAt.getTime() > now.getTime())
      .map((l) => key(l.firstId, l.secondId)),
  );
  const knows = new Set(
    input.names.map((n) => `${n.companionId}:${n.nameKey}`),
  );
  const fresh = now.getTime() - FRESH_CONVERSATION_MS;

  const byId = new Map<string, Party>();
  for (const a of input.parties) {
    if (justMet.has(a.companionId)) continue;
    if (a.began.getTime() > fresh) continue;
    if (!byId.has(a.companionId)) byId.set(a.companionId, a);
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
      const k = key(first.companionId, second.companionId);
      if (metPairs.has(k) || waiting.has(k)) continue;
      if (
        knows.has(`${first.companionId}:${nameKey(second.name)}`) ||
        knows.has(`${second.companionId}:${nameKey(first.name)}`)
      ) {
        continue;
      }
      pairs.push([first, second]);
    }
  }
  return pairs;
}

export interface Ref {
  ref: string;
  line: string;

  factId?: string;
}

export interface Side {
  id: string;
  name: string;

  identity: string;
  from: string | null;
  timezone: string;

  zoneAuthored: boolean;

  hasNumber?: boolean;

  away?: { place: string; why: string } | null;

  pronouns: string | null;

  localNow: string;
  facts: Ref[];
  plan: Ref[];

  days: Ref[];
}

export function mentionsUser(
  text: string,
  userNames: readonly string[],
): boolean {
  if (/\b(the|your) user\b/i.test(text)) return true;
  return userNames.some(
    (name) =>
      name.trim().length > 0 &&
      new RegExp(
        `(?<![\\p{L}\\p{N}])${escape(name.trim())}(?![\\p{L}\\p{N}])`,
        'iu',
      ).test(text),
  );
}

export interface WorldText {
  name: string;
  description: string;
  rules: string;
}

export function sideBlock(side: Side): string {
  const out = [
    side.name.toUpperCase(),
    `${side.name}, ${side.identity.replace(/\.$/, '')}.`,
  ];
  if (side.from) out.push(`From: ${side.from.replace(/\.$/, '')}.`);

  if (side.away) {
    out.push(
      `Where they are: away from home in ${side.away.place}, for ${side.away.why} -- the ${side.timezone} time zone, where it is now ${side.localNow}.`,
    );
  } else {
    out.push(
      side.zoneAuthored
        ? `Where they are: the ${side.timezone} time zone, where it is now ${side.localNow}.`
        : `For them it is now ${side.localNow}.`,
    );
  }
  if (side.pronouns) out.push(`Pronouns: ${side.pronouns}.`);
  out.push(`What is true in their life (written to them, as "you"):`);
  out.push(
    ...(side.facts.length
      ? side.facts.map((f) => `${f.ref}. ${f.line}`)
      : ['- (nothing listed)']),
  );
  out.push(
    `Their week, yesterday and today, in their own clock ("busy" is private, and they were not free then):`,
  );
  out.push(
    ...(side.plan.length
      ? side.plan.map((p) => `${p.ref}. ${p.line}`)
      : ['- (nothing planned)']),
  );
  out.push(`What happened in their days (written to them, as "you"):`);
  out.push(
    ...(side.days.length
      ? side.days.map((d) => `${d.ref}. ${d.line}`)
      : ['- (nothing recorded)']),
  );
  return out.join('\n');
}

export function numberRefs(
  numbers: readonly {
    holder: string;
    whose: string;
    how: 'given' | 'swapped' | 'group';
  }[],
): Ref[] {
  return numbers.map((n, i) => ({
    ref: `N${i + 1}`,
    line: `${n.holder} has ${n.whose}'s number${n.how === 'given' ? ', given to them by someone' : ''}.`,
  }));
}

export function buildLookPrompt(
  world: WorldText,
  a: Side,
  b: Side,
  numbers: readonly Ref[] = [],
  hours: HoursWindow = ANY_HOURS,
): string {
  const keys = `"${a.name}" and "${b.name}"`;
  const byText = numbers.length
    ? `\nNUMBERS:\n${numbers.map((n) => `${n.ref}. ${n.line}`).join('\n')}\n`
    : '';
  return `You decide whether two people in the same world have already crossed paths, and if they have, what happened. Most of the time the honest answer is no: two people with separate lives do not meet just because they could.

THE WORLD: ${world.name}. ${world.description}
${world.rules}

${sideBlock(a)}

${sideBlock(b)}
${byText}
Say yes only if all of this holds:
- It already happened, between ${hours.least} and ${hours.most} hours ago, at a time both of them were free and awake in the days above.
- Not while either was doing something their days already say (a D line with a time), unless that is where it happened: then that D line is part of the grounds.
- Both had a concrete reason to be there, in something listed above. In person: the same city at the same time -- a party, a shop, a bar, the gym, a show, a trip one of them is on -- the way strangers do cross paths. Online: a place both of their lines already put them in. Living in different cities rules out meeting in person unless a line already has one of them there.
- Nothing has to be invented to make it happen: no new job, trip, hobby, mutual friend or shared past.${
    numbers.length
      ? `
- Or by text, wherever each of them is: one of them has the other's number (NUMBERS above), and the one who has it sent a first message at a time they were awake. Cite the N line as grounds for both, and say it was by text.`
      : ''
  }
- Nobody else is part of it.
- It is a first meeting: short and ordinary. They may like each other a little or not much; nobody becomes close, and nothing dramatic happens.

Answer with JSON only.

If they have not met: {"met": false, "why": "one short line"}

If they have:
{
  "met": true,
  "hours_ago": a whole number from ${hours.least} to ${hours.most},${
    numbers.length ? `\n  "by_text": true if it was a text, false if not,` : ''
  }
${
  a.hasNumber && b.hasNumber
    ? `  "swapped_numbers": true only if they took to each other and swapped numbers, else false,\n`
    : ''
}
  "grounds": {"${a.name}": ["the F, S or D lines that put ${a.name} there"], "${b.name}": ["the same for ${b.name}"]},
  "summary": "Two or three sentences of what happened, by name. Only what both of them saw or heard, nothing private about either life. ${pronounRule(a, b)}",
${takeBlock(a, b)},
${takeBlock(b, a)}
}

The keys are exactly ${keys}. Each take is that person's own, said to them as "you" and about the other one.`;
}

export function pronounRule(a: Side, b: Side): string {
  return sharedWords(a, b)
    ? 'Name them, or use the pronouns listed for them.'
    : `Name them, or use "they": their pronouns are not the same, so no gendered word at all.`;
}

export function referTo(other: Side): string {
  return wordsOf(other.pronouns)
    ? `Refer to ${other.name} by name or by ${other.name}'s pronouns.`
    : `Refer to ${other.name} by name or as "they".`;
}

function takeBlock(self: Side, other: Side): string {
  return `  "${self.name}": {
    "knows_as": "who ${other.name} is to ${self.name} now, a short phrase such as 'someone from the climbing gym'. ${referTo(other)}",
    "took_to": "not really" | "a little" | "quite",
    "trust": "wary" | "neutral" | "inclined",
    "friction": "none" | "a little",
    "take": "One sentence said to ${self.name} as you, starting with You, about meeting ${other.name}. ${referTo(other)}"
  }`;
}

const FEMININE =
  /\b(she|her|hers|herself|woman|women|girl|girls|lady|ladies|gal|gals|ms|mrs|madam|girlfriend|wife)\b/i;
const MASCULINE =
  /\b(he|him|his|himself|man|men|boy|boys|guy|guys|gentleman|gentlemen|dude|mr|sir|boyfriend|husband)\b/i;

export type Words = 'feminine' | 'masculine';

function wordsOf(pronouns: string | null): Words | null {
  if (!pronouns) return null;
  const feminine = FEMININE.test(pronouns);
  const masculine = MASCULINE.test(pronouns);
  if (feminine && !masculine) return 'feminine';
  if (masculine && !feminine) return 'masculine';
  return null;
}

export function sharedWords(a: Side, b: Side): Words | null {
  const mine = wordsOf(a.pronouns);
  return mine && mine === wordsOf(b.pronouns) ? mine : null;
}

export function wordsAbout(other: Side): Words | null {
  return wordsOf(other.pronouns);
}

function misgenders(text: string, allowed: Words | null): boolean {
  if (allowed !== 'feminine' && FEMININE.test(text)) return true;
  if (allowed !== 'masculine' && MASCULINE.test(text)) return true;
  return false;
}
const TOOK_TO = ['not really', 'a little', 'quite'] as const;
const TRUST = ['wary', 'neutral', 'inclined'] as const;
const FRICTION = ['none', 'a little'] as const;

export interface SideTake {
  knowsAs: string;
  tookTo: (typeof TOOK_TO)[number];
  trust: (typeof TRUST)[number];
  friction: (typeof FRICTION)[number];
  take: string;
}

export type LookAnswer =
  | { met: false }
  | {
      met: true;
      hoursAgo: number;
      summary: string;

      grounds: { a: Ref[]; b: Ref[] };
      a: SideTake;
      b: SideTake;

      byText: boolean;

      swapped: boolean;
    };

export function clean(
  value: unknown,
  max: number,
  allowed: Words | null,
): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || text.length > max || misgenders(text, allowed)) return null;
  return text;
}

export function names(text: string, name: string): boolean {
  return new RegExp(
    `(?<![\\p{L}\\p{N}])${escape(name)}(?![\\p{L}\\p{N}])`,
    'u',
  ).test(text);
}

function sideTake(value: unknown, self: Side, other: Side): SideTake | null {
  const allowed = wordsAbout(other);
  const record = asRecord(value);
  if (!record) return null;
  const knowsAs = clean(record.knows_as, 80, allowed);
  const tookTo = asOneOf(record.took_to, TOOK_TO);
  const trust = asOneOf(record.trust, TRUST);
  const friction = asOneOf(record.friction, FRICTION);
  const take = clean(record.take, 240, allowed);
  if (!knowsAs || !tookTo || !trust || !friction || !take) return null;

  if (!/^You\b/.test(take)) return null;
  if (names(take, self.name) || names(knowsAs, self.name)) return null;
  return { knowsAs, tookTo, trust, friction, take };
}

export function grounds(
  value: unknown,
  side: Side,
  shared: readonly Ref[] = [],
): Ref[] | null {
  if (!Array.isArray(value)) return null;
  const known = new Map(
    [...side.facts, ...side.plan, ...side.days, ...shared].map((r) => [
      r.ref.toUpperCase(),
      r,
    ]),
  );

  const cited = value
    .filter((v): v is string => typeof v === 'string')
    .map((v) => /^\s*([FSDN]\d+)/i.exec(v)?.[1])
    .map((ref) => (ref ? known.get(ref.toUpperCase()) : undefined))
    .filter((r): r is Ref => r !== undefined);
  return cited.length ? [...new Set(cited)] : null;
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function toLookAnswer(
  raw: string,
  a: Side,
  b: Side,
  userNames: readonly string[] = [],
  numbers: readonly Ref[] = [],
  window: HoursWindow = ANY_HOURS,
): LookAnswer | null {
  const record = asRecord(extractJson(raw, 'object'));
  if (!record) return null;
  if (record.met === false) return { met: false };
  if (record.met !== true) return null;

  const hours = record.hours_ago;
  if (
    typeof hours !== 'number' ||
    !Number.isInteger(hours) ||
    hours < window.least ||
    hours > window.most
  ) {
    return null;
  }

  const summary = clean(record.summary, 600, sharedWords(a, b));
  if (!summary) return null;
  for (const side of [a, b]) {
    if (!names(summary, side.name)) return null;
  }

  const cited = asRecord(record.grounds);
  const groundsA = cited ? grounds(cited[a.name], a, numbers) : null;
  const groundsB = cited ? grounds(cited[b.name], b, numbers) : null;
  if (!groundsA || !groundsB) return null;

  const takeA = sideTake(record[a.name], a, b);
  const takeB = sideTake(record[b.name], b, a);
  if (!takeA || !takeB) return null;

  const byText = record.by_text === true;
  if (byText && !numbers.length) return null;

  const cites = (refs: Ref[]) => refs.some((r) => r.ref.startsWith('N'));
  if (byText !== (cites(groundsA) && cites(groundsB))) {
    if (byText || cites(groundsA) || cites(groundsB)) return null;
  }

  const said = [summary, takeA.take, takeA.knowsAs, takeB.take, takeB.knowsAs];
  if (said.some((text) => mentionsUser(text, userNames))) return null;

  return {
    met: true,
    hoursAgo: hours,
    summary,
    grounds: { a: groundsA, b: groundsB },
    a: takeA,
    b: takeB,
    byText,

    swapped:
      record.swapped_numbers === true &&
      Boolean(a.hasNumber && b.hasNumber) &&
      takeA.tookTo !== 'not really' &&
      takeB.tookTo !== 'not really',
  };
}

export interface Regard {
  closeness: number;
  trust: number;
  tension: number;
}

export function regardOf(take: SideTake): Regard {
  return {
    closeness: { 'not really': 0, 'a little': 0.05, quite: 0.1 }[take.tookTo],
    trust: { wary: -0.1, neutral: 0, inclined: 0.15 }[take.trust],
    tension: { none: 0, 'a little': 0.1 }[take.friction],
  };
}

export function regardWords(
  r: Regard,
  since: { caughtUp?: boolean; quietDays?: number } = {},
): string {
  const settled = since.caughtUp || (since.quietDays ?? 0) >= 14;
  const parts = [
    settled
      ? r.closeness >= 0.35
        ? 'you are close'
        : r.closeness >= 0.2
          ? 'you are friends'
          : r.closeness >= 0.08
            ? 'you get on'
            : r.closeness >= 0.03
              ? 'you know them a little'
              : 'you know them, though not well'
      : r.closeness >= 0.08
        ? 'you got on, though you have only just met'
        : r.closeness >= 0.03
          ? 'you know them a little'
          : 'you barely know them',
  ];
  if (r.trust <= -0.2) parts.push('you do not trust them');
  else if (r.trust < 0) parts.push('you are a little wary of them');
  else if (r.trust >= 0.3) parts.push('you trust them');
  else if (r.trust > 0) parts.push('you are inclined to trust them');
  if (r.tension >= 0.2) parts.push('things are strained between you');
  else if (r.tension > 0)
    parts.push(
      settled ? 'there is a little friction' : 'there was a little friction',
    );
  if ((since.quietDays ?? 0) >= 30) {
    parts.push('you have not been in touch for a while');
  }
  return parts.join(', ');
}

const QUIET_GRACE_MS = 30 * DAY_MS;

const DRIFT_HALF_LIFE_MS = 120 * DAY_MS;

export function driftedRegard(r: Regard, lastContact: Date, at: Date): Regard {
  const quiet = at.getTime() - lastContact.getTime() - QUIET_GRACE_MS;
  if (quiet <= 0) return r;
  return { ...r, closeness: r.closeness * 0.5 ** (quiet / DRIFT_HALF_LIFE_MS) };
}

export interface Met {
  id?: string;
  name: string;
  knowsAs: string;
  regard: Regard;
  metAt: Date;
  summary: string;

  take: string;

  lastContactAt?: Date;

  lately?: {
    at: Date;
    medium: 'text' | 'in_person';
    summary: string;
    take: string;
  };
}

export function feelsNow(m: Met, now: Date): string {
  const last = m.lastContactAt ?? m.metAt;
  return regardWords(driftedRegard(m.regard, last, now), {
    caughtUp: m.lately !== undefined,
    quietDays: Math.floor((now.getTime() - last.getTime()) / DAY_MS),
  });
}

export function dayBounds(date: string, zone: string): [Date, Date] {
  const next = dayjs(date).add(1, 'day').format('YYYY-MM-DD');
  return [dayjs.tz(date, zone).toDate(), dayjs.tz(next, zone).toDate()];
}

export function localDateIn(
  zone: string | null | undefined,
): (at: Date) => string {
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone ?? 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
  } catch {
    format = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC' });
  }
  return (at) => format.format(at);
}

export function whenMet(
  metAt: Date,
  now: Date,
  localDate: (at: Date) => string,
): string {
  const days = Math.round(
    (Date.parse(localDate(now)) - Date.parse(localDate(metAt))) / DAY_MS,
  );
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.round(days / 7)} weeks ago`;
  return `${Math.round(days / 30)} months ago`;
}

export function metLines(
  met: readonly Met[],
  now: Date,
  localDate: (at: Date) => string,
): string[] {
  const last = (m: Met) => (m.lastContactAt ?? m.metAt).getTime();
  return [...met]
    .sort((x, y) => last(y) - last(x))
    .map((m) => {
      const lately = m.lately
        ? ` Lately (${whenMet(m.lately.at, now, localDate)}, ${
            m.lately.medium === 'text' ? 'by text' : 'in person'
          }): ${m.lately.summary.replace(/\s+$/, '')} ${m.lately.take.replace(/\s+$/, '')}`
        : '';
      return `- ${m.name}, ${m.knowsAs.replace(/\.$/, '')}. You met ${whenMet(
        m.metAt,
        now,
        localDate,
      )}: ${m.summary.replace(/\s+$/, '')} ${m.take.replace(/\s+$/, '')}${lately} For now ${feelsNow(m, now)}.`;
    });
}

export function buildMetBlock(lines: readonly string[]): string {
  if (!lines.length) return '';
  return `PEOPLE YOU HAVE MET (what happened is settled and stays as it is; their life is their own, so never invent facts about them or more time spent together; mention them only when it comes up):
${lines.join('\n')}`;
}

export function meetingConstraint(localTimes: readonly string[]): string {
  if (!localTimes.length) return '';
  return `ALREADY ACCOUNTED FOR: around ${localTimes.join(' and ')} they were busy for a while. Leave that time out and do not write about it.`;
}
