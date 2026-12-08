import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  sql,
} from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import {
  companionGrudges,
  conversations,
  expectationEvents,
  expectations,
  messages,
} from '../../db/schema';
import { DB_TOKEN } from '../database/database.tokens';
import { assessOnSilence } from './assess';
import { FADES_BY_MS, Undertaking } from './expectations.trust';
import type { FeltEvent } from './expectations.feel';
import { EventRow, foldEvents } from './observed';
import {
  blamedNow,
  blamePeriod,
  explanationNow,
  Judgement,
  outcomeNow,
  revisionsOf,
} from './revisions';
import { letDownCause } from '../grudges/grudges';
import { GrudgesRepository, LetDown } from '../grudges/grudges.repository';
import { ExpectationEventKind, LAPSE_AFTER_MS } from './reconcile';
import { Reconciled, reconcile } from './reconcile';
import { Actor, Proposal, capWeight } from './read';
import { Association, EventPayload, Terms, areTerms } from './terms';

const UNREADABLE_BACKOFF_MS = 60 * 60 * 1000;

const ASSESS_RETRY_MS = 5 * 60 * 1000;

export type Evaluation =
  | {
      ok: true;
      terms: Terms;
      reconciled: Reconciled;

      problems: string[];
    }
  | { ok: false; why: 'not_found' | 'invalid_terms' | 'version_mismatch' };

export type Tx = Parameters<
  Parameters<NodePgDatabase<typeof schema>['transaction']>[0]
>[0];

interface Provenance {
  userId: string;
  companionId: string;
  author: Actor;
  saidAt: Date;

  seq: number;
}

export type Written =
  | { ok: true; expectationId: string; evaluation: Evaluation }
  | {
      ok: false;
      why:
        | 'no_such_message'
        | 'unreadable_message'
        | 'invalid_terms'
        | 'not_the_actor'
        | 'wrong_version'
        | 'superseded'
        | 'no_such_condition'
        | 'not_found';
    };

const MOST_UNFELT = 20;

export interface UnfeltExpectation {
  id: string;
  kind: ExpectationEventKind;

  outcome?: 'met' | 'failed' | 'unknown';

  footing?: 'requested' | 'intended' | 'committed';
  attribution?: 'actor' | 'circumstance' | 'unknown';

  noticedAt: Date;
  basis: 'requested' | 'intended' | 'committed';
  responsibleActor: Actor;

  weight: number;

  superseded?: boolean;

  revises?: FeltEvent | null;
}

const LIFECYCLE = ['accepted', 'declined', 'withdrawn', 'amended'] as const;

const outcomeReached = (resolution: string): boolean =>
  resolution === 'fulfilled' ||
  resolution === 'partly_fulfilled' ||
  resolution === 'missed';

function proposedAs(author: Actor, responsible: Actor, action: string): string {
  if (author === responsible) {
    return author === 'companion'
      ? `I said I would: ${action}`
      : `They said they would: ${action}`;
  }
  return author === 'companion'
    ? `I asked them to: ${action}`
    : `They asked me to: ${action}`;
}

@Injectable()
export class ExpectationsRepository {
  private readonly logger = new Logger(ExpectationsRepository.name);

  constructor(
    @Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>,

    @Optional() private grudges?: GrudgesRepository,
  ) {}

  async evaluate(
    expectationId: string,
    now: Date,
    options: {
      assess?: boolean;

      wakesAt?: (userId: string, companionId: string) => Promise<Date | null>;
    } = {},
  ): Promise<Evaluation> {
    return this.db.transaction((tx) =>
      this.reconcileIn(tx, expectationId, now, options),
    );
  }

