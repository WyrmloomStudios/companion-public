import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import { ScheduleService } from '../schedule/schedule.service';
import {
  companions,
  conversations,
  expectationEvents,
  expectations,
  messages,
  scheduleProfiles,
  users,
} from '../../db/schema';
import { MOST_GRUDGE_DAYS } from '../grudges/grudges';
import { extractJson } from '../common/untrusted';
import { EventRow, foldEvents } from './observed';
import { DB_TOKEN } from '../database/database.tokens';
import { LlmService } from '../llm/llm.service';
import {
  CONTEXT_CHARS,
  CONTEXT_TURNS,
  MESSAGE_CHARS,
  OUTPUT_TOKENS,
  expectationsPrompt,
} from './expectations.prompt';
import { ExpectationsRepository, Tx, Written } from './expectations.repository';
import { ConditionState, ExpectationView } from './expectations.narrate';
import { worthReading } from './gate';
import { Candidate, Operation, readOperations } from './operations';
import { termsFrom } from './read';
import { attachmentSummary, undescribedPictures } from './attachments';
import { WantsRepository } from '../wants/wants.repository';

export type Outcome =
  | { read: 'skipped'; why: 'nothing_open_and_no_markers' | 'no_such_message' }
  | { read: 'nothing' }
  | { read: 'applied'; applied: Applied[]; problems: string[] }
  | { read: 'unreadable'; problems: string[] }
  | { read: 'unavailable'; why: string };

export interface Applied {
  operation: Operation['op'];
  result: Written;
}

type Prepared =
  | {
      then: 'apply';
      messageId: string;
      seq: number;
      conversationId: string;
      saidAt: Date;

      userId: string;
      companionId: string;
      operations: Operation[];
      problems: string[];
      evidenceVersions?: Record<string, number>;
    }
  | {
      then: 'advance';
      seq: number;
      conversationId: string;
      outcome: Outcome;
      asked: boolean;
    }
  | { then: 'retry'; outcome: Outcome }
  | { then: 'count'; seq: number; conversationId: string; outcome: Outcome };

export const UNDESCRIBED_GRACE_MS = 2 * 60 * 1000;

const TIMEOUT_MS = 20_000;

const MOST_ATTEMPTS = 3;

const DRAIN_BATCH = 20;

const PENDING_BATCH = 25;

const DUE_PAGE = 50;

const DUE_ROWS_PER_TICK = 500;
const DUE_MS_PER_TICK = 20_000;

export const REACTIVE_BUDGET_MS = 4_000;

const WAIT_ONLY_IF_OPEN = true;

export interface Raisable {
  expectationId: string;
  conditionId: string;
  episode: string;

  action: string;

  what: string;

  mine: boolean;
  because: 'window_elapsed' | 'needs_clarification';

  said: string | null;
  agoMs: number | null;
}

export interface Swept {
  examined: number;

  closed: number;

  settled: number;

  deferred: number;
}

export interface Drained {
  examined: number;

  asked: number;

  applied: number;

  skipped: number;

  stopped: 'quarantined' | 'unavailable' | 'unreadable' | null;
}

@Injectable()
export class ExpectationsService {
  private readonly logger = new Logger(ExpectationsService.name);

  constructor(
    @Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>,
    private readonly llm: LlmService,
    private readonly repository: ExpectationsRepository,

    @Optional() private readonly schedule?: ScheduleService,

    @Optional() private readonly wants?: WantsRepository,
  ) {}

  async read(messageId: string): Promise<Outcome> {
    const prepared = await this.prepare(messageId);
    if (prepared.then !== 'apply') return prepared.outcome;

    return this.db.transaction(async (tx) => {
      const applied = await this.applyIn(tx, prepared);
      return {
        read: 'applied' as const,
        applied,
        problems: prepared.problems,
      };
    });
  }

