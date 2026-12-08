import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, asc, eq, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import { companionLife, companionLifeChanges } from '../../db/schema';
import { DB_TOKEN } from '../database/database.tokens';
import { randomUUID } from 'crypto';

import { commit, CommitResult, Life, LifeChange, Pacing } from './life';
import { lifeFromPersona } from './life.propose';

type FactRow = typeof companionLife.$inferSelect;
type ChangeRow = typeof companionLifeChanges.$inferSelect;

const SEED_KEY = 'persona-seed:v1';

export const DEFAULT_PACING: Pacing = {
  most: 3,
  windowMs: 30 * 24 * 60 * 60 * 1000,
};

function byWhenItStarted(a: FactRow, b: FactRow): number {
  if (a.startedAt === null && b.startedAt !== null) return -1;
  if (a.startedAt !== null && b.startedAt === null) return 1;

  if (a.startedAt && b.startedAt) {
    const diff = a.startedAt.getTime() - b.startedAt.getTime();
    if (diff !== 0) return diff;
  }

  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function rowsToLife(facts: FactRow[], changes: ChangeRow[]): Life {
  return {
    version: changes.length,
    facts: [...facts].sort(byWhenItStarted).map((row) => ({
      id: row.id,
      kind: row.kind,
      subject: row.subject,
      detail: row.detail,
      startedAt: row.startedAt,
      endedAt: row.endedAt,
      endReason: row.endReason,
      startedBy: row.startedBy,
      endedBy: row.endedBy,
    })),
    applied: changes.map((row) => ({
      id: row.id,
      key: row.dedupeKey,
      at: row.at,
      source: row.source,
    })),
  };
}

@Injectable()
export class LifeRepository {
  private readonly logger = new Logger(LifeRepository.name);

  constructor(@Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>) {}

  async load(userId: string, companionId: string): Promise<Life> {
    const [facts, changes] = await Promise.all([
      this.db
        .select()
        .from(companionLife)
        .where(
          and(
            eq(companionLife.userId, userId),
            eq(companionLife.companionId, companionId),
          ),
        )
        .orderBy(asc(companionLife.id)),
      this.db
        .select()
        .from(companionLifeChanges)
        .where(
          and(
            eq(companionLifeChanges.userId, userId),
            eq(companionLifeChanges.companionId, companionId),
          ),
        )
        .orderBy(asc(companionLifeChanges.at)),
    ]);

    return rowsToLife(facts, changes);
  }

  async ensureSeeded(
    userId: string,
    companionId: string,
    authored: readonly string[],
  ): Promise<Life> {
    const life = await this.load(userId, companionId);
    if (life.applied.length > 0 || authored.length === 0) return life;

    const facts = lifeFromPersona(authored);
    if (facts.length === 0) return life;

    const result = await this.apply(
      userId,
      companionId,
      {
        id: `life_${randomUUID()}`,
        at: new Date(),
        reason: 'The life this companion was written with.',
        source: 'seed',
        sourceId: null,
        dedupeKey: SEED_KEY,
        basedOnVersion: life.version,
        starts: facts,
        ends: [],
      },

      { most: Number.MAX_SAFE_INTEGER, windowMs: 1 },
    );

    return result.ok ? result.life : this.load(userId, companionId);
  }

  async apply(
    userId: string,
    companionId: string,
    change: LifeChange,
    pacing: Pacing = DEFAULT_PACING,
  ): Promise<CommitResult> {
    try {
      return await this.db.transaction(async (tx) => {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${`life:${userId}:${companionId}`}, 0))`,
        );

        const [facts, changes] = await Promise.all([
          tx
            .select()
            .from(companionLife)
            .where(
              and(
                eq(companionLife.userId, userId),
                eq(companionLife.companionId, companionId),
              ),
            )
            .orderBy(asc(companionLife.id)),
          tx
            .select()
            .from(companionLifeChanges)
            .where(
              and(
                eq(companionLifeChanges.userId, userId),
                eq(companionLifeChanges.companionId, companionId),
              ),
            )
            .orderBy(asc(companionLifeChanges.at)),
        ]);

        const result = commit(rowsToLife(facts, changes), change, pacing);
        if (!result.ok) return result;

        await tx.insert(companionLifeChanges).values({
          id: change.id,
          userId,
          companionId,
          at: change.at,
          reason: change.reason,
          source: change.source,
          sourceId: change.sourceId,
          dedupeKey: change.dedupeKey,
          basedOnVersion: change.basedOnVersion,
        });

        for (const end of change.ends) {
          await tx
            .update(companionLife)
            .set({
              endedAt: change.at,
              endReason: end.reason,
              endedBy: change.id,
            })
            .where(
              and(
                eq(companionLife.id, end.factId),

                eq(companionLife.userId, userId),
                eq(companionLife.companionId, companionId),
              ),
            );
        }

        const started = result.life.facts.filter(
          (f) => f.startedBy === change.id,
        );

        if (started.length) {
          await tx.insert(companionLife).values(
            started.map((f) => ({
              id: f.id,
              userId,
              companionId,
              kind: f.kind,
              subject: f.subject,
              detail: f.detail,
              startedAt: f.startedAt,
              endedAt: null,
              endReason: null,
              startedBy: change.id,
              endedBy: null,
            })),
          );
        }

        return result;
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes('companion_life_changes_dedupe')) {
        this.logger.debug(
          `Life change ${change.dedupeKey} was already committed by another worker`,
        );
        return { ok: false, reason: 'duplicate' };
      }
      throw err;
    }
  }
}