  private async reconcileIn(
    tx: Tx,
    expectationId: string,
    now: Date,

    options: {
      assess?: boolean;

      wakesAt?: (userId: string, companionId: string) => Promise<Date | null>;
    } = {},
  ): Promise<Evaluation> {
    const [row] = await tx
      .select({
        id: expectations.id,
        userId: expectations.userId,
        companionId: expectations.companionId,
        terms: expectations.terms,
        version: expectations.version,
        basis: expectations.basis,
        resolution: expectations.resolution,
        nextEvaluationAt: expectations.nextEvaluationAt,
      })
      .from(expectations)
      .where(eq(expectations.id, expectationId))
      .for('update')
      .limit(1);

    if (!row) return { ok: false as const, why: 'not_found' as const };

    if (!areTerms(row.terms)) {
      this.logger.error(
        `Expectation ${expectationId} holds terms this build cannot read; leaving it alone.`,
      );
      await this.backOff(tx, expectationId, now);
      return { ok: false as const, why: 'invalid_terms' as const };
    }

    if (row.terms.version !== row.version) {
      this.logger.error(
        `Expectation ${expectationId} mirrors version ${row.version} but its terms say ${row.terms.version}; leaving it alone.`,
      );
      await this.backOff(tx, expectationId, now);
      return { ok: false as const, why: 'version_mismatch' as const };
    }

    const history = await tx
      .select({
        kind: expectationEvents.kind,
        payload: expectationEvents.payload,
        dedupeKey: expectationEvents.dedupeKey,
        seq: expectationEvents.seq,
        createdAt: expectationEvents.createdAt,
      })
      .from(expectationEvents)
      .where(eq(expectationEvents.expectationId, expectationId))
      .orderBy(asc(expectationEvents.seq));

    const { observed, problems } = foldEvents(history as EventRow[]);

    const lastActivityAt = history.reduce<Date | null>(
      (latest, event) =>
        event.kind !== 'window_closed' &&
        event.createdAt &&
        (!latest || event.createdAt > latest)
          ? event.createdAt
          : latest,
      null,
    );
    if (problems.length) {
      this.logger.warn(`Expectation ${expectationId}: ${problems.join('; ')}`);
    }

    const judgement =
      options.assess && !observed.closedBy
        ? assessOnSilence(row.terms, observed, now, {
            readerCaughtUp: await this.readerCaughtUp(
              tx,
              row.userId,
              row.companionId,
            ),

            historyIsReadable: problems.length === 0,
            footing: row.basis,
          })
        : { events: [], failed: [], waitingOn: [] };

    const standing = judgement.failed.length
      ? {
          ...observed,
          failed: new Set([...observed.failed, ...judgement.failed]),
        }
      : observed;

    const reconciled = reconcile(row.terms, standing, now, { lastActivityAt });
    if (judgement.events.length) {
      reconciled.record.unshift(...judgement.events);

      if (reconciled.lapsesAt) {
        const fresh = new Date(now.getTime() + LAPSE_AFTER_MS);
        if (fresh > reconciled.lapsesAt) reconciled.lapsesAt = fresh;
      }
    }

    if (!options.assess && reconciled.awaitsVerdict) {
      const visitAt = new Date(now.getTime() + ASSESS_RETRY_MS);
      const visits = [
        row.nextEvaluationAt,
        reconciled.nextEvaluationAt,
        visitAt,
      ].filter((at): at is Date => at !== null);
      reconciled.nextEvaluationAt = new Date(
        Math.min(...visits.map((at) => at.getTime())),
      );
    }

    if (judgement.waitingOn.length) {
      const retryAt = new Date(now.getTime() + ASSESS_RETRY_MS);
      reconciled.nextEvaluationAt =
        reconciled.nextEvaluationAt && reconciled.nextEvaluationAt < retryAt
          ? reconciled.nextEvaluationAt
          : retryAt;
    }

    if (reconciled.lapsesAt) {
      if (now >= reconciled.lapsesAt) {
        const mayLapse =
          problems.length === 0 &&
          (await this.readerCaughtUp(tx, row.userId, row.companionId));
        if (mayLapse) {
          reconciled.resolution = 'lapsed';
          reconciled.nextEvaluationAt = null;
          reconciled.candidates = [];
          reconciled.record = reconciled.record.filter(
            (event) => event.kind !== 'window_closed',
          );
        } else {
          const retryAt = new Date(now.getTime() + ASSESS_RETRY_MS);
          const stored = row.nextEvaluationAt;
          reconciled.nextEvaluationAt =
            !options.assess && stored && stored <= retryAt
              ? stored
              : reconciled.nextEvaluationAt &&
                  reconciled.nextEvaluationAt < retryAt
                ? reconciled.nextEvaluationAt
                : retryAt;
        }
      } else {
        reconciled.nextEvaluationAt =
          reconciled.nextEvaluationAt &&
          reconciled.nextEvaluationAt < reconciled.lapsesAt
            ? reconciled.nextEvaluationAt
            : reconciled.lapsesAt;
      }
    }

    if (reconciled.record.length) {
      const next = await this.nextSeq(tx, expectationId);

      const noticed =
        (await options
          .wakesAt?.(row.userId, row.companionId)
          .catch(() => null)) ?? now;
      await tx
        .insert(expectationEvents)
        .values(
          reconciled.record.map((event, i) => ({
            expectationId,
            kind: event.kind,
            description: event.description,
            payload: event.payload,
            termsVersion: row.version,
            dedupeKey: event.dedupeKey,
            seq: next + i,

            occurredAt: event.occurredAt,

            noticedAt: noticed,
          })),
        )
        .onConflictDoNothing();
    }

    const moved =
      row.resolution !== reconciled.resolution ||
      row.nextEvaluationAt?.getTime() !==
        reconciled.nextEvaluationAt?.getTime();

    if (moved) {
      await tx
        .update(expectations)
        .set({
          resolution: reconciled.resolution,
          nextEvaluationAt: reconciled.nextEvaluationAt,

          updatedAt: sql`greatest(${expectations.updatedAt}, ${now})`,
        })
        .where(eq(expectations.id, expectationId));
    }

    return { ok: true as const, terms: row.terms, reconciled, problems };
  }

