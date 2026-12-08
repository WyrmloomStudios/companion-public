import { asBoolean, asOneOf, asRecord, asString } from '../common/untrusted';
import { Proposal, ReadingContext, readProposal } from './read';
import {
  ASSOCIATIONS,
  Association,
  ConditionKind,
  EvidenceKind,
} from './terms';

export type Operation =
  | { op: 'create'; proposal: Proposal; wantId?: string }
  | { op: 'accept'; expectationId: string; expectedVersion: number }
  | {
      op: 'close';
      as: 'declined' | 'withdrawn';
      expectationId: string;
    }
  | {
      op: 'evidence';
      expectationId: string;
      conditionId: string;
      association: Association;
      certain: boolean;
    }
  | {
      op: 'retract';
      expectationId: string;
      conditionId: string;

      because: string;
    }
  | {
      op: 'explain';
      expectationId: string;
      conditionId: string;

      attribution: 'actor' | 'circumstance';

      because: string;

      apologised?: true;
    };

const BLAME = ['actor', 'circumstance'] as const;

const MOST_BECAUSE = 300;

export interface Candidate {
  id: string;
  version: number;

  responsibleActor: 'user' | 'companion';

  correctionsOnly?: boolean;

  conditions: readonly {
    id: string;
    what: string;

    kind: ConditionKind;

    evidence?: EvidenceKind;

    state: 'met' | 'failed' | 'unknown';
  }[];
}

export interface OperationsContext extends ReadingContext {
  open: readonly Candidate[];

  want?: { id: string };

  pictures?: readonly { described: boolean }[];
}

export interface Reading {
  operations: Operation[];
  problems: string[];
}

const MOST_OPERATIONS = 4;

export function readOperations(
  value: unknown,
  context: OperationsContext,
): Reading {
  const reply = asRecord(value);
  if (!reply) {
    return { operations: [], problems: ['the reply was not an object'] };
  }

  if (reply.operations === undefined || reply.operations === null) {
    return { operations: [], problems: [] };
  }
  if (!Array.isArray(reply.operations)) {
    return {
      operations: [],
      problems: ['the reply had operations that were not a list'],
    };
  }
  const raw = reply.operations;

  if (raw.length > MOST_OPERATIONS) {
    return {
      operations: [],
      problems: [`${raw.length} operations from one message is too many`],
    };
  }

  const read: Operation[] = [];
  const problems: string[] = [];

  for (const [i, one] of raw.entries()) {
    const got = readOperation(one, i, context);

    if ('problem' in got) {
      problems.push(got.problem);

      continue;
    }

    problems.push(...got.problems.map((why) => `operation ${i}: ${why}`));
    read.push(got.operation);
  }

  const claiming = read.filter(
    (one) => one.op === 'create' && one.wantId !== undefined,
  );
  if (claiming.length > 1) {
    problems.push(
      `${claiming.length} operations claimed the same want; none of them gets it`,
    );
    for (const one of claiming) if (one.op === 'create') delete one.wantId;
  }

  const settled = resolveConflicts(read, problems);
  return { operations: byStanding(settled, context, problems), problems };
}

function byStanding(
  operations: readonly Operation[],
  context: OperationsContext,
  problems: string[],
): Operation[] {
  const retracting = new Set(
    operations.flatMap((one) =>
      one.op === 'retract' ? [`${one.expectationId}:${one.conditionId}`] : [],
    ),
  );

  const standingOf = (expectationId: string, conditionId: string) =>
    context.open
      .find((one) => one.id === expectationId)
      ?.conditions.find((one) => one.id === conditionId)?.state;

  const expectationOf = (one: { expectationId: string; conditionId: string }) =>
    context.open
      .find((each) => each.id === one.expectationId)
      ?.conditions.find((each) => each.id === one.conditionId);

  const kept = operations.filter((one) => {
    if (one.op !== 'evidence' && one.op !== 'retract' && one.op !== 'explain') {
      return true;
    }

    const state = standingOf(one.expectationId, one.conditionId);
    const paired = retracting.has(`${one.expectationId}:${one.conditionId}`);

    if (one.op === 'retract') {
      if (state !== 'met') {
        problems.push(
          `retracted ${one.conditionId}, which nothing had reported`,
        );
        return false;
      }
      return true;
    }

    if (state === 'met' && !paired) {
      problems.push(
        one.op === 'explain'
          ? `explained why ${one.conditionId} did not happen, which is recorded as done`
          : `reported evidence for ${one.conditionId}, which is already satisfied`,
      );
      return false;
    }

    if (one.op !== 'evidence') return true;

    const unsupported = unsupportedBy(one, expectationOf(one), context);
    if (unsupported) {
      problems.push(unsupported);
      return false;
    }

    return true;
  });

  return [
    ...kept.filter((one) => one.op === 'retract'),
    ...kept.filter((one) => one.op !== 'retract'),
  ];
}