  private async prepare(
    messageId: string,
    evidenceOnly = false,
  ): Promise<Prepared> {
    const [said] = await this.db
      .select({
        content: messages.content,
        attachments: messages.attachments,
        role: messages.role,
        createdAt: messages.createdAt,
        seq: messages.seq,
        conversationId: messages.conversationId,
        userId: conversations.userId,
        companionId: conversations.companionId,
      })
      .from(messages)
      .innerJoin(conversations, eq(messages.conversationId, conversations.id))
      .where(eq(messages.id, messageId))
      .limit(1);

    if (!said) {
      return {
        then: 'advance',
        seq: 0,
        conversationId: '',
        outcome: { read: 'skipped', why: 'no_such_message' },
        asked: false,
      };
    }

    const speaker =
      said.role === 'user'
        ? ('user' as const)
        : said.role === 'assistant'
          ? ('companion' as const)
          : null;

    if (!speaker) {
      this.logger.error(
        `Message ${messageId} has role "${said.role}", which names nobody.`,
      );
      return {
        then: 'advance',
        seq: said.seq,
        conversationId: said.conversationId,
        outcome: { read: 'skipped', why: 'no_such_message' },
        asked: false,
      };
    }

    const open = await this.openFor(
      said.userId,
      said.companionId,
      said.createdAt ?? undefined,
    );

    const unlooked = undescribedPictures(said.attachments).length > 0;
    const age = Date.now() - (said.createdAt?.getTime() ?? 0);
    if (
      !evidenceOnly &&
      open.length &&
      unlooked &&
      age < UNDESCRIBED_GRACE_MS
    ) {
      return {
        then: 'retry',
        outcome: {
          read: 'unavailable',
          why: 'waiting for somebody to look at the picture',
        },
      };
    }

    const forming =
      speaker === 'companion' && this.wants
        ? await this.wants
            .open(said.userId, said.companionId)
            .then((want) => (want?.status === 'forming' ? want : null))
            .catch(() => null)
        : null;

    if (
      !open.length &&
      !forming &&
      (evidenceOnly || !worthReading(said.content))
    ) {
      return {
        then: 'advance',
        seq: said.seq,
        conversationId: said.conversationId,
        outcome: { read: 'skipped', why: 'nothing_open_and_no_markers' },
        asked: false,
      };
    }

    const saidAt = said.createdAt ?? new Date();
    const zones = await this.zonesFor(said.userId, said.companionId, saidAt);
    const name = await this.nameOf(said.companionId);

    const request = expectationsPrompt({
      message: said.content.slice(0, MESSAGE_CHARS),
      speaker,
      companionName: name,
      context: await this.contextFor(said.conversationId, said.seq, name),
      localNow: {
        user: localTime(saidAt, zones.user),
        companion: localTime(saidAt, zones.companion),
      },
      open,
      want: forming ? { id: forming.id, what: forming.what } : null,
      attachments: said.attachments ?? [],
    });

    let reply: string;
    try {
      reply = await this.llm.chat(
        request.system +
          (evidenceOnly
            ? '\nThis is a delayed attachment description for an already read message. Return only evidence operations supported by the described pictures. Do not repeat proposals, acceptances, refusals, retractions, or explanations.'
            : ''),
        [{ role: 'user', content: request.user }],
        {
          max_tokens: OUTPUT_TOKENS,

          temperature: 0.2,
          structured: true,
          timeoutMs: TIMEOUT_MS,
        },
      );
    } catch (error) {
      const why = error instanceof Error ? error.message : 'unknown';
      this.logger.warn(`Could not read message ${messageId}: ${why}`);
      return { then: 'retry', outcome: { read: 'unavailable', why } };
    }

    if (!reply.trim()) {
      return {
        then: 'retry',
        outcome: { read: 'unavailable', why: 'the reply was empty' },
      };
    }

    const { operations, problems } = readOperations(
      extractJson(reply, 'object'),
      {
        speaker,
        said: said.content,
        assumedZone: zones,
        open,
        want: forming ? { id: forming.id } : undefined,

        pictures: (said.attachments ?? [])
          .filter((one) => one.isImage)
          .map((one) => ({ described: Boolean(one.description?.trim()) })),
      },
    );

    if (!operations.length) {
      return problems.length
        ? {
            then: 'count',
            seq: said.seq,
            conversationId: said.conversationId,
            outcome: { read: 'unreadable', problems },
          }
        : {
            then: 'advance',
            seq: said.seq,
            conversationId: said.conversationId,
            outcome: { read: 'nothing' },
            asked: true,
          };
    }

    return {
      then: 'apply',
      messageId,
      seq: said.seq,
      conversationId: said.conversationId,
      saidAt,
      userId: said.userId,
      companionId: said.companionId,
      operations: evidenceOnly
        ? operations.filter((op) => op.op === 'evidence')
        : operations,
      problems,
      evidenceVersions: evidenceOnly
        ? Object.fromEntries(open.map((one) => [one.id, one.version]))
        : undefined,
    };
  }