  async create(
    input: {
      proposal: Proposal;
      terms: Terms;
      originatedInMessageId: string;
      concernId?: string | null;
    },
    existing?: Tx,
  ): Promise<Written> {
    const { proposal, terms, originatedInMessageId } = input;

    if (!areTerms(terms)) return { ok: false, why: 'invalid_terms' };

    if (terms.version !== 1) return { ok: false, why: 'invalid_terms' };

    const run = async (tx: Tx): Promise<Written> => {
      const from = await this.provenanceOf(tx, originatedInMessageId);
      if (!from) return { ok: false as const, why: 'no_such_message' as const };

      if (proposal.proposedBy !== from.author) {
        return { ok: false as const, why: 'not_the_actor' as const };
      }

      const committed =
        proposal.basis === 'committed' &&
        proposal.responsibleActor === from.author;

      if (proposal.basis === 'committed' && !committed) {
        return { ok: false as const, why: 'not_the_actor' as const };
      }

      const [row] = await tx
        .insert(expectations)
        .values({
          userId: from.userId,
          companionId: from.companionId,
          responsibleActor: proposal.responsibleActor,
          proposedBy: from.author,
          terms,
          version: terms.version,
          basis: proposal.basis,

          weight: capWeight(
            proposal.weight,
            proposal.responsibleActor,
            from.author,
            proposal.basis,
          ),
          originatedInMessageId,
          acceptedInMessageId: committed ? originatedInMessageId : null,
          acceptedVersion: committed ? terms.version : null,
          concernId: input.concernId ?? null,
          createdAt: from.saidAt,
          updatedAt: from.saidAt,
        })
        .returning({ id: expectations.id });

      await this.record(tx, row.id, from.saidAt, [
        {
          kind: 'proposed',

          description: proposedAs(
            from.author,
            proposal.responsibleActor,
            terms.action,
          ),
          payload: { of: 'terms', terms },
          messageId: originatedInMessageId,
          termsVersion: terms.version,
        },
        ...(committed
          ? [
              {
                kind: 'accepted' as const,
                description: `Undertaken in the same message: ${terms.action}`,
                payload: { of: 'terms' as const, terms },
                messageId: originatedInMessageId,
                termsVersion: terms.version,
              },
            ]
          : []),
      ]);

      const evaluation = await this.reconcileIn(tx, row.id, from.saidAt);

      return { ok: true as const, expectationId: row.id, evaluation };
    };

    return existing ? run(existing) : this.db.transaction(run);
  }

  async accept(
    input: {
      expectationId: string;
      acceptedInMessageId: string;
      expectedVersion: number;
    },
    existing?: Tx,
  ): Promise<Written> {
    const run = async (tx: Tx): Promise<Written> => {
      const from = await this.provenanceOf(tx, input.acceptedInMessageId);
      if (!from) return { ok: false as const, why: 'no_such_message' as const };

      const [row] = await tx
        .select({
          id: expectations.id,
          userId: expectations.userId,
          companionId: expectations.companionId,
          responsibleActor: expectations.responsibleActor,
          version: expectations.version,
          resolution: expectations.resolution,
          terms: expectations.terms,
        })
        .from(expectations)
        .where(eq(expectations.id, input.expectationId))
        .for('update')
        .limit(1);

      if (!row) return { ok: false as const, why: 'not_found' as const };

      if (row.userId !== from.userId || row.companionId !== from.companionId) {
        return { ok: false as const, why: 'not_found' as const };
      }

      if (row.responsibleActor !== from.author) {
        return { ok: false as const, why: 'not_the_actor' as const };
      }

      if (row.version !== input.expectedVersion) {
        return { ok: false as const, why: 'wrong_version' as const };
      }

      if (outcomeReached(row.resolution)) {
        return { ok: false as const, why: 'superseded' as const };
      }

      const settled = await this.lastLifecycleSeq(tx, row.id);
      if (settled !== null && from.seq < settled) {
        this.logger.warn(
          `Ignoring an acceptance of ${row.id} from message seq ${from.seq}; something at seq ${settled} already settled it.`,
        );
        return { ok: false as const, why: 'superseded' as const };
      }

      if (!areTerms(row.terms)) {
        return { ok: false as const, why: 'invalid_terms' as const };
      }

      await tx
        .update(expectations)
        .set({
          basis: 'committed',
          acceptedInMessageId: input.acceptedInMessageId,
          acceptedVersion: row.version,
          updatedAt: from.saidAt,
        })
        .where(eq(expectations.id, row.id));

      await this.record(tx, row.id, from.saidAt, [
        {
          kind: 'accepted',
          description: `Agreed to: ${row.terms.action}`,
          payload: { of: 'terms', terms: row.terms },
          messageId: input.acceptedInMessageId,
          termsVersion: row.version,
        },
      ]);

      const evaluation = await this.reconcileIn(tx, row.id, from.saidAt);
      await this.keepLetDowns(tx, row.id);
      return { ok: true as const, expectationId: row.id, evaluation };
    };

    return existing ? run(existing) : this.db.transaction(run);
  }