function resolveConflicts(
  operations: readonly Operation[],
  problems: string[],
): Operation[] {
  const byTarget = new Map<string, Operation[]>();
  const creates: Operation[] = [];

  for (const operation of operations) {
    if (operation.op === 'create') {
      creates.push(operation);
      continue;
    }
    const existing = byTarget.get(operation.expectationId) ?? [];
    existing.push(operation);
    byTarget.set(operation.expectationId, existing);
  }

  const kept: Operation[] = [...creates];

  for (const [expectationId, group] of byTarget) {
    const commands = group.filter(
      (one) =>
        one.op !== 'evidence' && one.op !== 'retract' && one.op !== 'explain',
    );
    const perCondition = group.filter(
      (one) =>
        one.op === 'evidence' || one.op === 'retract' || one.op === 'explain',
    );
    const distinct = new Set(commands.map(intent));

    if (
      distinct.size <= 1 &&
      (!perCondition.length || !commands.length || commands[0].op === 'accept')
    ) {
      if (commands.length) kept.push(commands[0]);
      const seen = new Set<string>();
      for (const one of perCondition) {
        if (
          one.op !== 'evidence' &&
          one.op !== 'retract' &&
          one.op !== 'explain'
        ) {
          continue;
        }
        const key = `${one.op}:${one.conditionId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        kept.push(one);
      }
      continue;
    }
    problems.push(
      `conflicting operations for expectation ${expectationId}; none applied`,
    );
  }

  return kept;
}

function intent(operation: Operation): string {
  return operation.op === 'close' ? `close:${operation.as}` : operation.op;
}

type OperationRead =
  | { operation: Operation; problems: string[] }
  | { problem: string };

function readOperation(
  value: unknown,
  index: number,
  context: OperationsContext,
): OperationRead {
  const found = asRecord(value);
  if (!found) return { problem: `operation ${index} was not an object` };

  const op = asOneOf(found.op, [
    'create',
    'accept',
    'decline',
    'withdraw',
    'evidence',
    'retract',
    'explain',
  ] as const);
  if (!op) return { problem: `operation ${index} named no known action` };

  if (op === 'create') {
    const { proposal, problems } = readProposal(found, context);
    if (!proposal) {
      return {
        problem: `operation ${index} proposed nothing readable${
          problems.length ? `: ${problems.join('; ')}` : ''
        }`,
      };
    }

    const wantId = asString(found.wantId, 64);
    const claims =
      wantId !== null &&
      context.want?.id === wantId &&
      proposal.proposedBy === 'companion' &&
      proposal.responsibleActor === 'user';
    if (wantId !== null && !claims)
      problems.push(`operation ${index} named a want it cannot be for`);
    return {
      operation: claims
        ? { op: 'create', proposal, wantId }
        : { op: 'create', proposal },
      problems,
    };
  }

  const named = asString(found.expectationId, 64);
  if (!named) return { problem: `operation ${index} named no expectation` };

  const candidate = context.open.find((one) => one.id === named);
  if (!candidate) {
    return {
      problem: `operation ${index} named an expectation that is not open for this pair`,
    };
  }

  if (
    candidate.correctionsOnly &&
    op !== 'evidence' &&
    op !== 'retract' &&
    op !== 'explain'
  ) {
    return {
      problem: `operation ${index} may only correct a finished expectation, with evidence, a retraction or an explanation`,
    };
  }

  if (op === 'accept') {
    return {
      operation: {
        op: 'accept',
        expectationId: candidate.id,
        expectedVersion: candidate.version,
      },
      problems: [],
    };
  }

  if (op === 'evidence' || op === 'retract' || op === 'explain') {
    const conditionId = asString(found.conditionId, 64);
    const condition =
      conditionId && candidate.conditions.find((c) => c.id === conditionId);
    if (!condition) {
      return {
        problem: `operation ${index} named a condition that is not part of expectation ${candidate.id}`,
      };
    }

    if (op === 'retract') {
      const because = asString(found.because, MOST_BECAUSE);
      if (!because) {
        return {
          problem: `operation ${index} retracted ${condition.id} without saying why`,
        };
      }

      return {
        operation: {
          op: 'retract',
          expectationId: candidate.id,
          conditionId: condition.id,
          because,
        },
        problems: [],
      };
    }

    if (op === 'explain') {
      const because = asString(found.because, MOST_BECAUSE);
      if (!because) {
        return {
          problem: `operation ${index} explained ${condition.id} without saying why`,
        };
      }

      const attribution = asOneOf(found.attribution, BLAME);
      if (!attribution) {
        return {
          problem: `operation ${index} explained ${condition.id} without saying whose shortfall it was`,
        };
      }

      return {
        operation: {
          op: 'explain',
          expectationId: candidate.id,
          conditionId: condition.id,
          attribution,
          because,
          ...(found.apologised === true ? { apologised: true as const } : {}),
        },
        problems: [],
      };
    }

    const association = asOneOf(found.association, ASSOCIATIONS);
    if (!association) {
      return {
        problem: `operation ${index} gave no readable association for its evidence`,
      };
    }

    return {
      operation: {
        op: 'evidence',
        expectationId: candidate.id,
        conditionId: condition.id,
        association,

        certain: asBoolean(found.certain, false),
      },
      problems: [],
    };
  }

  return {
    operation: {
      op: 'close',
      as: op === 'decline' ? 'declined' : 'withdrawn',
      expectationId: candidate.id,
    },
    problems: [],
  };
}

function unsupportedBy(
  one: Extract<Operation, { op: 'evidence' }>,
  condition: { evidence?: EvidenceKind; what: string } | undefined,
  context: OperationsContext,
): string | null {
  const needs = condition?.evidence;
  if (!needs || needs === 'delivery') return null;

  const theirWord =
    one.association === 'actor_report' ||
    one.association === 'explicit_confirmation';

  if (needs === 'word') {
    return one.association === 'caption'
      ? `reported a caption as evidence for ${one.conditionId}, which only somebody saying so can settle`
      : null;
  }

  if (theirWord) return null;

  const pictures = context.pictures;
  if (!pictures) return null;
  if (pictures.some((each) => each.described)) return null;

  return `reported evidence for ${one.conditionId}, which says what the picture must show, with nothing looked at`;
}
