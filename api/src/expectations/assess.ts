import { NewEvent, episodeOf } from './reconcile';
import { Condition, Terms, hasElapsed } from './terms';

export interface Standing {
  met: ReadonlySet<string>;
  failed: ReadonlySet<string>;

  judged: ReadonlySet<string>;
}

export interface Grounds {
  readerCaughtUp: boolean;

  historyIsReadable: boolean;

  footing?: 'requested' | 'intended' | 'committed';
}

export interface Assessment {
  events: NewEvent[];

  failed: string[];

  waitingOn: string[];
}

export const GRACE_MS = 15 * 60 * 1000;

export function assessOnSilence(
  terms: Terms,
  standing: Standing,
  now: Date,
  grounds: Grounds,
): Assessment {
  const events: NewEvent[] = [];
  const failed: string[] = [];
  const waitingOn: string[] = [];

  for (const condition of terms.conditions) {
    if (!canFailOnSilence(condition)) continue;
    if (!hasElapsed(condition, now)) continue;

    if (standing.met.has(condition.id)) continue;
    if (standing.failed.has(condition.id)) continue;

    const episode = episodeOf(condition);

    if (standing.judged.has(episode)) continue;

    if (!grounds.historyIsReadable || !grounds.readerCaughtUp) {
      waitingOn.push(condition.id);
      continue;
    }

    if (now.getTime() - closedAt(condition, now).getTime() < GRACE_MS) {
      waitingOn.push(condition.id);
      continue;
    }

    failed.push(condition.id);
    events.push({
      kind: 'assessed',

      description: `The window for ${condition.what} closed and nothing that would have shown it ever arrived; assessed as not done.`,
      payload: {
        of: 'assessment',
        conditionId: condition.id,
        outcome: 'failed',
        because: 'the window closed with no observation of it',
        episode,

        footing: grounds.footing,

        attribution: 'unknown',
      },

      dedupeKey: episode,

      occurredAt: closedAt(condition, now),
    });
  }

  return { events, failed, waitingOn };
}

function canFailOnSilence(condition: Condition): boolean {
  return condition.kind === 'observable';
}

function closedAt(condition: Condition, now: Date): Date {
  return new Date(
    condition.when.kind === 'window'
      ? Date.parse(condition.when.window.closesAt)
      : now.getTime(),
  );
}