  async close(
    input: {
      expectationId: string;
      as: 'declined' | 'withdrawn';
      inMessageId: string;
    },
    existing?: Tx,
  ): Promise<Written> {
    const run = async (tx: Tx): Promise<Written> => {
      const from = await this.provenanceOf(tx, input.inMessageId);
      if (!from) return { ok: false as const, why: 'no_such_message' as const };

      const [row] = await tx
        .select({
          id: expectations.id,
          userId: expectations.userId,
          companionId: expectations.companionId,
          responsibleActor: expectations.responsibleActor,
          proposedBy: expectations.proposedBy,
          version: expectations.version,
          resolution: expectations.resolution,
          terms: expectations.terms,
        })
        .from(expectations)
        .where(eq(expectations.id, input.expectationId))
        .for('update')
        .limit(1);

      if (!row) return { ok: false as const, why: 'not_found' as const };
      if (row.userId !== from.userId || row.companionId !== from.companionId) {
        return { ok: false as const, why: 'not_found' as const };
      }

      const entitled =
        input.as === 'declined' ? row.responsibleActor : row.proposedBy;
      if (entitled !== from.author) {
        return { ok: false as const, why: 'not_the_actor' as const };
      }

      if (outcomeReached(row.resolution)) {
        return { ok: false as const, why: 'superseded' as const };
      }

      if (!areTerms(row.terms)) {
        return { ok: false as const, why: 'invalid_terms' as const };
      }

      await this.record(tx, row.id, from.saidAt, [
        {
          kind: input.as,
          description:
            input.as === 'declined'
              ? `Turned down: ${row.terms.action}`
              : `Taken back: ${row.terms.action}`,
          payload: { of: 'terms', terms: row.terms },
          messageId: input.inMessageId,
          termsVersion: row.version,
        },
      ]);

      const evaluation = await this.reconcileIn(tx, row.id, from.saidAt);
      await this.keepLetDowns(tx, row.id);
      return { ok: true as const, expectationId: row.id, evaluation };
    };

    return existing ? run(existing) : this.db.transaction(run);
  }

  async evidence(
    input: {
      expectationId: string;
      conditionId: string;
      association: Association;
      certain: boolean;
      inMessageId: string;
    },
    existing?: Tx,
  ): Promise<Written> {
    const run = async (tx: Tx): Promise<Written> => {
      const from = await this.provenanceOf(tx, input.inMessageId);
      if (!from) return { ok: false as const, why: 'no_such_message' as const };

      const [row] = await tx
        .select({
          id: expectations.id,
          userId: expectations.userId,
          companionId: expectations.companionId,
          responsibleActor: expectations.responsibleActor,
          version: expectations.version,
          terms: expectations.terms,
        })
        .from(expectations)
        .where(eq(expectations.id, input.expectationId))
        .for('update')
        .limit(1);

      if (!row) return { ok: false as const, why: 'not_found' as const };
      if (row.userId !== from.userId || row.companionId !== from.companionId) {
        return { ok: false as const, why: 'not_found' as const };
      }
      if (row.responsibleActor !== from.author) {
        return { ok: false as const, why: 'not_the_actor' as const };
      }

      if (!areTerms(row.terms)) {
        return { ok: false as const, why: 'invalid_terms' as const };
      }

      const condition = row.terms.conditions.find(
        (one) => one.id === input.conditionId,
      );
      if (!condition) {
        return { ok: false as const, why: 'no_such_condition' as const };
      }

      const standing = outcomeNow(
        (await this.judgementsOf([row.id], tx)).filter(
          (j) => j.conditionId === condition.id,
        ),
      );

      const wrote =
        standing !== 'met' &&
        (await this.record(tx, row.id, from.saidAt, [
          {
            kind: 'evidence',
            description: `Evidence that ${condition.what} happened.`,
            payload: {
              of: 'evidence',
              conditionId: condition.id,
              association: input.association,
              certain: input.certain,
            },
            messageId: input.inMessageId,
            termsVersion: row.version,

            dedupeKey: `${condition.id}#${await this.retractionsOf(
              tx,
              row.id,
              condition.id,
            )}@${input.inMessageId}`,
          },
        ]));

      if (wrote) {
        await tx
          .update(expectations)
          .set({
            updatedAt: sql`greatest(${expectations.updatedAt}, ${from.saidAt})`,
          })
          .where(eq(expectations.id, row.id));
      }

      const evaluation = await this.reconcileIn(tx, row.id, from.saidAt);
      await this.keepLetDowns(tx, row.id);
      return { ok: true as const, expectationId: row.id, evaluation };
    };

    return existing ? run(existing) : this.db.transaction(run);
  }