  private async canReplayEvidence(
    tx: Tx,
    prepared: Extract<Prepared, { then: 'apply' }>,
    operation: Operation,
  ): Promise<boolean> {
    if (operation.op !== 'evidence') return false;
    const [row] = await tx
      .select()
      .from(expectations)
      .where(eq(expectations.id, operation.expectationId))
      .for('update');
    if (
      !row ||
      row.version !== prepared.evidenceVersions?.[row.id] ||
      row.resolution === 'declined' ||
      row.resolution === 'withdrawn'
    )
      return false;
    const [origin] = await tx
      .select({ seq: messages.seq })
      .from(messages)
      .where(eq(messages.id, row.originatedInMessageId));
    if (!origin || origin.seq > prepared.seq) return false;

    const [superseded] = await tx
      .select({ id: expectationEvents.id })
      .from(expectationEvents)
      .innerJoin(messages, eq(messages.id, expectationEvents.messageId))
      .where(
        and(
          eq(expectationEvents.expectationId, row.id),
          gt(messages.seq, prepared.seq),
          sql`(${expectationEvents.kind} in ('amended', 'declined', 'withdrawn') or
          (${expectationEvents.kind} = 'assessed' and ${expectationEvents.payload}->>'outcome' = 'unknown'
           and ${expectationEvents.payload}->>'conditionId' = ${operation.conditionId}))`,
        ),
      )
      .limit(1);
    return !superseded;
  }

  private async ackDescription(
    db: Tx | NodePgDatabase<typeof schema>,
    id: string,
    revision: number,
  ) {
    await db
      .update(messages)
      .set({
        expectationsAttachmentRevision: sql`greatest(${messages.expectationsAttachmentRevision}, ${revision})`,
        expectationsAttachmentAttempts: 0,
      })
      .where(eq(messages.id, id));
  }

  private async nextDescription(conversationId: string) {
    const [row] = await this.db
      .select({ id: messages.id, revision: messages.attachmentRevision })
      .from(messages)
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .where(
        and(
          eq(messages.conversationId, conversationId),
          lte(
            messages.seq,
            sql`coalesce(${conversations.expectationsReadUpToSeq}, 0)`,
          ),
          gt(
            messages.attachmentRevision,
            messages.expectationsAttachmentRevision,
          ),
          lt(messages.expectationsAttachmentAttempts, MOST_ATTEMPTS),
        ),
      )
      .orderBy(asc(messages.seq))
      .limit(1);
    return row;
  }

  private async finishDescription(
    late: { id: string; revision: number },
    prepared: Prepared,
  ) {
    await this.db.transaction(async (tx) => {
      if (prepared.then === 'retry') return;

      await tx
        .select({ id: conversations.id })
        .from(conversations)
        .where(eq(conversations.id, prepared.conversationId))
        .for('update');
      const [row] = await tx
        .select()
        .from(messages)
        .where(eq(messages.id, late.id))
        .for('update');
      if (!row || row.expectationsAttachmentRevision >= late.revision) return;
      if (prepared.then === 'count') {
        if (row.attachmentRevision === late.revision)
          await tx
            .update(messages)
            .set({
              expectationsAttachmentAttempts: sql`${messages.expectationsAttachmentAttempts} + 1`,
            })
            .where(eq(messages.id, late.id));
        return;
      }
      if (prepared.then === 'apply') await this.applyIn(tx, prepared);
      await this.ackDescription(tx, late.id, late.revision);
    });
  }

  private async applyIn(
    tx: Tx,
    prepared: Extract<Prepared, { then: 'apply' }>,
  ): Promise<Applied[]> {
    const applied: Applied[] = [];

    for (const operation of prepared.operations) {
      if (
        prepared.evidenceVersions &&
        !(await this.canReplayEvidence(tx, prepared, operation))
      )
        continue;
      applied.push({
        operation: operation.op,
        result: await this.apply(
          operation,
          prepared.messageId,
          prepared.saidAt,
          tx,
          { userId: prepared.userId, companionId: prepared.companionId },
        ),
      });
    }

    return applied;
  }

  private async linkWant(
    tx: Tx,
    input: {
      wantId: string;
      expectationId: string;
      messageId: string;
      userId: string;
      companionId: string;
      at: Date;
    },
  ): Promise<void> {
    if (!this.wants) return;
    const linked = await this.wants.link(tx, input);
    if (!linked.linked) return;
    const weight = Math.min(0.5, Math.max(0.2, 0.2 + linked.strength * 0.03));
    await tx
      .update(expectations)
      .set({ weight })
      .where(eq(expectations.id, input.expectationId));
    this.logger.log(
      `Want ${input.wantId} voiced as expectation ${input.expectationId} (weight ${weight.toFixed(2)})`,
    );
  }

