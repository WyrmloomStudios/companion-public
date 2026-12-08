import { expectationEventKind, expectationResolution } from '../../db/schema';
import {
  Condition,
  EventPayload,
  Terms,
  hasElapsed,
  nextEvaluationFor,
} from './terms';

export type ExpectationResolution =
  (typeof expectationResolution.enumValues)[number];
export type ExpectationEventKind =
  (typeof expectationEventKind.enumValues)[number];

export type ConditionTiming = 'open' | 'elapsed' | 'untimed' | 'unresolved';

export type ConditionOutcome = 'met' | 'failed' | 'unknown';

export interface ConditionState {
  conditionId: string;

  episode: string;
  timing: ConditionTiming;
  outcome: ConditionOutcome;
}

export interface Observed {
  met: ReadonlySet<string>;

  failed: ReadonlySet<string>;

  recorded: ReadonlySet<string>;

  followedUp: ReadonlySet<string>;

  judged: ReadonlySet<string>;

  closedBy?: 'declined' | 'withdrawn';
}

export interface NewEvent {
  kind: ExpectationEventKind;

  description: string;
  payload: EventPayload;

  dedupeKey: string | null;
  occurredAt: Date;
}

export interface Candidate {
  conditionId: string;
  episode: string;

  because: 'window_elapsed' | 'needs_clarification';
}

export interface Reconciled {
  awaitsVerdict: boolean;

  record: NewEvent[];
  resolution: ExpectationResolution;

  nextEvaluationAt: Date | null;

  lapsesAt: Date | null;

  candidates: Candidate[];

  conditions: ConditionState[];
}

export function episodeOf(condition: Condition): string {
  if (condition.when.kind === 'window') {
    return `${condition.id}@${condition.when.window.closesAt}`;
  }
  return `${condition.id}@${condition.when.kind}`;
}

export const LAPSE_AFTER_MS = 14 * 24 * 60 * 60 * 1000;

function lapseOf(
  terms: Terms,
  observed: Observed,
  conditions: readonly ConditionState[],
  awaitsVerdict: boolean,
  now: Date,
  lastActivityAt: Date | null | undefined,
): Date | null {
  if (!lastActivityAt || awaitsVerdict) return null;

  const unknown = new Set(
    conditions.filter((c) => c.outcome === 'unknown').map((c) => c.conditionId),
  );
  if (!unknown.size) return null;

  const settledOnlyByWord = terms.conditions
    .filter((condition) => unknown.has(condition.id))
    .every(
      (condition) =>
        condition.when.kind === 'open' ||
        condition.when.kind === 'unresolved' ||
        (hasElapsed(condition, now) &&
          (condition.kind === 'reported' ||
            observed.judged.has(episodeOf(condition)))),
    );
  if (!settledOnlyByWord) return null;

  const closings = terms.conditions
    .filter((condition) => hasElapsed(condition, now))
    .map((condition) =>
      condition.when.kind === 'window'
        ? Date.parse(condition.when.window.closesAt)
        : 0,
    );
  const from = Math.max(lastActivityAt.getTime(), ...closings);
  return new Date(from + LAPSE_AFTER_MS);
}

function timingOf(condition: Condition, now: Date): ConditionTiming {
  if (condition.when.kind === 'open') return 'untimed';
  if (condition.when.kind === 'unresolved') return 'unresolved';
  return hasElapsed(condition, now) ? 'elapsed' : 'open';
}

export function reconcile(
  terms: Terms,
  observed: Observed,
  now: Date,
  clock: {
    lastActivityAt?: Date | null;
  } = {},
): Reconciled {
  if (observed.closedBy) {
    return {
      record: [],
      resolution: observed.closedBy,
      nextEvaluationAt: null,
      lapsesAt: null,

      awaitsVerdict: false,
      candidates: [],
      conditions: terms.conditions.map((condition) => ({
        conditionId: condition.id,
        episode: episodeOf(condition),
        timing: timingOf(condition, now),
        outcome: observed.met.has(condition.id) ? 'met' : 'unknown',
      })),
    };
  }

  const record: NewEvent[] = [];
  const candidates: Candidate[] = [];
  const conditions: ConditionState[] = [];

  let awaitsVerdict = false;

  for (const condition of terms.conditions) {
    const episode = episodeOf(condition);
    const timing = timingOf(condition, now);

    const outcome: ConditionOutcome = observed.met.has(condition.id)
      ? 'met'
      : observed.failed.has(condition.id)
        ? 'failed'
        : 'unknown';

    conditions.push({ conditionId: condition.id, episode, timing, outcome });

    if (outcome !== 'unknown') continue;

    if (
      condition.kind === 'observable' &&
      timing === 'elapsed' &&
      !observed.judged.has(episode)
    ) {
      awaitsVerdict = true;
    }

    if (timing === 'elapsed' && !observed.recorded.has(episode)) {
      record.push({
        kind: 'window_closed',

        description: `The window for ${condition.what} closed; no matching evidence has been recorded.`,
        payload: { of: 'window_closed', conditionId: condition.id, episode },
        dedupeKey: episode,

        occurredAt: new Date(
          condition.when.kind === 'window'
            ? Date.parse(condition.when.window.closesAt)
            : now.getTime(),
        ),
      });
    }

    const raisable = timing === 'elapsed' || timing === 'unresolved';
    if (raisable && !observed.followedUp.has(episode)) {
      candidates.push({
        conditionId: condition.id,
        episode,
        because:
          timing === 'unresolved' ? 'needs_clarification' : 'window_elapsed',
      });
    }
  }

  const resolution = resolutionFor(conditions);

  return {
    record,
    awaitsVerdict,
    resolution,
    lapsesAt:
      resolution === 'pending'
        ? lapseOf(
            terms,
            observed,
            conditions,
            awaitsVerdict,
            now,
            clock.lastActivityAt,
          )
        : null,

    nextEvaluationAt:
      resolution === 'pending'
        ? nextEvaluationFor(terms, now, observed.met)
        : null,
    candidates,
    conditions,
  };
}

function resolutionFor(conditions: ConditionState[]): ExpectationResolution {
  const met = conditions.filter((c) => c.outcome === 'met').length;
  const failed = conditions.filter((c) => c.outcome === 'failed').length;

  if (met === conditions.length) return 'fulfilled';
  if (met + failed < conditions.length) return 'pending';

  return met > 0 ? 'partly_fulfilled' : 'missed';
}
