import type { FeltEvent } from './expectations.feel';

export interface Judgement {
  id: string;
  expectationId: string;
  conditionId: string;

  seq: number;
  kind: 'assessed' | 'evidence';
  outcome?: 'met' | 'failed' | 'unknown';
  footing?: FeltEvent['footing'];
  attribution?: FeltEvent['attribution'];

  felt: boolean;

  messageId?: string | null;

  apologised?: boolean;
}

export interface Revision {
  superseded: boolean;

  revises: FeltEvent | null;
}

const isFailure = (j: Judgement | undefined): j is Judgement =>
  j !== undefined && j.kind === 'assessed' && j.outcome === 'failed';

const asFelt = (j: Judgement): FeltEvent => ({
  kind: 'assessed',
  outcome: 'failed',
  footing: j.footing,
  attribution: j.attribution,
});

export function revisionsOf(
  judgements: readonly Judgement[],
  inBatch: ReadonlySet<string>,
): Map<string, Revision> {
  const byCondition = new Map<string, Judgement[]>();
  for (const j of judgements) {
    const key = JSON.stringify([j.expectationId, j.conditionId]);
    const list = byCondition.get(key);
    if (list) list.push(j);
    else byCondition.set(key, [j]);
  }

  const out = new Map<string, Revision>();
  for (const list of byCondition.values()) {
    list.sort((a, b) => a.seq - b.seq);
    list.forEach((j, i) => {
      if (!isFailure(j)) return;

      let superseded = false;
      for (let k = i + 1; k < list.length && isFailure(list[k]); k++) {
        if (list[k].felt || inBatch.has(list[k].id)) {
          superseded = true;
          break;
        }
      }

      let revises: FeltEvent | null = null;
      for (let k = i - 1; k >= 0 && isFailure(list[k]); k--) {
        if (list[k].felt) {
          revises = asFelt(list[k]);
          break;
        }
      }

      out.set(j.id, { superseded, revises });
    });
  }
  return out;
}

export function blamedNow(judgements: readonly Judgement[]): Set<string> {
  const byCondition = new Map<string, Judgement[]>();
  for (const j of judgements) {
    const key = JSON.stringify([j.expectationId, j.conditionId]);
    const list = byCondition.get(key);
    if (list) list.push(j);
    else byCondition.set(key, [j]);
  }

  const blamed = new Set<string>();
  for (const list of byCondition.values()) {
    list.sort((a, b) => a.seq - b.seq);
    for (let k = list.length - 1; k >= 0 && isFailure(list[k]); k--) {
      const said = list[k].attribution;
      if (said === 'actor') blamed.add(list[k].expectationId);
      if (said === 'actor' || said === 'circumstance') break;
    }
  }
  return blamed;
}

export interface BlamePeriod {
  began: Judgement;

  blamed: { conditionId: string; began: Judgement }[];

  apologisedIn: Judgement | null;
}

export function blamePeriod(
  judgements: readonly Judgement[],
  basis: NonNullable<FeltEvent['footing']>,
): BlamePeriod | null {
  const list = [...judgements].sort((a, b) => a.seq - b.seq);
  const on = new Map<string, { began: Judgement; apology: Judgement | null }>();
  let began: Judgement | null = null;
  for (const j of list) {
    if (j.kind === 'assessed' && j.outcome === 'failed') {
      if (j.attribution === 'circumstance') on.delete(j.conditionId);
      else if (
        j.attribution === 'actor' &&
        (j.footing ?? basis) === 'committed'
      ) {
        const was = on.get(j.conditionId);
        on.set(j.conditionId, {
          began: was?.began ?? j,
          apology: j.apologised ? j : (was?.apology ?? null),
        });
      }
    } else {
      on.delete(j.conditionId);
    }
    if (!on.size) began = null;
    else began ??= j;
  }
  if (!began) return null;

  const parts = [...on.entries()];
  const apologies = parts.map(([, part]) => part.apology);
  const apologisedIn = apologies.every((a): a is Judgement => a !== null)
    ? apologies.reduce((latest, a) => (a.seq > latest.seq ? a : latest))
    : null;
  return {
    began,
    blamed: parts.map(([conditionId, part]) => ({
      conditionId,
      began: part.began,
    })),
    apologisedIn,
  };
}

export function outcomeNow(
  judgements: readonly Judgement[],
): 'met' | 'failed' | null {
  let outcome: 'met' | 'failed' | null = null;
  for (const j of [...judgements].sort((a, b) => a.seq - b.seq)) {
    if (j.kind === 'evidence') outcome = 'met';
    else if (j.outcome === 'met' || j.outcome === 'failed') outcome = j.outcome;
    else outcome = null;
  }
  return outcome;
}

export function explanationNow(
  judgements: readonly Judgement[],
): { attribution: 'actor' | 'circumstance'; apologised: boolean } | null {
  const list = [...judgements].sort((a, b) => a.seq - b.seq);
  let attribution: 'actor' | 'circumstance' | null = null;
  let apologised = false;
  for (let k = list.length - 1; k >= 0 && isFailure(list[k]); k--) {
    const said = list[k].attribution;
    if (said !== 'actor' && said !== 'circumstance') continue;
    if (attribution === null) attribution = said;
    else if (said !== attribution) break;
    if (list[k].apologised) apologised = true;
  }
  return attribution ? { attribution, apologised } : null;
}
