import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gte, isNull, lte, or, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import { companionProjects, makingSessions } from '../../db/schema';
import { DB_TOKEN } from '../database/database.tokens';
import { MessageTx } from '../database/message.repository';
import { FINISHED_DAYS, MakingView, REST_DAYS } from './making';
import { LastDraft, Pride, PRIDES, SessionResult } from './session';

type Pair = { userId: string; companionId: string };

const DAY_MS = 24 * 60 * 60 * 1000;

export type ProjectRow = typeof companionProjects.$inferSelect;
export type SessionRow = typeof makingSessions.$inferSelect;

const prideOf = (value: string | null): Pride =>
  PRIDES.find((p) => p === value) ?? 'unsure';

@Injectable()
export class MakingRepository {
  constructor(@Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>) {}

  async current(pair: Pair, now: Date): Promise<ProjectRow | null> {
    const [row] = await this.db
      .select()
      .from(companionProjects)
      .where(
        and(
          eq(companionProjects.userId, pair.userId),
          eq(companionProjects.companionId, pair.companionId),
          or(
            eq(companionProjects.status, 'active'),
            gte(
              companionProjects.finishedAt,
              new Date(now.getTime() - FINISHED_DAYS * DAY_MS),
            ),
          ),
        ),
      )
      .orderBy(desc(companionProjects.startedAt))
      .limit(1);
    return row ?? null;
  }

  async resting(pair: Pair, now: Date): Promise<boolean> {
    const [row] = await this.db
      .select({ id: companionProjects.id })
      .from(companionProjects)
      .where(
        and(
          eq(companionProjects.userId, pair.userId),
          eq(companionProjects.companionId, pair.companionId),
          gte(
            companionProjects.finishedAt,
            new Date(now.getTime() - REST_DAYS * DAY_MS),
          ),
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  private async written(projectId: string): Promise<SessionRow[]> {
    return this.db
      .select()
      .from(makingSessions)
      .where(
        and(
          eq(makingSessions.projectId, projectId),
          eq(makingSessions.status, 'written'),
        ),
      )
      .orderBy(desc(makingSessions.version));
  }

  async lastDraft(
    pair: Pair,
  ): Promise<
    { project: ProjectRow; last: LastDraft } | { project: null; last: null }
  > {
    const [project] = await this.db
      .select()
      .from(companionProjects)
      .where(
        and(
          eq(companionProjects.userId, pair.userId),
          eq(companionProjects.companionId, pair.companionId),
          eq(companionProjects.status, 'active'),
        ),
      )
      .limit(1);
    if (!project) return { project: null, last: null };
    const rows = await this.written(project.id);
    const [newest] = rows;
    if (!newest?.body) return { project: null, last: null };
    return {
      project,
      last: {
        title: project.title,
        premise: project.premise,
        body: newest.body,
        take: newest.take,
        sessions: rows.length,
      },
    };
  }

  async view(
    pair: Pair,
    now: Date,
  ): Promise<
    (MakingView & { projectId: string; sessionId: string | null }) | null
  > {
    const project = await this.current(pair, now);
    if (!project) return null;
    const rows = await this.written(project.id);
    const over = rows.filter((r) => r.endsAt.getTime() <= now.getTime());
    const [visible] = over;

    if (!visible) return null;
    const finished =
      project.finishedAt && project.finishedAt.getTime() <= now.getTime()
        ? project.finishedAt
        : null;
    return {
      projectId: project.id,
      sessionId: visible.id,
      title: project.title,
      premise: project.premise,
      finishedAt: finished,
      sessions: over.length,
      lastWorkedAt: visible?.endsAt ?? null,
      visible: visible
        ? {
            pride: prideOf(visible.pride),
            take: visible.take,
            shownAt: visible.shownAt,
            offeredAt: visible.offeredAt,
          }
        : null,
    };
  }

  async claim(
    pair: Pair,
    date: string,
    eventId: string | null,
    fromAt: Date,
    endsAt: Date,
  ): Promise<SessionRow | null> {
    const [row] = await this.db
      .insert(makingSessions)
      .values({ ...pair, date, eventId, fromAt, endsAt })
      .onConflictDoNothing()
      .returning();
    return row ?? null;
  }

  async session(id: string): Promise<SessionRow | null> {
    const [row] = await this.db
      .select()
      .from(makingSessions)
      .where(eq(makingSessions.id, id))
      .limit(1);
    return row ?? null;
  }

  async write(
    claimed: SessionRow,
    craftId: string,
    projectId: string | null,
    result: SessionResult,
  ): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      let id = projectId;
      if (!id) {
        const [begun] = await tx
          .insert(companionProjects)
          .values({
            userId: claimed.userId,
            companionId: claimed.companionId,
            craftId,
            title: result.title,
            premise: result.premise,
            startedAt: claimed.fromAt,
          })
          .onConflictDoNothing()
          .returning({ id: companionProjects.id });
        if (!begun) return false;
        id = begun.id;
      } else {
        const [still] = await tx
          .select({ id: companionProjects.id })
          .from(companionProjects)
          .where(
            and(
              eq(companionProjects.id, id),
              eq(companionProjects.status, 'active'),
            ),
          )
          .for('update');
        if (!still) return false;
      }
      const [{ n }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(makingSessions)
        .where(
          and(
            eq(makingSessions.projectId, id),
            eq(makingSessions.status, 'written'),
          ),
        );
      const updated = await tx
        .update(makingSessions)
        .set({
          projectId: id,
          status: 'written',
          version: n + 1,
          body: result.body,
          take: result.take,
          pride: result.pride,
        })
        .where(
          and(
            eq(makingSessions.id, claimed.id),
            eq(makingSessions.status, 'claimed'),
          ),
        )
        .returning({ id: makingSessions.id });
      if (!updated.length) return false;
      if (result.done)
        await tx
          .update(companionProjects)
          .set({ status: 'finished', finishedAt: claimed.endsAt })
          .where(eq(companionProjects.id, id));
      return true;
    });
  }

  async fail(id: string): Promise<void> {
    await this.db
      .update(makingSessions)
      .set({ status: 'failed' })
      .where(
        and(eq(makingSessions.id, id), eq(makingSessions.status, 'claimed')),
      );
  }

  async markOffered(id: string, at: Date): Promise<void> {
    await this.db
      .update(makingSessions)
      .set({ offeredAt: at })
      .where(and(eq(makingSessions.id, id), isNull(makingSessions.offeredAt)));
  }

  async markShown(tx: MessageTx, id: string, at: Date): Promise<void> {
    await tx
      .update(makingSessions)
      .set({ shownAt: at })
      .where(and(eq(makingSessions.id, id), isNull(makingSessions.shownAt)));
  }

  async showable(
    pair: Pair,
    id: string,
    now: Date,
  ): Promise<{ id: string; body: string } | null> {
    const [row] = await this.db
      .select({ id: makingSessions.id, body: makingSessions.body })
      .from(makingSessions)
      .where(
        and(
          eq(makingSessions.id, id),
          eq(makingSessions.userId, pair.userId),
          eq(makingSessions.companionId, pair.companionId),
          eq(makingSessions.status, 'written'),
          lte(makingSessions.endsAt, now),
          isNull(makingSessions.shownAt),
        ),
      )
      .limit(1);
    return row?.body ? { id: row.id, body: row.body } : null;
  }
}