  private async apply(
    operation: Operation,
    messageId: string,
    saidAt: Date,
    tx: Tx,
    pair: { userId: string; companionId: string },
  ): Promise<Written> {
    switch (operation.op) {
      case 'create': {
        const written = await this.repository.create(
          {
            proposal: operation.proposal,

            terms: termsFrom(operation.proposal, saidAt),
            originatedInMessageId: messageId,
          },
          tx,
        );
        if (written.ok && operation.wantId && this.wants)
          await this.linkWant(tx, {
            wantId: operation.wantId,
            expectationId: written.expectationId,
            messageId,
            at: saidAt,
            ...pair,
          });
        return written;
      }

      case 'accept':
        return this.repository.accept(
          {
            expectationId: operation.expectationId,
            acceptedInMessageId: messageId,
            expectedVersion: operation.expectedVersion,
          },
          tx,
        );

      case 'close':
        return this.repository.close(
          {
            expectationId: operation.expectationId,
            as: operation.as,
            inMessageId: messageId,
          },
          tx,
        );

      case 'retract':
        return this.repository.retract(
          {
            expectationId: operation.expectationId,
            conditionId: operation.conditionId,
            because: operation.because,
            inMessageId: messageId,
          },
          tx,
        );

      case 'explain':
        return this.repository.explain(
          {
            expectationId: operation.expectationId,
            conditionId: operation.conditionId,
            attribution: operation.attribution,
            because: operation.because,
            apologised: operation.apologised === true,
            inMessageId: messageId,
          },
          tx,
        );

      case 'evidence':
        return this.repository.evidence(
          {
            expectationId: operation.expectationId,
            conditionId: operation.conditionId,
            association: operation.association,
            certain: operation.certain,
            inMessageId: messageId,
          },
          tx,
        );
    }
  }

  async repairLetDowns(userId: string, companionId: string): Promise<void> {
    try {
      await this.repository.repairLetDowns(userId, companionId);
    } catch (error) {
      this.logger.warn(
        `Could not repair let-downs for ${userId}/${companionId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  async forPrompt(
    userId: string,
    companionId: string,
    now = new Date(),
  ): Promise<ExpectationView[]> {
    const rows = await this.db
      .select({
        id: expectations.id,
        basis: expectations.basis,
      })
      .from(expectations)
      .where(
        and(
          eq(expectations.userId, userId),
          eq(expectations.companionId, companionId),
          eq(expectations.resolution, 'pending'),
        ),
      )
      .orderBy(asc(expectations.createdAt))
      .limit(MOST_CANDIDATES);

    const views: ExpectationView[] = [];

    const raisable: { view: ExpectationView; at: number; raising: Raisable }[] =
      [];

    for (const row of rows) {
      const evaluated = await this.repository
        .evaluate(row.id, now)
        .catch((error: unknown) => {
          this.logger.warn(
            `Could not reconcile ${row.id} for a prompt: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
          return null;
        });

      if (!evaluated?.ok) continue;

      const { terms, reconciled } = evaluated;

      if (reconciled.resolution === 'lapsed') continue;
      const view: ExpectationView = {
        action: terms.action,
        mine: terms.responsibleActor === 'companion',
        basis: row.basis,
        conditions: terms.conditions.map((condition) => {
          const state = reconciled.conditions.find(
            (one) => one.conditionId === condition.id,
          );
          return {
            what: condition.what,
            state: stateOf(state?.timing, state?.outcome),
            said:
              condition.when.kind === 'window'
                ? condition.when.window.phrase
                : condition.when.kind === 'unresolved'
                  ? condition.when.intent.phrase
                  : null,
          };
        }),
        askable: false,
      };

      views.push(view);

      for (const candidate of reconciled.candidates) {
        const condition = terms.conditions.find(
          (one) => one.id === candidate.conditionId,
        );
        if (!condition) continue;
        const at =
          condition.when.kind === 'window'
            ? Date.parse(condition.when.window.closesAt)
            : Number.MAX_SAFE_INTEGER;
        raisable.push({
          view,
          at,
          raising: {
            expectationId: row.id,
            conditionId: condition.id,
            episode: candidate.episode,
            action: terms.action,
            what: condition.what,
            mine: terms.responsibleActor === 'companion',
            because: candidate.because,
            said:
              condition.when.kind === 'window'
                ? condition.when.window.phrase
                : condition.when.kind === 'unresolved'
                  ? condition.when.intent.phrase
                  : null,
            agoMs:
              at === Number.MAX_SAFE_INTEGER
                ? null
                : Math.max(0, now.getTime() - at),
          },
        });
      }
    }

