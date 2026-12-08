import { asOneOf, asRecord, asString } from '../common/untrusted';

export type LearnedFrom = 'told' | 'looked_up' | 'lived';

export type Shelf = 'days' | 'weeks' | 'months' | 'never';

const SHELVES: readonly Shelf[] = ['days', 'weeks', 'months', 'never'];

const DAY_MS = 24 * 60 * 60 * 1000;

const SHELF_LIFE: Record<Exclude<Shelf, 'never'>, number> = {
  days: 3 * DAY_MS,
  weeks: 28 * DAY_MS,
  months: 180 * DAY_MS,
};

export function expiresAt(shelf: Shelf, now: number): Date | null {
  return shelf === 'never' ? null : new Date(now + SHELF_LIFE[shelf]);
}

export interface Learned {
  subject: string;

  fact: string;
  source: LearnedFrom;

  shelf: Shelf;

  correctsIndex?: number;
}

export const SOURCES: readonly LearnedFrom[] = ['told', 'looked_up', 'lived'];

const MOST_PER_BATCH = 6;

const MAX_SUBJECT = 60;
const MAX_FACT = 240;

function toLearned(value: unknown, knownCount: number): Learned | null {
  const record = asRecord(value);
  if (!record) return null;

  const subject = asString(record.subject, MAX_SUBJECT);
  const fact = asString(record.fact, MAX_FACT);
  const source = asOneOf(record.source, SOURCES);

  if (!subject || !fact || !source) return null;

  const shelf = asOneOf(record.shelf, SHELVES) ?? 'never';

  if (ADDRESSES_HER.test(fact)) return null;

  const raw = record.correctsIndex;
  const correctsIndex =
    typeof raw === 'number' &&
    Number.isInteger(raw) &&
    raw >= 1 &&
    raw <= knownCount
      ? raw
      : undefined;

  return { subject, fact, source, shelf, correctsIndex };
}

const ADDRESSES_HER = /^\s*(you|your)\b/i;

export function toLearnedList(value: unknown, knownCount = 0): Learned[] {
  if (!Array.isArray(value)) return [];

  const kept: Learned[] = [];
  const seen = new Set<string>();

  for (const entry of value) {
    const learned = toLearned(entry, knownCount);
    if (!learned) continue;

    const key = learned.fact.toLowerCase().replace(/\s+/g, ' ').trim();
    if (seen.has(key)) continue;
    seen.add(key);

    kept.push(learned);
    if (kept.length >= MOST_PER_BATCH) break;
  }

  return kept;
}

export const MOST_FROM_LOOKUPS = 8;

export function chooseForPrompt<T extends { source: LearnedFrom }>(
  rows: readonly T[],
  most = MOST_IN_A_PROMPT,
  mostFromLookups = MOST_FROM_LOOKUPS,
): T[] {
  const kept: T[] = [];
  const spare: T[] = [];
  let lookups = 0;

  for (const row of rows) {
    if (kept.length >= most) break;

    if (row.source === 'looked_up') {
      if (lookups >= mostFromLookups) {
        spare.push(row);
        continue;
      }
      lookups += 1;
    }

    kept.push(row);
  }

  for (const row of spare) {
    if (kept.length >= most) break;
    kept.push(row);
  }

  return kept;
}

export const MOST_IN_A_PROMPT = 20;

export function renderKnowledge(
  known: readonly { fact: string; source: LearnedFrom }[],
): string {
  if (known.length === 0) return '';

  const heading: Record<LearnedFrom, string> = {
    told: 'THINGS THEY HAVE TOLD YOU:',
    looked_up: 'THINGS YOU LOOKED UP:',
    lived: 'THINGS YOU WERE THERE FOR:',
  };

  const out: string[] = [];

  for (const source of SOURCES) {
    const lines = known.filter((k) => k.source === source);
    if (lines.length === 0) continue;

    out.push(heading[source]);
    for (const line of lines) out.push(`- ${line.fact}`);
    out.push('');
  }

  out.push(
    'You know these the way anyone knows things. Do not recite them, do not',
    'thank them for telling you, and do not pretend to have found out for',
    'yourself something they told you.',
  );

  return out.join('\n');
}