  async retract(
    input: {
      expectationId: string;
      conditionId: string;
      because: string;
      inMessageId: string;
    },
    existing?: Tx,
  ): Promise<Written> {
    const run = async (tx: Tx): Promise<Written> => {
      const from = await this.provenanceOf(tx, input.inMessageId);
      if (!from) return { ok: false as const, why: 'no_such_message' as const };

      const [row] = await tx
        .select({
          id: expectations.id,
          userId: expectations.userId,
          companionId: expectations.companionId,
          responsibleActor: expectations.responsibleActor,
          version: expectations.version,
          basis: expectations.basis,
          terms: expectations.terms,
        })
        .from(expectations)
        .where(eq(expectations.id, input.expectationId))
        .for('update')
        .limit(1);

      if (!row) return { ok: false as const, why: 'not_found' as const };
      if (row.userId !== from.userId || row.companionId !== from.companionId) {
        return { ok: false as const, why: 'not_found' as const };
      }
      const theirOwnWork = row.responsibleActor === from.author;
      const disputingHers =
        row.responsibleActor === 'companion' && from.author === 'user';
      if (!theirOwnWork && !disputingHers) {
        return { ok: false as const, why: 'not_the_actor' as const };
      }
      if (!areTerms(row.terms)) {
        return { ok: false as const, why: 'invalid_terms' as const };
      }

      const condition = row.terms.conditions.find(
        (one) => one.id === input.conditionId,
      );
      if (!condition) {
        return { ok: false as const, why: 'no_such_condition' as const };
      }

      await this.record(tx, row.id, from.saidAt, [
        {
          kind: 'assessed',
          description: `Taken back: ${condition.what} had been reported and was not.`,
          payload: {
            of: 'assessment',
            conditionId: condition.id,
            outcome: 'unknown',
            because: input.because,
            footing: row.basis,

            attribution: 'unknown',
          },
          messageId: input.inMessageId,
          termsVersion: row.version,

          dedupeKey: null,
        },
      ]);

      await tx
        .update(expectations)
        .set({
          updatedAt: sql`greatest(${expectations.updatedAt}, ${from.saidAt})`,
        })
        .where(eq(expectations.id, row.id));

      const evaluation = await this.reconcileIn(tx, row.id, from.saidAt);
      await this.keepLetDowns(tx, row.id);
      return { ok: true as const, expectationId: row.id, evaluation };
    };

    return existing ? run(existing) : this.db.transaction(run);
  }

  async explain(
    input: {
      expectationId: string;
      conditionId: string;
      attribution: 'actor' | 'circumstance';
      because: string;

      apologised?: boolean;
      inMessageId: string;
    },
    existing?: Tx,
  ): Promise<Written> {
    const run = async (tx: Tx): Promise<Written> => {
      const from = await this.provenanceOf(tx, input.inMessageId);
      if (!from) return { ok: false as const, why: 'no_such_message' as const };

      const [row] = await tx
        .select()
        .from(expectations)
        .where(eq(expectations.id, input.expectationId))
        .for('update')
        .limit(1);
      if (!row) return { ok: false as const, why: 'not_found' as const };

      if (row.userId !== from.userId || row.companionId !== from.companionId) {
        return { ok: false as const, why: 'not_found' as const };
      }

      if (row.responsibleActor !== from.author) {
        return { ok: false as const, why: 'not_the_actor' as const };
      }

      if (!areTerms(row.terms)) {
        return { ok: false as const, why: 'invalid_terms' as const };
      }

      const condition = row.terms.conditions.find(
        (each) => each.id === input.conditionId,
      );
      if (!condition) {
        return { ok: false as const, why: 'no_such_condition' as const };
      }

      const standing = explanationNow(
        (await this.judgementsOf([row.id], tx)).filter(
          (j) => j.conditionId === condition.id,
        ),
      );
      const repeated =
        standing !== null &&
        standing.attribution === input.attribution &&
        (!input.apologised || standing.apologised);

      if (!repeated)
        await this.record(tx, row.id, from.saidAt, [
          {
            kind: 'assessed',
            description:
              `Not done, and they said why: ${condition.what}. ` +
              `Put down to ${input.attribution}.`,
            payload: {
              of: 'assessment',
              conditionId: condition.id,
              outcome: 'failed',
              because: input.because,
              footing: row.basis,
              attribution: input.attribution,
              ...(input.apologised ? { apologised: true } : {}),
            },
            messageId: input.inMessageId,
            termsVersion: row.version,

            dedupeKey: `explain:${condition.id}:${input.attribution}#${await this.retractionsOf(
              tx,
              row.id,
              condition.id,
            )}@${input.inMessageId}`,
          },
        ]);

      await tx
        .update(expectations)
        .set({
          updatedAt: sql`greatest(${expectations.updatedAt}, ${from.saidAt})`,
        })
        .where(eq(expectations.id, row.id));

      const evaluation = await this.reconcileIn(tx, row.id, from.saidAt);
      await this.keepLetDowns(tx, row.id);
      return { ok: true as const, expectationId: row.id, evaluation };
    };

    return existing ? run(existing) : this.db.transaction(run);
  }

