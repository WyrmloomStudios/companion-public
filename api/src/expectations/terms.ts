import { Precision, TimeIntent, Unresolved, isTimeIntent } from './when';

export type ConditionKind = 'observable' | 'reported';

export type EvidenceKind = 'delivery' | 'content' | 'word';

export const EVIDENCE_KINDS: readonly EvidenceKind[] = [
  'delivery',
  'content',
  'word',
] as const;

export type ConditionTime =
  | { kind: 'open' }
  | {
      kind: 'window';

      intent: TimeIntent;

      anchorAt: string;
      window: StoredWindow;
    }
  | {
      kind: 'unresolved';
      intent: TimeIntent;
      anchorAt: string;
      problem: Unresolved;
    };

export interface StoredWindow {
  opensAt: string;
  closesAt: string;
  precision: Precision;
  zone: string;
  zoneBasis: 'explicit' | 'assumed';

  local: string;

  phrase: string;
}

export interface Condition {
  id: string;
  kind: ConditionKind;

  evidence?: EvidenceKind;

  what: string;
  when: ConditionTime;
}

export interface Terms {
  version: number;

  action: string;
  responsibleActor: 'user' | 'companion';
  conditions: Condition[];
}

export type Association =
  | 'reply_reference'
  | 'caption'
  | 'explicit_confirmation'
  | 'semantic'
  | 'actor_report';

export const ASSOCIATIONS: readonly Association[] = [
  'reply_reference',
  'caption',
  'explicit_confirmation',
  'semantic',
  'actor_report',
] as const;

export type EventPayload =
  | { of: 'terms'; terms: Terms }
  | {
      of: 'evidence';
      conditionId: string;

      association: Association;

      certain: boolean;
    }
  | { of: 'window_closed'; conditionId: string; episode: string }
  | { of: 'followed_up'; conditionId: string; episode: string }
  | {
      of: 'assessment';
      conditionId: string;
      outcome: 'met' | 'failed' | 'unknown';
      because: string;

      episode?: string;

      footing?: 'requested' | 'intended' | 'committed';

      attribution?: 'actor' | 'circumstance' | 'unknown';

      apologised?: boolean;
    };

export function areTerms(value: unknown): value is Terms {
  if (!value || typeof value !== 'object') return false;
  const terms = value as Partial<Terms>;

  return (
    typeof terms.version === 'number' &&
    Number.isInteger(terms.version) &&
    terms.version >= 1 &&
    typeof terms.action === 'string' &&
    !!terms.action.trim() &&
    (terms.responsibleActor === 'user' ||
      terms.responsibleActor === 'companion') &&
    Array.isArray(terms.conditions) &&
    terms.conditions.length > 0 &&
    terms.conditions.every(isCondition) &&
    new Set(terms.conditions.map((c) => c.id)).size === terms.conditions.length
  );
}

function isCondition(value: unknown): value is Condition {
  if (!value || typeof value !== 'object') return false;
  const condition = value as Partial<Condition>;

  return (
    typeof condition.id === 'string' &&
    !!condition.id.trim() &&
    (condition.kind === 'observable' || condition.kind === 'reported') &&
    (condition.evidence === undefined ||
      EVIDENCE_KINDS.includes(condition.evidence)) &&
    typeof condition.what === 'string' &&
    !!condition.what.trim() &&
    isConditionTime(condition.when)
  );
}

function isConditionTime(value: unknown): value is ConditionTime {
  if (!value || typeof value !== 'object') return false;
  const when = value as Record<string, unknown>;

  if (when.kind === 'open') return true;

  if (!isIntent(when.intent)) return false;
  if (typeof when.anchorAt !== 'string') return false;
  if (!Number.isFinite(Date.parse(when.anchorAt))) return false;

  if (when.kind === 'unresolved') {
    const problem = when.problem as { why?: unknown } | undefined;
    return (
      !!problem && typeof problem.why === 'string' && PROBLEMS.has(problem.why)
    );
  }

  if (when.kind !== 'window') return false;
  return isWindow(when.window);
}

const PROBLEMS = new Set([
  'needs_clarification',
  'ambiguous_local_time',
  'nonexistent_local_time',
  'unknown_zone',
]);

const PRECISIONS = new Set([
  'minute',
  'hour',
  'part_of_day',
  'day',
  'multi_day',
]);

function isWindow(value: unknown): value is StoredWindow {
  if (!value || typeof value !== 'object') return false;
  const w = value as Record<string, unknown>;

  if (typeof w.opensAt !== 'string' || typeof w.closesAt !== 'string') {
    return false;
  }
  const opens = Date.parse(w.opensAt);
  const closes = Date.parse(w.closesAt);
  if (!Number.isFinite(opens) || !Number.isFinite(closes)) return false;

  if (opens > closes) return false;

  return (
    typeof w.precision === 'string' &&
    PRECISIONS.has(w.precision) &&
    typeof w.zone === 'string' &&
    !!w.zone.trim() &&
    (w.zoneBasis === 'explicit' || w.zoneBasis === 'assumed') &&
    typeof w.local === 'string' &&
    typeof w.phrase === 'string'
  );
}

const isIntent = isTimeIntent;

export function hasElapsed(condition: Condition, now: Date): boolean {
  if (condition.when.kind !== 'window') return false;
  return now.getTime() > Date.parse(condition.when.window.closesAt);
}

export function nextEvaluationFor(
  terms: Terms,
  now: Date,
  met: ReadonlySet<string> = new Set(),
): Date | null {
  const wakeUps = terms.conditions
    .filter((condition) => !met.has(condition.id))
    .map((condition) =>
      condition.when.kind === 'window'
        ? Date.parse(condition.when.window.closesAt) + 1
        : null,
    )
    .filter((at): at is number => at !== null && at > now.getTime());

  return wakeUps.length ? new Date(Math.min(...wakeUps)) : null;
}
