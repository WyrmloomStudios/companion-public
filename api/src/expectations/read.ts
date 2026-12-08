import { asOneOf, asRecord, asString, asTimeZone } from '../common/untrusted';
import {
  Condition,
  ConditionKind,
  ConditionTime,
  EVIDENCE_KINDS,
  EvidenceKind,
  Terms,
} from './terms';
import {
  PartOfDay,
  TimeIntent,
  isTimeIntent,
  meansNoZone,
  resolve,
} from './when';

export type Actor = 'user' | 'companion';
export type Basis = 'requested' | 'intended' | 'committed';

export interface ProposedCondition {
  id: string;
  kind: ConditionKind;

  evidence?: EvidenceKind;
  what: string;

  time: TimeIntent | null;
}

export interface Proposal {
  action: string;
  responsibleActor: Actor;
  proposedBy: Actor;
  basis: Basis;
  conditions: ProposedCondition[];
  weight: number;
}

export interface Reading {
  proposal: Proposal | null;
  problems: string[];
}

export interface ReadingContext {
  speaker: Actor;

  said: string;

  assumedZone: Record<Actor, string>;
}

const MOST_CHARACTERS = 300;

const MOST_CONDITIONS = 6;

const MOST_MINUTES_AHEAD = 60 * 24 * 60;

export const UNSOLICITED_CEILING = 0.2;

const ID = /^[a-z0-9][a-z0-9_]{0,31}$/;
const LOCAL_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function readProposal(value: unknown, context: ReadingContext): Reading {
  const problems: string[] = [];
  const reply = asRecord(value);
  if (!reply)
    return { proposal: null, problems: ['the reply was not an object'] };

  const found = asRecord(reply.expectation ?? reply);
  if (!found) return { proposal: null, problems: [] };

  const action = asString(found.action, MOST_CHARACTERS);
  if (!action) return { proposal: null, problems: [] };

  const responsibleActor = asOneOf(found.responsibleActor, [
    'user',
    'companion',
  ] as const);
  if (!responsibleActor) {
    return {
      proposal: null,
      problems: ['the reply named no responsible actor'],
    };
  }

  const proposedBy = context.speaker;

  const basis = basisFor(
    asOneOf(found.basis, ['requested', 'intended', 'committed'] as const),
    responsibleActor,
    proposedBy,
    problems,
  );

  const raw = Array.isArray(found.conditions) ? found.conditions : [];
  if (!raw.length) {
    return { proposal: null, problems: [...problems, 'no conditions'] };
  }
  if (raw.length > MOST_CONDITIONS) {
    return {
      proposal: null,
      problems: [...problems, `${raw.length} conditions is too many`],
    };
  }

  const conditions: ProposedCondition[] = [];
  for (const [i, one] of raw.entries()) {
    const condition = readCondition(one, i, responsibleActor, context);
    if ('problem' in condition) {
      return {
        proposal: null,
        problems: [...problems, condition.problem],
      };
    }
    conditions.push(condition.condition);
  }

  const ids = new Set(conditions.map((c) => c.id));
  if (ids.size !== conditions.length) {
    return {
      proposal: null,
      problems: [...problems, 'two conditions shared an id'],
    };
  }

  return {
    proposal: {
      action,
      responsibleActor,
      proposedBy,
      basis,
      conditions,
      weight: weightFor(found.weight, responsibleActor, proposedBy, basis),
    },
    problems,
  };
}

function basisFor(
  claimed: Basis | null,
  responsibleActor: Actor,
  proposedBy: Actor,
  problems: string[],
): Basis {
  if (!claimed) return 'requested';
  if (claimed === 'requested') return 'requested';

  if (responsibleActor !== proposedBy) {
    problems.push(
      `read as ${claimed} for the ${responsibleActor} in a message from the ${proposedBy}; recorded as requested`,
    );
    return 'requested';
  }
  return claimed;
}

function weightFor(
  value: unknown,
  responsibleActor: Actor,
  proposedBy: Actor,
  basis: Basis,
): number {
  const weight =
    typeof value === 'number' && Number.isFinite(value)
      ? Math.min(1, Math.max(0, value))
      : 0.5;

  return capWeight(weight, responsibleActor, proposedBy, basis);
}

export function capWeight(
  weight: number,
  responsibleActor: Actor,
  proposedBy: Actor,
  basis: Basis,
): number {
  const unsolicited =
    proposedBy === 'companion' &&
    responsibleActor === 'user' &&
    basis !== 'committed';

  return unsolicited ? Math.min(weight, UNSOLICITED_CEILING) : weight;
}

type ConditionRead = { condition: ProposedCondition } | { problem: string };