  private async keepLetDowns(tx: Tx, expectationId: string): Promise<void> {
    if (!this.grudges) return;
    const grudges = this.grudges;
    try {
      await tx.transaction(async (inner) => {
        const [row] = await inner
          .select({
            userId: expectations.userId,
            companionId: expectations.companionId,
            responsibleActor: expectations.responsibleActor,
            basis: expectations.basis,
            terms: expectations.terms,
          })
          .from(expectations)
          .where(eq(expectations.id, expectationId))
          .limit(1);
        if (!row || row.responsibleActor !== 'user' || !areTerms(row.terms))
          return;
        const terms = row.terms;

        const period = blamePeriod(
          await this.judgementsOf([expectationId], inner),
          row.basis,
        );

        const current: LetDown[] = [];
        if (period) {
          const notDone =
            period.blamed.length < terms.conditions.length
              ? period.blamed.map(
                  (part) =>
                    terms.conditions.find((c) => c.id === part.conditionId)
                      ?.what ?? '',
                )
              : [];
          const cause = letDownCause(terms.action, notDone);

          if (!cause) return;

          const saidIn = async (messageId: string | null | undefined) =>
            messageId
              ? (
                  await inner
                    .select({
                      seq: messages.seq,
                      createdAt: messages.createdAt,
                    })
                    .from(messages)
                    .where(eq(messages.id, messageId))
                    .limit(1)
                )[0]
              : undefined;
          const opened = await saidIn(period.began.messageId);
          const apology = period.apologisedIn;
          const apologisedIn = apology
            ? await saidIn(apology.messageId)
            : undefined;

          current.push({
            sourceKey: `agreement:${expectationId}:${period.began.messageId ?? period.began.id}`,
            cause,
            openedAt: opened?.createdAt ?? new Date(),
            apologisedIn: apology
              ? `explained:${apologisedIn ? Number(apologisedIn.seq) : apology.id}`
              : null,
          });
        }

        await grudges.keepLetDowns(
          inner,
          { userId: row.userId, companionId: row.companionId },
          expectationId,
          current,
          new Date(),
        );
      });
    } catch (err) {
      this.logger.warn(
        `Could not keep let-downs for ${expectationId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  async repairLetDowns(userId: string, companionId: string): Promise<void> {
    if (!this.grudges) return;
    const open = await this.db
      .selectDistinct({ expectationId: companionGrudges.expectationId })
      .from(companionGrudges)
      .where(
        and(
          eq(companionGrudges.userId, userId),
          eq(companionGrudges.companionId, companionId),
          eq(companionGrudges.kind, 'let_down'),
          isNull(companionGrudges.settledAt),
          isNotNull(companionGrudges.expectationId),
        ),
      );
    for (const { expectationId } of open) {
      if (!expectationId) continue;
      await this.db.transaction(async (tx) => {
        const [row] = await tx
          .select({ id: expectations.id })
          .from(expectations)
          .where(eq(expectations.id, expectationId))
          .for('update')
          .limit(1);
        if (row) await this.keepLetDowns(tx, row.id);
      });
    }
  }

  private async lastLifecycleSeq(
    tx: Tx,
    expectationId: string,
  ): Promise<number | null> {
    const [row] = await tx
      .select({ latest: sql<number | null>`max(${messages.seq})` })
      .from(expectationEvents)
      .innerJoin(messages, eq(expectationEvents.messageId, messages.id))
      .where(
        and(
          eq(expectationEvents.expectationId, expectationId),
          inArray(expectationEvents.kind, [...LIFECYCLE]),
        ),
      );

    return row?.latest === null || row?.latest === undefined
      ? null
      : Number(row.latest);
  }

  private async provenanceOf(
    tx: Tx,
    messageId: string,
  ): Promise<Provenance | null> {
    const [row] = await tx
      .select({
        role: messages.role,
        createdAt: messages.createdAt,
        seq: messages.seq,
        userId: conversations.userId,
        companionId: conversations.companionId,
      })
      .from(messages)
      .innerJoin(conversations, eq(messages.conversationId, conversations.id))
      .where(eq(messages.id, messageId))
      .limit(1);

    if (!row) return null;

    const author: Actor | null =
      row.role === 'user'
        ? 'user'
        : row.role === 'assistant'
          ? 'companion'
          : null;

    if (!author) {
      this.logger.error(
        `Message ${messageId} has role "${row.role}", which names nobody.`,
      );
      return null;
    }

    return {
      userId: row.userId,
      companionId: row.companionId,
      author,
      saidAt: row.createdAt ?? new Date(),
      seq: Number(row.seq),
    };
  }

  private async record(
    tx: Tx,
    expectationId: string,
    at: Date,
    events: {
      kind: ExpectationEventKind;
      description: string;
      payload: EventPayload;
      messageId: string;
      termsVersion: number;

      dedupeKey?: string | null;
    }[],
  ): Promise<number> {
    if (!events.length) return 0;
    const next = await this.nextSeq(tx, expectationId);

    const written = await tx
      .insert(expectationEvents)
      .values(
        events.map((event, i) => ({
          expectationId,
          kind: event.kind,
          description: event.description,
          payload: event.payload,
          messageId: event.messageId,
          termsVersion: event.termsVersion,

          dedupeKey: event.dedupeKey ?? null,
          seq: next + i,
          occurredAt: at,
          noticedAt: at,
        })),
      )
      .onConflictDoNothing()
      .returning({ id: expectationEvents.id });

    return written.length;
  }

  async undertakingsFor(
    userId: string,
    companionId: string,
    now: Date,
  ): Promise<Undertaking[]> {
    const noticed = sql<boolean>`exists (
      select 1 from "expectation_events" as nv
      where nv."expectation_id" = "expectations"."id"
        and nv."noticed_at" is not null
        and nv."noticed_at" <= ${now}
        and (
          nv."kind" = 'evidence'
          or (
            nv."kind" = 'assessed'
            and nv."payload"->>'outcome' in ('met', 'failed')
          )
        )
    )`;

    const rows = await this.db
      .select({
        id: expectations.id,
        responsibleActor: expectations.responsibleActor,
        basis: expectations.basis,
        acceptedVersion: expectations.acceptedVersion,
        resolution: expectations.resolution,
        weight: expectations.weight,
        updatedAt: expectations.updatedAt,
        noticed,
      })
      .from(expectations)
      .where(
        and(
          eq(expectations.userId, userId),
          eq(expectations.companionId, companionId),
          gte(expectations.updatedAt, new Date(now.getTime() - FADES_BY_MS)),
        ),
      )
      .orderBy(desc(expectations.updatedAt));

    const blamed = blamedNow(
      await this.judgementsOf(rows.map((row) => row.id)),
    );

    return rows.map((row) => ({
      responsibleActor: row.responsibleActor,
      basis: row.basis,

      accepted: row.acceptedVersion !== null,
      resolution: row.resolution,
      weight: row.weight,

      attribution: blamed.has(row.id) ? 'actor' : null,
      noticed: row.noticed,
      settledAt: row.updatedAt,
    }));
  }

  async unfelt(
    userId: string,
    companionId: string,
    limit = MOST_UNFELT,
    now: Date = new Date(),
  ): Promise<UnfeltExpectation[]> {
    const rows = await this.db
      .select({
        id: expectationEvents.id,
        expectationId: expectationEvents.expectationId,
        kind: expectationEvents.kind,
        payload: expectationEvents.payload,
        noticedAt: expectationEvents.noticedAt,
        basis: expectations.basis,
        responsibleActor: expectations.responsibleActor,
        weight: expectations.weight,
      })
      .from(expectationEvents)
      .innerJoin(
        expectations,
        eq(expectations.id, expectationEvents.expectationId),
      )
      .where(
        and(
          isNull(expectationEvents.appliedToEmotionAt),
          isNotNull(expectationEvents.noticedAt),

          lte(expectationEvents.noticedAt, now),
          eq(expectations.userId, userId),
          eq(expectations.companionId, companionId),
        ),
      )
      .orderBy(asc(expectationEvents.noticedAt))
      .limit(limit);

    const revisions = await this.revisionsFor(rows);

    return rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      outcome:
        row.payload?.of === 'assessment' ? row.payload.outcome : undefined,
      footing:
        row.payload?.of === 'assessment' ? row.payload.footing : undefined,
      attribution:
        row.payload?.of === 'assessment' ? row.payload.attribution : undefined,
      noticedAt: row.noticedAt!,
      basis: row.basis,
      responsibleActor: row.responsibleActor,
      weight: row.weight,
      ...(revisions.get(row.id) ?? {}),
    }));
  }

  private async revisionsFor(
    batch: readonly {
      id: string;
      expectationId: string;
      kind: string;
      payload: EventPayload | null;
    }[],
  ) {
    const failing = [
      ...new Set(
        batch
          .filter(
            (row) =>
              row.kind === 'assessed' &&
              row.payload?.of === 'assessment' &&
              row.payload.outcome === 'failed',
          )
          .map((row) => row.expectationId),
      ),
    ];
    if (!failing.length) return new Map<string, Partial<UnfeltExpectation>>();

    const judgements = await this.judgementsOf(failing);

    return revisionsOf(judgements, new Set(batch.map((row) => row.id)));
  }

  private async judgementsOf(
    expectationIds: readonly string[],

    on: Tx | NodePgDatabase<typeof schema> = this.db,
  ): Promise<Judgement[]> {
    if (!expectationIds.length) return [];
    const history = await on
      .select({
        id: expectationEvents.id,
        expectationId: expectationEvents.expectationId,
        kind: expectationEvents.kind,
        payload: expectationEvents.payload,
        seq: expectationEvents.seq,
        appliedToEmotionAt: expectationEvents.appliedToEmotionAt,
        messageId: expectationEvents.messageId,
      })
      .from(expectationEvents)
      .where(
        and(
          inArray(expectationEvents.expectationId, [...expectationIds]),
          inArray(expectationEvents.kind, ['assessed', 'evidence']),
        ),
      );

    const judgements: Judgement[] = [];
    for (const row of history) {
      const p = row.payload;
      if (row.kind === 'assessed' && p?.of === 'assessment') {
        judgements.push({
          id: row.id,
          expectationId: row.expectationId,
          conditionId: p.conditionId,
          seq: row.seq,
          kind: 'assessed',
          outcome: p.outcome,
          footing: p.footing,
          attribution: p.attribution,
          felt: row.appliedToEmotionAt !== null,
          messageId: row.messageId,
          apologised: p.apologised === true,
        });
      } else if (row.kind === 'evidence' && p?.of === 'evidence') {
        judgements.push({
          id: row.id,
          expectationId: row.expectationId,
          conditionId: p.conditionId,
          seq: row.seq,
          kind: 'evidence',
          felt: row.appliedToEmotionAt !== null,
        });
      }
    }
    return judgements;
  }

  async markFelt(
    eventIds: string[],

    on: Tx | NodePgDatabase<typeof schema> = this.db,
  ): Promise<void> {
    if (!eventIds.length) return;

    await on
      .update(expectationEvents)
      .set({ appliedToEmotionAt: new Date() })
      .where(inArray(expectationEvents.id, eventIds));
  }

  async due(now: Date, limit = 50): Promise<string[]> {
    const rows = await this.db
      .select({ id: expectations.id })
      .from(expectations)
      .where(
        and(
          eq(expectations.resolution, 'pending'),
          isNotNull(expectations.nextEvaluationAt),
          lte(expectations.nextEvaluationAt, now),
        ),
      )
      .orderBy(asc(expectations.nextEvaluationAt))
      .limit(limit);

    return rows.map((row) => row.id);
  }

  async canFollowUp(
    target: { expectationId: string; conditionId: string; episode: string },
    tx: Tx,
    now: Date,
  ): Promise<boolean> {
    const evaluated = await this.reconcileIn(tx, target.expectationId, now);
    return (
      evaluated.ok &&
      !evaluated.problems.length &&
      evaluated.reconciled.resolution === 'pending' &&
      evaluated.reconciled.candidates.some(
        (one) =>
          one.conditionId === target.conditionId &&
          one.episode === target.episode,
      )
    );
  }

  async recordFollowUp(
    expectationId: string,
    covered: readonly { conditionId: string; episode: string }[],
    messageId: string,
    now: Date,
    existing?: Tx,
  ): Promise<void> {
    if (!covered.length) return;

    const run = async (tx: Tx): Promise<void> => {
      const [row] = await tx
        .select({ version: expectations.version })
        .from(expectations)
        .where(eq(expectations.id, expectationId))
        .for('update')
        .limit(1);

      if (!row) {
        this.logger.warn(
          `Asked to record a follow-up for unknown expectation ${expectationId}.`,
        );
        return;
      }

      const next = await this.nextSeq(tx, expectationId);
      await tx
        .insert(expectationEvents)
        .values(
          covered.map((one, i) => ({
            expectationId,
            kind: 'followed_up' as const,
            description: `Raised ${one.conditionId} with them.`,
            payload: {
              of: 'followed_up' as const,
              conditionId: one.conditionId,
              episode: one.episode,
            },
            termsVersion: row.version,
            dedupeKey: one.episode,
            messageId,
            seq: next + i,
            occurredAt: now,

            noticedAt: now,
          })),
        )
        .onConflictDoNothing();
    };

    return existing ? run(existing) : this.db.transaction(run);
  }

  private async retractionsOf(
    tx: Tx,
    expectationId: string,
    conditionId: string,
  ): Promise<number> {
    const [row] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(expectationEvents)
      .where(
        and(
          eq(expectationEvents.expectationId, expectationId),
          eq(expectationEvents.kind, 'assessed'),
          sql`${expectationEvents.payload}->>'conditionId' = ${conditionId}`,
          sql`${expectationEvents.payload}->>'outcome' = 'unknown'`,
        ),
      );

    return Number(row?.n ?? 0);
  }

  private async nextSeq(tx: Tx, expectationId: string): Promise<number> {
    const [row] = await tx
      .select({
        highest: sql<number>`coalesce(max(${expectationEvents.seq}), 0)`,
      })
      .from(expectationEvents)
      .where(eq(expectationEvents.expectationId, expectationId));

    return Number(row?.highest ?? 0) + 1;
  }

  async defer(expectationId: string, now: Date): Promise<void> {
    await this.db.transaction((tx) => this.backOff(tx, expectationId, now));
  }

  private async readerCaughtUp(
    tx: Tx,
    userId: string,
    companionId: string,
  ): Promise<boolean> {
    const [behind] = await tx
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(
          eq(conversations.userId, userId),
          eq(conversations.companionId, companionId),
          sql`exists (
            select 1 from ${messages}
            where ${messages.conversationId} = ${conversations.id}
              and ${messages.seq} > coalesce(${conversations.expectationsReadUpToSeq}, 0)
          )`,
        ),
      )
      .limit(1);

    return !behind;
  }

  private async backOff(
    tx: Tx,
    expectationId: string,
    now: Date,
  ): Promise<void> {
    await tx
      .update(expectations)
      .set({
        nextEvaluationAt: new Date(now.getTime() + UNREADABLE_BACKOFF_MS),
      })
      .where(eq(expectations.id, expectationId));
  }
}
