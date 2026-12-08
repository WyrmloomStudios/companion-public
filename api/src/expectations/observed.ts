import { ExpectationEventKind, Observed } from './reconcile';
import { EventPayload } from './terms';

export interface EventRow {
  kind: ExpectationEventKind;
  payload: EventPayload | null;
  dedupeKey: string | null;

  seq: number;
}

export interface Fold {
  observed: Observed;
  problems: string[];
}

export function foldEvents(rows: readonly EventRow[]): Fold {
  const problems: string[] = [];

  const outcomes = new Map<string, 'met' | 'failed'>();
  const recorded = new Set<string>();
  const followedUp = new Set<string>();

  const judged = new Set<string>();
  let closedBy: Observed['closedBy'];

  const ordered = [...rows].sort((a, b) => a.seq - b.seq);

  for (const row of ordered) {
    switch (row.kind) {
      case 'evidence':
        if (row.payload?.of === 'evidence') {
          outcomes.set(row.payload.conditionId, 'met');
        } else {
          problems.push('an evidence row carried no evidence payload');
        }
        break;

      case 'assessed':
        if (row.payload?.of !== 'assessment') {
          problems.push('an assessment row carried no assessment payload');
          break;
        }

        if (row.payload.episode) judged.add(row.payload.episode);

        if (row.payload.outcome === 'unknown') {
          outcomes.delete(row.payload.conditionId);
        } else {
          outcomes.set(row.payload.conditionId, row.payload.outcome);
        }
        break;

      case 'window_closed': {
        const episode = episodeOf(row);
        if (episode) recorded.add(episode);
        else problems.push('a window_closed row named no episode');
        break;
      }

      case 'followed_up': {
        const episode = episodeOf(row);
        if (episode) followedUp.add(episode);
        else problems.push('a followed_up row named no episode');
        break;
      }

      case 'declined':
        closedBy = 'declined';
        break;

      case 'withdrawn':
        closedBy = 'withdrawn';
        break;

      case 'proposed':
      case 'accepted':
      case 'amended':
        closedBy = undefined;
        break;

      case 'resolved':
        break;
    }
  }

  const met = new Set<string>();
  const failed = new Set<string>();
  for (const [conditionId, outcome] of outcomes) {
    (outcome === 'met' ? met : failed).add(conditionId);
  }

  return {
    observed: { met, failed, recorded, followedUp, judged, closedBy },
    problems,
  };
}

function episodeOf(row: EventRow): string | null {
  const payload = row.payload;
  if (
    payload &&
    (payload.of === 'window_closed' || payload.of === 'followed_up')
  ) {
    return payload.episode;
  }
  return row.dedupeKey;
}
