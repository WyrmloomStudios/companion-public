import { asOneOf, asRecord, asString } from '../common/untrusted';
import { EndReason, LifeChange, LifeFact, NewFact } from './life';

export interface ProposedChange {
  reason: string;
  starts: NewFact[];

  ends: { index: number; reason: EndReason }[];
}

const END_REASONS: readonly EndReason[] = ['ended', 'corrected'];

const MOST_AT_ONCE = 4;
const MAX_REASON = 300;
const MAX_DETAIL = 300;
const MAX_KIND = 40;

function toNewFact(value: unknown): NewFact | null {
  const record = asRecord(value);
  if (!record) return null;

  const kind = asString(record.kind, MAX_KIND);
  const subject = asString(record.subject, MAX_KIND);
  const detail = asString(record.detail, MAX_DETAIL);

  if (!kind || !subject || !detail) return null;
  if (SPEAKS_AS_ITSELF.test(detail)) return null;

  return { kind, subject, detail, startedAt: null };
}

const SPEAKS_AS_ITSELF = /\b(I|I'm|I've|I'll|I'd|me|my|mine)\b/i;

function toEnd(
  value: unknown,
  currentCount: number,
): { index: number; reason: EndReason } | null {
  const record = asRecord(value);
  if (!record) return null;

  const raw = record.index;
  const index = typeof raw === 'number' && Number.isInteger(raw) ? raw : null;
  if (index === null || index < 1 || index > currentCount) return null;

  const reason = asOneOf(record.reason, END_REASONS);
  if (!reason) return null;

  return { index, reason };
}

export function toProposedChange(
  value: unknown,
  currentCount: number,
): ProposedChange | null {
  const record = asRecord(value);
  if (!record) return null;

  const reason = asString(record.reason, MAX_REASON);
  if (!reason) return null;

  const starts = Array.isArray(record.starts)
    ? record.starts
        .map(toNewFact)
        .filter((f): f is NewFact => f !== null)
        .slice(0, MOST_AT_ONCE)
    : [];

  const ends = Array.isArray(record.ends)
    ? record.ends
        .map((e) => toEnd(e, currentCount))
        .filter((e): e is { index: number; reason: EndReason } => e !== null)
        .slice(0, MOST_AT_ONCE)
    : [];

  const seen = new Set<number>();
  const uniqueEnds = ends.filter((e) => {
    if (seen.has(e.index)) return false;
    seen.add(e.index);
    return true;
  });

  if (starts.length === 0 && uniqueEnds.length === 0) return null;

  return { reason, starts, ends: uniqueEnds };
}

export function toRetirements(value: unknown, claimCount: number): number[] {
  const record = asRecord(value);
  const list = record ? record.retires : value;

  if (!Array.isArray(list)) return [];

  const seen = new Set<number>();
  for (const entry of list) {
    if (typeof entry !== 'number' || !Number.isInteger(entry)) continue;
    if (entry < 1 || entry > claimCount) continue;
    seen.add(entry);
  }

  return [...seen].slice(0, MOST_AT_ONCE * 2);
}

export function resolveChange(
  proposal: ProposedChange,
  shown: LifeFact[],
  meta: {
    id: string;
    at: Date;
    source: LifeChange['source'];
    sourceId: string | null;
    dedupeKey: string;
    basedOnVersion: number;
  },
): LifeChange {
  return {
    ...meta,
    reason: proposal.reason,
    starts: proposal.starts.map((f) => ({ ...f, startedAt: meta.at })),
    ends: proposal.ends.map((e) => ({
      factId: shown[e.index - 1].id,
      reason: e.reason,
    })),
  };
}

export function renderCurrentLife(facts: LifeFact[]): string {
  if (facts.length === 0) {
    return '  (nothing recorded yet)';
  }

  return facts.map((f, i) => `  ${i + 1}. [${f.kind}] ${f.detail}`).join('\n');
}

export function renderStandingClaims(
  claims: readonly { claim: string }[],
): string {
  if (claims.length === 0) return '  (nothing yet)';

  return claims.map((c, i) => `  ${i + 1}. ${c.claim}`).join('\n');
}

export function lifeFromPersona(lines: readonly string[]): NewFact[] {
  return lines
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((detail) => ({
      kind: 'life',
      subject: subjectOf(detail),
      detail,
      startedAt: null,
    }));
}

function subjectOf(detail: string): string {
  const words = detail
    .toLowerCase()
    .replace(/[^a-z\s]/g, '')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOPWORDS.has(w));

  return words.slice(0, 2).join('-') || 'life';
}

const STOPWORDS = new Set([
  'you',
  'your',
  'youre',
  'yours',
  'the',
  'and',
  'but',
  'for',
  'who',
  'have',
  'has',
  'had',
  'been',
  'are',
  'was',
  'not',
  'with',
  'that',
  'this',
  'them',
  'they',
  'she',
  'her',
  'his',
  'him',
]);