    const first = raisable.sort((a, b) => a.at - b.at)[0];
    if (first) {
      first.view.askable = true;
      first.view.raising = first.raising;
    }

    return views;
  }

  async toRaise(
    userId: string,
    companionId: string,
    now = new Date(),
  ): Promise<Raisable | null> {
    const views = await this.forPrompt(userId, companionId, now);
    return views.find((view) => view.askable)?.raising ?? null;
  }

  async canRaise(
    raisable: Pick<Raisable, 'expectationId' | 'conditionId' | 'episode'>,
    tx: Tx,
    now = new Date(),
  ): Promise<boolean> {
    return this.repository.canFollowUp(raisable, tx, now);
  }

  async raised(
    raisable: Pick<Raisable, 'expectationId' | 'conditionId' | 'episode'>,
    messageId: string,
    now = new Date(),
    tx?: Tx,
  ): Promise<void> {
    await this.repository.recordFollowUp(
      raisable.expectationId,
      [{ conditionId: raisable.conditionId, episode: raisable.episode }],
      messageId,
      now,
      tx,
    );
  }

  async readNow(
    conversationId: string,
    budgetMs = REACTIVE_BUDGET_MS,
  ): Promise<'read' | 'still reading'> {
    let read: Promise<'read'>;
    try {
      read = this.drain(conversationId, 1).then(
        () => 'read' as const,
        (error: unknown) => {
          this.logger.warn(
            `Could not read ${conversationId} in time for a reply: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
          return 'read' as const;
        },
      );
    } catch (error) {
      this.logger.warn(
        `Could not start reading ${conversationId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return Promise.resolve('read');
    }

    const budget = new Promise<'still reading'>((resolve) => {
      setTimeout(() => resolve('still reading'), budgetMs).unref();
    });

    if (WAIT_ONLY_IF_OPEN && !(await this.hasOpen(conversationId))) {
      return 'still reading';
    }

    return Promise.race([read, budget]);
  }

  private async hasOpen(conversationId: string): Promise<boolean> {
    try {
      const [row] = await this.db
        .select({ n: sql<number>`count(*)::int` })
        .from(expectations)
        .innerJoin(
          conversations,
          and(
            eq(conversations.userId, expectations.userId),
            eq(conversations.companionId, expectations.companionId),
          ),
        )
        .where(
          and(
            eq(conversations.id, conversationId),

            or(eq(expectations.resolution, 'pending'), letDownHeld(new Date())),
          ),
        );

      return Number(row?.n ?? 0) > 0;
    } catch (error) {
      this.logger.warn(
        `Could not tell whether ${conversationId} has anything open: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return false;
    }
  }

  async drain(conversationId: string, limit = DRAIN_BATCH): Promise<Drained> {
    const did: Drained = {
      examined: 0,
      asked: 0,
      applied: 0,
      skipped: 0,
      stopped: null,
    };

    for (let i = 0; i < limit; i++) {
      const next = await this.nextUnread(conversationId);
      if (!next) {
        const late = await this.nextDescription(conversationId);
        if (!late) break;
        const prepared = await this.prepare(late.id, true);
        did.examined++;
        if (prepared.then !== 'advance' || prepared.asked) did.asked++;
        if (prepared.then === 'retry') {
          did.stopped = 'unavailable';
          break;
        }
        await this.finishDescription(late, prepared);
        if (prepared.then === 'apply') did.applied++;
        else did.skipped++;
        if (prepared.then === 'count') {
          did.stopped = 'unreadable';
          break;
        }
        continue;
      }

      if (next.attempts >= MOST_ATTEMPTS) {
        did.stopped = 'quarantined';
        this.logger.error(
          `Conversation ${conversationId} is stuck on the message after seq ${next.cursor ?? 0} after ${next.attempts} attempts; not reading past it.`,
        );
        break;
      }

      const prepared = await this.prepare(next.messageId);
      did.examined++;
      if (prepared.then !== 'advance' || prepared.asked) did.asked++;

      if (prepared.then === 'retry') {
        did.stopped = 'unavailable';
        break;
      }

      if (prepared.then === 'count') {
        await this.countAttempt(conversationId, next.cursor);

        this.logger.warn(
          `Conversation ${conversationId}: the message after seq ${next.cursor ?? 0} was read and nothing in it could be used (attempt ${next.attempts + 1} of ${MOST_ATTEMPTS}): ${
            prepared.outcome.read === 'unreadable'
              ? prepared.outcome.problems.join('; ')
              : prepared.outcome.read
          }`,
        );
        did.stopped = 'unreadable';
        break;
      }

      if (prepared.then === 'advance') {
        if (await this.advance(conversationId, next.cursor, prepared.seq)) {
          await this.ackDescription(this.db, next.messageId, next.revision);
        }
        did.skipped++;
        continue;
      }

      const landed = await this.applyAndAdvance(
        conversationId,
        next.cursor,
        prepared,
        next.revision,
      );
      if (!landed) {
        continue;
      }
      did.applied++;
    }

    return did;
  }

  private async applyAndAdvance(
    conversationId: string,
    expected: number | null,
    prepared: Extract<Prepared, { then: 'apply' }>,
    revision: number,
  ): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select({ cursor: conversations.expectationsReadUpToSeq })
        .from(conversations)
        .where(eq(conversations.id, conversationId))
        .for('update')
        .limit(1);

      if (!row) return false;
      if ((row.cursor ?? null) !== expected) return false;

      const applied = await this.applyIn(tx, prepared);
      await this.ackDescription(tx, prepared.messageId, revision);

      await tx
        .update(conversations)
        .set({
          expectationsReadUpToSeq: prepared.seq,
          expectationsReadAttempts: 0,
        })
        .where(eq(conversations.id, conversationId));

      const refused = applied.filter((one) => !one.result.ok);
      if (refused.length) {
        this.logger.warn(
          `Conversation ${conversationId}: ${refused
            .map(
              (one) =>
                `${one.operation} refused (${one.result.ok ? '' : one.result.why})`,
            )
            .join(', ')}`,
        );
      }
      if (prepared.problems.length) {
        this.logger.warn(
          `Conversation ${conversationId}: ${prepared.problems.join('; ')}`,
        );
      }

      return true;
    });
  }

  private async nextUnread(conversationId: string): Promise<{
    messageId: string;
    cursor: number | null;
    attempts: number;
    revision: number;
  } | null> {
    const [conversation] = await this.db
      .select({
        cursor: conversations.expectationsReadUpToSeq,
        attempts: conversations.expectationsReadAttempts,
      })
      .from(conversations)
      .where(eq(conversations.id, conversationId))
      .limit(1);

    if (!conversation) return null;

    const [message] = await this.db
      .select({ id: messages.id, revision: messages.attachmentRevision })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          gt(messages.seq, conversation.cursor ?? 0),
        ),
      )
      .orderBy(asc(messages.seq))
      .limit(1);

    if (!message) return null;

    return {
      messageId: message.id,
      cursor: conversation.cursor ?? null,
      attempts: conversation.attempts,
      revision: message.revision,
    };
  }

  private async advance(
    conversationId: string,
    expected: number | null,
    seq: number,
  ): Promise<boolean> {
    const changed = await this.db
      .update(conversations)
      .set({
        expectationsReadUpToSeq: sql`greatest(coalesce(${conversations.expectationsReadUpToSeq}, 0), ${seq})`,
        expectationsReadAttempts: 0,
      })
      .where(
        and(
          eq(conversations.id, conversationId),
          expected === null
            ? isNull(conversations.expectationsReadUpToSeq)
            : eq(conversations.expectationsReadUpToSeq, expected),
        ),
      )
      .returning({ id: conversations.id });
    return changed.length > 0;
  }

  private async countAttempt(
    conversationId: string,
    expected: number | null,
  ): Promise<void> {
    await this.db
      .update(conversations)
      .set({
        expectationsReadAttempts: sql`${conversations.expectationsReadAttempts} + 1`,
      })
      .where(
        and(
          eq(conversations.id, conversationId),
          expected === null
            ? isNull(conversations.expectationsReadUpToSeq)
            : eq(conversations.expectationsReadUpToSeq, expected),
        ),
      );
  }

  async pending(limit = PENDING_BATCH): Promise<string[]> {
    const rows = await this.db
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        sql`exists (
          select 1 from ${messages}
          where ${messages.conversationId} = ${conversations.id}
            and (${messages.seq} > coalesce(${conversations.expectationsReadUpToSeq}, 0)
              or (${messages.attachmentRevision} > ${messages.expectationsAttachmentRevision}
                  and ${messages.expectationsAttachmentAttempts} < ${MOST_ATTEMPTS}))
        )`,
      )
      .orderBy(asc(conversations.updatedAt))
      .limit(limit);

    return rows.map((row) => row.id);
  }

  async sweepDue(
    now = new Date(),
    budget: { rows?: number; ms?: number } = {},
  ): Promise<Swept> {
    const mostRows = budget.rows ?? DUE_ROWS_PER_TICK;
    const until = Date.now() + (budget.ms ?? DUE_MS_PER_TICK);
    const swept: Swept = { examined: 0, closed: 0, settled: 0, deferred: 0 };

    const seen = new Set<string>();

    const waking = new Map<string, Promise<Date | null>>();
    const wakesAt = (userId: string, companionId: string) => {
      const key = `${userId}:${companionId}`;
      const known = waking.get(key);
      if (known) return known;

      const asked = this.schedule!.wakesAt(userId, companionId, now);
      waking.set(key, asked);
      return asked;
    };

    while (swept.examined < mostRows && Date.now() < until) {
      const page = await this.repository.due(now, DUE_PAGE);
      const fresh = page.filter((id) => !seen.has(id));
      if (!fresh.length) break;

      for (const expectationId of fresh) {
        if (swept.examined >= mostRows || Date.now() >= until) break;
        seen.add(expectationId);
        swept.examined++;

        try {
          const evaluation = await this.repository.evaluate(
            expectationId,
            now,
            {
              assess: true,

              wakesAt: this.schedule ? wakesAt : undefined,
            },
          );
          if (!evaluation.ok) {
            if (evaluation.why !== 'not_found') {
              this.logger.warn(
                `Expectation ${expectationId} could not be evaluated: ${evaluation.why}`,
              );
            }
            continue;
          }

          swept.closed += evaluation.reconciled.record.filter(
            (event) => event.kind === 'window_closed',
          ).length;
          if (evaluation.reconciled.resolution !== 'pending') swept.settled++;
        } catch (error) {
          swept.deferred++;
          this.logger.error(
            `Expectation ${expectationId} threw while being evaluated; put down for an hour: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
          try {
            await this.repository.defer(expectationId, now);
          } catch (also) {
            this.logger.error(
              `And it could not be put down: ${
                also instanceof Error ? also.message : String(also)
              }`,
            );
          }
        }
      }
    }

    return swept;
  }

  private async openFor(
    userId: string,
    companionId: string,

    now = new Date(),
  ): Promise<(Candidate & { action: string; summary: string })[]> {
    const read = (resolved: boolean) =>
      this.db
        .select({
          id: expectations.id,
          version: expectations.version,
          terms: expectations.terms,
          basis: expectations.basis,
          responsibleActor: expectations.responsibleActor,
          resolution: expectations.resolution,
        })
        .from(expectations)
        .where(
          and(
            eq(expectations.userId, userId),
            eq(expectations.companionId, companionId),
            resolved
              ? or(
                  and(ne(expectations.resolution, 'pending'), letDownHeld(now)),
                  and(
                    inArray(expectations.resolution, [
                      'missed',
                      'partly_fulfilled',
                      'fulfilled',
                    ]),

                    gte(
                      expectations.updatedAt,
                      new Date(now.getTime() - CORRECTION_KEEPS_MS),
                    ),
                  ),
                )
              : eq(expectations.resolution, 'pending'),
          ),
        )
        .orderBy(desc(expectations.updatedAt))
        .limit(MOST_CANDIDATES);

    const [pending, resolved] = await Promise.all([read(false), read(true)]);
    const rows = [...pending, ...resolved];
    const standing = await this.standingOf(rows.map((row) => row.id));

    return rows.map((row) => ({
      id: row.id,
      version: row.version,
      responsibleActor: row.responsibleActor,
      correctionsOnly: row.resolution !== 'pending',
      action: row.terms?.action ?? 'something',
      summary:
        row.basis === 'committed'
          ? 'Agreed to.'
          : 'Asked for; not yet agreed to.',
      conditions: (row.terms?.conditions ?? []).map((condition) => ({
        id: condition.id,
        what: condition.what,

        kind: condition.kind,

        evidence: condition.evidence,
        state: standing.get(row.id)?.get(condition.id) ?? 'unknown',
      })),
    }));
  }

  private async standingOf(
    expectationIds: string[],
  ): Promise<Map<string, Map<string, 'met' | 'failed'>>> {
    const standing = new Map<string, Map<string, 'met' | 'failed'>>();
    if (!expectationIds.length) return standing;

    const rows = await this.db
      .select({
        expectationId: expectationEvents.expectationId,
        kind: expectationEvents.kind,
        payload: expectationEvents.payload,
        dedupeKey: expectationEvents.dedupeKey,
        seq: expectationEvents.seq,
      })
      .from(expectationEvents)
      .where(inArray(expectationEvents.expectationId, expectationIds))
      .orderBy(asc(expectationEvents.seq));

    const byExpectation = new Map<string, EventRow[]>();
    for (const row of rows) {
      const kept = byExpectation.get(row.expectationId) ?? [];
      kept.push(row as EventRow);
      byExpectation.set(row.expectationId, kept);
    }

    for (const [expectationId, history] of byExpectation) {
      const { observed } = foldEvents(history);
      const where = new Map<string, 'met' | 'failed'>();
      for (const conditionId of observed.met) where.set(conditionId, 'met');
      for (const conditionId of observed.failed) {
        where.set(conditionId, 'failed');
      }
      standing.set(expectationId, where);
    }

    return standing;
  }

  private async zonesFor(
    userId: string,
    companionId: string,
    at: Date = new Date(),
  ): Promise<{ user: string; companion: string }> {
    const [person] = await this.db
      .select({ timezone: users.timezone })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    const [profile] = await this.db
      .select({ timezone: scheduleProfiles.timezone })
      .from(scheduleProfiles)
      .where(
        and(
          eq(scheduleProfiles.userId, userId),
          eq(scheduleProfiles.companionId, companionId),
        ),
      )
      .limit(1);
    const hers = profile
      ? ((await this.schedule
          ?.timezoneOf(userId, companionId, at)
          .catch(() => null)) ?? profile.timezone)
      : null;

    return {
      user: person?.timezone ?? 'UTC',
      companion: hers ?? person?.timezone ?? 'UTC',
    };
  }

  private async nameOf(companionId: string): Promise<string> {
    const [row] = await this.db
      .select({ name: companions.name })
      .from(companions)
      .where(eq(companions.id, companionId))
      .limit(1);

    return row?.name ?? 'your friend';
  }

  private async contextFor(
    conversationId: string,
    beforeSeq: number,
    companionName: string,
  ): Promise<string[]> {
    const rows = await this.db
      .select({
        role: messages.role,
        content: messages.content,
        attachments: messages.attachments,
        seq: messages.seq,
      })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          isNotNull(messages.seq),

          lt(messages.seq, beforeSeq),
        ),
      )
      .orderBy(desc(messages.seq))
      .limit(CONTEXT_TURNS);

    let spent = 0;
    const turns: string[] = [];

    for (const row of rows) {
      const who = row.role === 'user' ? 'them' : companionName;
      const line = `${who}: ${row.content} ${attachmentSummary(row.attachments ?? [])}`;

      if (spent + line.length > CONTEXT_CHARS) break;
      spent += line.length;
      turns.unshift(line);
    }

    return turns;
  }
}

const MOST_CANDIDATES = 12;

const CORRECTION_KEEPS_MS = 3 * 24 * 60 * 60 * 1000;

function letDownHeld(now: Date) {
  const since = new Date(
    now.getTime() - MOST_GRUDGE_DAYS * 24 * 60 * 60 * 1000,
  );
  return sql<boolean>`exists (
    select 1 from "companion_grudges" as held
    where held."expectation_id" = "expectations"."id"
      and held."kind" = 'let_down'
      and held."settled_at" is null
      and held."opened_at" > ${since}
  )`;
}

function localTime(at: Date, zone: string): string {
  try {
    return at.toLocaleString('en-GB', {
      timeZone: zone,
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  } catch {
    return at.toISOString();
  }
}

function stateOf(
  timing: string | undefined,
  outcome: string | undefined,
): ConditionState {
  if (outcome === 'met') return 'done';
  if (outcome === 'failed') return 'failed';

  switch (timing) {
    case 'elapsed':
      return 'elapsed';
    case 'untimed':
      return 'untimed';
    case 'unresolved':
      return 'unclear';
    default:
      return 'waiting';
  }
}