function readCondition(
  value: unknown,
  index: number,
  responsibleActor: Actor,
  context: ReadingContext,
): ConditionRead {
  const found = asRecord(value);
  if (!found) return { problem: `condition ${index} was not an object` };

  const what = asString(found.what, MOST_CHARACTERS);
  if (!what) return { problem: `condition ${index} said nothing` };

  const kind = asOneOf(found.kind, ['observable', 'reported'] as const);
  if (!kind) return { problem: `condition ${index} named no kind` };

  const evidence =
    found.evidence === undefined || found.evidence === null
      ? undefined
      : (asOneOf(found.evidence, EVIDENCE_KINDS) ?? undefined);
  if (found.evidence !== undefined && found.evidence !== null && !evidence) {
    return {
      problem: `condition ${index} named an evidence kind nobody can read`,
    };
  }

  const id = asString(found.id, 32);
  const slug = id && ID.test(id) ? id : `c${index + 1}`;

  if (found.time === null || found.time === undefined) {
    return { condition: { id: slug, kind, evidence, what, time: null } };
  }

  const time = readTime(found.time, responsibleActor, context);
  if ('problem' in time) {
    return { problem: `condition ${index}: ${time.problem}` };
  }

  return { condition: { id: slug, kind, evidence, what, time: time.intent } };
}

type TimeRead = { intent: TimeIntent } | { problem: string };

function readTime(
  value: unknown,
  responsibleActor: Actor,
  context: ReadingContext,
): TimeRead {
  const found = asRecord(value);
  if (!found) return { problem: 'the time was not an object' };

  const phrase = asString(found.phrase, MOST_CHARACTERS);
  if (!phrase) return { problem: 'the time quoted no words' };

  if (!quotes(context.said, phrase)) {
    return { problem: 'the quoted words are not in the message' };
  }

  const named = grounded(asTimeZone(found.namedZone), phrase);
  const zone = named ?? context.assumedZone[responsibleActor];
  if (!zone) return { problem: 'no zone to read it in' };

  const what = readWhat(found.what);
  if ('problem' in what) return what;

  const intent = {
    phrase,
    zone,
    zoneBasis: named ? ('explicit' as const) : ('assumed' as const),
    what: what.what,
  };

  if (!isTimeIntent(intent)) {
    return { problem: 'the time did not survive validation' };
  }

  return { intent };
}

type WhatRead = { what: TimeIntent['what'] } | { problem: string };

function readWhat(value: unknown): WhatRead {
  const found = asRecord(value);
  if (!found) return { problem: 'no temporal expression' };

  switch (found.kind) {
    case 'after': {
      const minutes = found.minutes;
      if (
        typeof minutes !== 'number' ||
        !Number.isInteger(minutes) ||
        minutes < 1 ||
        minutes > MOST_MINUTES_AHEAD
      ) {
        return { problem: 'an unusable duration' };
      }
      return { what: { kind: 'after', minutes } };
    }

    case 'at': {
      const time = asString(found.time, 5);
      if (!time || !LOCAL_TIME.test(time)) {
        return { problem: 'a wall-clock time that is not HH:mm' };
      }

      const date = asString(found.date, 10);
      if (!date || !LOCAL_DATE.test(date)) {
        return { problem: 'a wall-clock time with no local date' };
      }
      return { what: { kind: 'at', date, time } };
    }

    case 'within': {
      const date = asString(found.date, 10);
      if (!date || !LOCAL_DATE.test(date)) {
        return { problem: 'a window with no usable date' };
      }

      if (found.part !== undefined && found.part !== null) {
        const part = asOneOf(found.part, [
          'morning',
          'afternoon',
          'evening',
          'night',
        ] as const satisfies readonly PartOfDay[]);
        if (!part) return { problem: 'a part of the day it cannot read' };
        return { what: { kind: 'within', date, part } };
      }

      return { what: { kind: 'within', date } };
    }

    case 'unclear': {
      const why = asString(found.why, MOST_CHARACTERS);
      return { what: { kind: 'unclear', why: why ?? 'not stated' } };
    }

    default:
      return { problem: `an unknown temporal kind` };
  }
}

function quotes(said: string, phrase: string): boolean {
  const flatten = (text: string) =>
    text.toLowerCase().replace(/\s+/g, ' ').trim();
  return flatten(said).includes(flatten(phrase));
}

const SAYS_UTC = new Set(['utc', 'gmt', 'zulu']);

function grounded(named: string | null, phrase: string): string | null {
  if (!named) return null;
  if (!meansNoZone(named)) return named;

  const words = phrase.toLowerCase().split(/[^a-z]+/);
  return words.some((word) => SAYS_UTC.has(word)) ? named : null;
}

export function termsFrom(
  proposal: Proposal,
  saidAt: Date,
  version = 1,
): Terms {
  const anchorAt = saidAt.toISOString();

  const conditions: Condition[] = proposal.conditions.map((one) => ({
    id: one.id,
    kind: one.kind,
    evidence: one.evidence,
    what: one.what,
    when: whenFor(one.time, anchorAt, saidAt),
  }));

  return {
    version,
    action: proposal.action,
    responsibleActor: proposal.responsibleActor,
    conditions,
  };
}

function whenFor(
  intent: TimeIntent | null,
  anchorAt: string,
  saidAt: Date,
): ConditionTime {
  if (!intent) return { kind: 'open' };

  const got = resolve(intent, saidAt);
  if (!got.ok) {
    return { kind: 'unresolved', intent, anchorAt, problem: got.problem };
  }

  return {
    kind: 'window',
    intent,
    anchorAt,
    window: {
      opensAt: got.when.opensAt.toISOString(),
      closesAt: got.when.closesAt.toISOString(),
      precision: got.when.precision,
      zone: got.when.zone,
      zoneBasis: got.when.zoneBasis,
      local: got.when.local,
      phrase: got.when.phrase,
    },
  };
}
