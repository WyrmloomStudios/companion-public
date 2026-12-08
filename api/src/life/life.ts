export type LifeKind = string;

export type EndReason = 'ended' | 'corrected';

export interface LifeFact {
  id: string;
  kind: LifeKind;

  subject: string;

  detail: string;

  startedAt: Date | null;

  endedAt: Date | null;
  endReason: EndReason | null;

  startedBy: string | null;
  endedBy: string | null;
}

export interface NewFact {
  kind: LifeKind;
  subject: string;
  detail: string;
  startedAt: Date | null;
}

export interface LifeChange {
  id: string;

  at: Date;

  reason: string;
  source: 'arc' | 'event' | 'dialogue' | 'seed' | 'filled';

  sourceId: string | null;

  dedupeKey: string;

  starts: NewFact[];

  ends: { factId: string; reason: EndReason }[];

  basedOnVersion: number;
}

export interface AppliedChange {
  id: string;
  key: string;
  at: Date;
  source: LifeChange['source'];
}

export interface Life {
  version: number;
  facts: LifeFact[];

  applied: AppliedChange[];
}

export type Rejection =
  | 'stale'
  | 'duplicate'
  | 'unknown-fact'
  | 'already-ended'
  | 'too-much-at-once';

export type CommitResult =
  | { ok: true; life: Life }
  | { ok: false; reason: Rejection };

export interface Pacing {
  most: number;
  windowMs: number;
}

export function emptyLife(): Life {
  return { version: 0, facts: [], applied: [] };
}

export function sourcedFrom(
  facts: readonly LifeFact[],
  life: Life,
  sources: readonly LifeChange['source'][],
): LifeFact[] {
  const allowed = new Set(
    life.applied.filter((a) => sources.includes(a.source)).map((a) => a.id),
  );

  return facts.filter((f) => f.startedBy !== null && allowed.has(f.startedBy));
}

export function changeAt(
  happened: Date | null | undefined,
  life: Life,
  now: Date,
): Date {
  if (!happened) return now;
  const latest = Math.max(0, ...life.applied.map((a) => a.at.getTime()));
  return new Date(
    Math.min(now.getTime(), Math.max(happened.getTime(), latest)),
  );
}

export function currentAt(life: Life, when: Date): LifeFact[] {
  return life.facts.filter(
    (fact) =>
      (fact.startedAt === null || fact.startedAt.getTime() <= when.getTime()) &&
      (fact.endedAt === null || fact.endedAt.getTime() > when.getTime()),
  );
}

export function commit(
  life: Life,
  change: LifeChange,
  pacing?: Pacing,
): CommitResult {
  if (life.applied.some((a) => a.key === change.dedupeKey)) {
    return { ok: false, reason: 'duplicate' };
  }

  if (change.basedOnVersion !== life.version) {
    return { ok: false, reason: 'stale' };
  }

  for (const end of change.ends) {
    const fact = life.facts.find((f) => f.id === end.factId);
    if (!fact) return { ok: false, reason: 'unknown-fact' };
    if (fact.endedAt !== null) return { ok: false, reason: 'already-ended' };
  }

  if (pacing && overPace(life, change, pacing)) {
    return { ok: false, reason: 'too-much-at-once' };
  }

  const ending = new Map(change.ends.map((e) => [e.factId, e.reason]));

  const facts: LifeFact[] = life.facts.map((fact) => {
    const reason = ending.get(fact.id);
    return reason
      ? { ...fact, endedAt: change.at, endReason: reason, endedBy: change.id }
      : fact;
  });

  change.starts.forEach((start, index) => {
    facts.push({
      id: `${change.id}:${index}`,
      kind: start.kind,
      subject: start.subject,
      detail: start.detail,
      startedAt: start.startedAt,
      endedAt: null,
      endReason: null,
      startedBy: change.id,
      endedBy: null,
    });
  });

  return {
    ok: true,
    life: {
      version: life.version + 1,
      facts,
      applied: [
        ...life.applied,
        {
          id: change.id,
          key: change.dedupeKey,
          at: change.at,
          source: change.source,
        },
      ],
    },
  };
}

function overPace(life: Life, change: LifeChange, pacing: Pacing): boolean {
  const from = change.at.getTime() - pacing.windowMs;

  const recent = life.applied.filter(
    (a) =>
      a.source !== 'seed' && a.source !== 'filled' && a.at.getTime() >= from,
  );

  return recent.length >= pacing.most;
}
