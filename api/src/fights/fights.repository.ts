import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  sql,
} from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import {
  companionGrudges,
  companionHurts,
  pairArguments,
  pairFights,
} from '../../db/schema';
import { DB_TOKEN } from '../database/database.tokens';
import { HURT_RETENTION_MS } from '../emotion/remorse';
import { MOST_GRUDGE_DAYS } from '../grudges/grudges';
import { GrudgeTx } from '../grudges/grudges.repository';
import {
  ARGUMENT_JOINS_MS,
  ARGUMENT_OPEN_MS,
  ArgumentChange,
  ArgumentRow,
  FightView,
  fromArgument,
  fromGrudge,
  fromHurt,
  Hurt,
  HurtChange,
  joinableFor,
  madeUpBy,
} from './fights';

type Pair = { userId: string; companionId: string };
type On = GrudgeTx | NodePgDatabase<typeof schema>;

const MOST_READ = 20;

const MOST_FIGHTS = 5;
const DAY_MS = 24 * 60 * 60 * 1000;
const FIGHTS_READ_MS = MOST_GRUDGE_DAYS * DAY_MS;

@Injectable()
export class FightsRepository {
  constructor(@Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>) {}

  async openHurt(
    pair: Pair,
    now: Date,
    on: On = this.db,
  ): Promise<Hurt | null> {
    const rows = await on
      .select()
      .from(companionHurts)
      .where(
        and(
          eq(companionHurts.userId, pair.userId),
          eq(companionHurts.companionId, pair.companionId),
          isNull(companionHurts.closedAt),
        ),
      )
      .orderBy(desc(companionHurts.openedAt))
      .limit(MOST_READ);
    const open = rows
      .map(toHurt)
      .find(
        (h) => now.getTime() - h.lastReproachedAt.getTime() < HURT_RETENTION_MS,
      );
    return open ?? null;
  }

  async recordHurt(
    tx: GrudgeTx,
    pair: Pair,
    change: HurtChange,
    now: Date,
  ): Promise<{
    opened: string | null;
    closed: string | null;

    unplaced?: string | null;
  }> {
    const nothing = { opened: null, closed: null };
    const open = await this.openHurt(pair, now, tx);

    if (change.close) {
      if (!open) return nothing;
      await tx
        .update(companionHurts)
        .set({ closedAt: now, closedBy: 'accepted' })
        .where(
          and(eq(companionHurts.id, open.id), isNull(companionHurts.closedAt)),
        );
      return { opened: null, closed: open.id };
    }

    const again = change.refresh;
    if (again && open) {
      await tx
        .update(companionHurts)
        .set({
          lastReproachedAt: now,
          ...(open.cause === null && again.cause ? { cause: again.cause } : {}),
        })
        .where(eq(companionHurts.id, open.id));

      return { ...nothing, unplaced: open.fightId === null ? open.id : null };
    }

    const opening = change.open ?? again;
    if (!opening) return nothing;
    const [row] = await tx
      .insert(companionHurts)
      .values({
        userId: pair.userId,
        companionId: pair.companionId,
        cause: opening.cause,
        sourceKey: opening.sourceKey,
        openedAt: now,
        lastReproachedAt: now,
      })
      .onConflictDoNothing()
      .returning({ id: companionHurts.id });
    return { opened: row?.id ?? null, closed: null };
  }

  async recent(
    pair: Pair,
    now: Date,
    grudgeDays: number,
    on: On = this.db,
    options: { unresolved?: boolean } = {},
  ): Promise<FightView[]> {
    const live = await this.liveFightIds(pair, now, grudgeDays, on);
    const columns = {
      id: pairFights.id,
      openedAt: pairFights.openedAt,
      madeUpAt: pairFights.madeUpAt,
      shownAt: pairFights.shownAt,
      parts: pairFights.parts,
    };
    const unresolved = options.unresolved ? [isNull(pairFights.madeUpAt)] : [];
    const [latest, held] = await Promise.all([
      on
        .select(columns)
        .from(pairFights)
        .where(
          and(
            eq(pairFights.userId, pair.userId),
            eq(pairFights.companionId, pair.companionId),
            gt(pairFights.openedAt, new Date(now.getTime() - FIGHTS_READ_MS)),
            ...unresolved,
          ),
        )
        .orderBy(desc(pairFights.openedAt))
        .limit(MOST_FIGHTS),
      live.length
        ? on
            .select(columns)
            .from(pairFights)
            .where(
              and(
                eq(pairFights.userId, pair.userId),
                eq(pairFights.companionId, pair.companionId),
                inArray(pairFights.id, live),
                ...unresolved,
              ),
            )
        : Promise.resolve([]),
    ]);
    const fights = [
      ...new Map([...latest, ...held].map((f) => [f.id, f])).values(),
    ].sort((a, b) => b.openedAt.getTime() - a.openedAt.getTime());
    if (!fights.length) return [];
    const ids = fights.map((f) => f.id);
    const [grudges, hurts, argued] = await Promise.all([
      on
        .select({
          id: companionGrudges.id,
          fightId: companionGrudges.fightId,
          cause: companionGrudges.cause,
          openedAt: companionGrudges.openedAt,
          settledAt: companionGrudges.settledAt,
          settledBy: companionGrudges.settledBy,
        })
        .from(companionGrudges)
        .where(inArray(companionGrudges.fightId, ids)),
      on
        .select()
        .from(companionHurts)
        .where(inArray(companionHurts.fightId, ids)),
      on
        .select()
        .from(pairArguments)
        .where(inArray(pairArguments.fightId, ids)),
    ]);
    return fights.map((fight) => ({
      fight,
      members: [
        ...grudges
          .filter((g) => g.fightId === fight.id)
          .map((g) => fromGrudge(g, now, grudgeDays)),
        ...hurts
          .filter((h) => h.fightId === fight.id)
          .map((h) => fromHurt(toHurt(h), now)),
        ...argued
          .filter((a) => a.fightId === fight.id)
          .map((a) => fromArgument(a, now)),
      ],
    }));
  }

  private async liveFightIds(
    pair: Pair,
    now: Date,
    grudgeDays: number,
    on: On,
  ): Promise<string[]> {
    const [grudges, hurts] = await Promise.all([
      on
        .selectDistinct({ fightId: companionGrudges.fightId })
        .from(companionGrudges)
        .where(
          and(
            eq(companionGrudges.userId, pair.userId),
            eq(companionGrudges.companionId, pair.companionId),
            isNull(companionGrudges.settledAt),
            isNotNull(companionGrudges.fightId),
            gt(
              companionGrudges.openedAt,
              new Date(now.getTime() - Math.max(1, grudgeDays) * DAY_MS),
            ),
          ),
        ),
      on
        .selectDistinct({ fightId: companionHurts.fightId })
        .from(companionHurts)
        .where(
          and(
            eq(companionHurts.userId, pair.userId),
            eq(companionHurts.companionId, pair.companionId),
            isNull(companionHurts.closedAt),
            isNotNull(companionHurts.fightId),
            gt(
              companionHurts.lastReproachedAt,
              new Date(now.getTime() - HURT_RETENTION_MS),
            ),
          ),
        ),
    ]);
    const argued = await on
      .selectDistinct({ fightId: pairArguments.fightId })
      .from(pairArguments)
      .where(
        and(
          eq(pairArguments.userId, pair.userId),
          eq(pairArguments.companionId, pair.companionId),
          isNull(pairArguments.settledAt),
          isNotNull(pairArguments.fightId),
          gt(pairArguments.lastAt, new Date(now.getTime() - ARGUMENT_OPEN_MS)),
        ),
      );
    return [
      ...new Set(
        [...grudges, ...hurts, ...argued]
          .map((r) => r.fightId)
          .filter((id): id is string => id !== null),
      ),
    ];
  }

  async activeArgument(
    pair: Pair,
    now: Date,
    on: On = this.db,
  ): Promise<ArgumentRow | null> {
    const rows = await on
      .select()
      .from(pairArguments)
      .where(
        and(
          eq(pairArguments.userId, pair.userId),
          eq(pairArguments.companionId, pair.companionId),
          isNull(pairArguments.settledAt),
          gt(pairArguments.lastAt, new Date(now.getTime() - ARGUMENT_OPEN_MS)),
        ),
      )
      .orderBy(desc(pairArguments.lastAt))
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    const pending = row.pushes < 2;
    if (pending && now.getTime() - row.lastAt.getTime() >= ARGUMENT_JOINS_MS)
      return null;
    return row;
  }

  async argumentSeen(
    pair: Pair,
    key: string,
    on: On = this.db,
  ): Promise<boolean> {
    const [row] = await on
      .select({ id: pairArguments.id })
      .from(pairArguments)
      .where(
        and(
          eq(pairArguments.userId, pair.userId),
          eq(pairArguments.companionId, pair.companionId),
          sql`${key} = any(${pairArguments.sources})`,
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  async recordArgument(
    tx: GrudgeTx,
    pair: Pair,
    change: ArgumentChange,
    now: Date,
  ): Promise<{ promoted: string | null; settled: string | null }> {
    const nothing = { promoted: null, settled: null };
    const key = change.peace?.sourceKey ?? change.push?.sourceKey;

    if (!key || (await this.argumentSeen(pair, key, tx))) return nothing;
    const active = await this.activeArgument(pair, now, tx);
    if (change.peace) {
      if (!active) return nothing;
      await tx
        .update(pairArguments)
        .set({
          settledAt: now,
          settledBy: 'peace',
          settledSource: change.peace.sourceKey,
          sources: sql`array_append(${pairArguments.sources}, ${key})`,
        })
        .where(
          and(eq(pairArguments.id, active.id), isNull(pairArguments.settledAt)),
        );
      return { promoted: null, settled: active.pushes >= 2 ? active.id : null };
    }
    const push = change.push;
    if (!push) return nothing;
    if (!active) {
      await tx
        .insert(pairArguments)
        .values({
          userId: pair.userId,
          companionId: pair.companionId,
          about: push.about,
          quote: push.quote,
          firstSource: push.sourceKey,
          lastSource: push.sourceKey,
          sources: [push.sourceKey],
          openedAt: now,
          lastAt: now,
        })
        .onConflictDoNothing();
      return nothing;
    }
    const promotes = active.pushes === 1;
    await tx
      .update(pairArguments)
      .set({
        pushes: sql`${pairArguments.pushes} + 1`,
        lastAt: now,
        lastSource: push.sourceKey,
        sources: sql`array_append(${pairArguments.sources}, ${key})`,
        about: active.about ?? push.about,
        quote: active.quote ?? push.quote,
        ...(promotes ? { secondSource: push.sourceKey } : {}),
      })
      .where(
        and(
          eq(pairArguments.id, active.id),
          eq(pairArguments.lastSource, active.lastSource),
        ),
      );
    return { promoted: promotes ? active.id : null, settled: null };
  }

  async place(
    tx: GrudgeTx,
    pair: Pair,
    incidents: {
      grudgeSource?: string | null;
      hurtId?: string | null;
      argumentId?: string | null;
    },
    now: Date,
    grudgeDays: number,
  ): Promise<string | null> {
    const [grudge] = incidents.grudgeSource
      ? await tx
          .select({ id: companionGrudges.id })
          .from(companionGrudges)
          .where(
            and(
              eq(companionGrudges.userId, pair.userId),
              eq(companionGrudges.companionId, pair.companionId),
              eq(companionGrudges.sourceKey, incidents.grudgeSource),
              eq(companionGrudges.kind, 'cruel'),
              isNull(companionGrudges.fightId),
            ),
          )
          .limit(1)
      : [];
    const [hurt] = incidents.hurtId
      ? await tx
          .select({ id: companionHurts.id })
          .from(companionHurts)
          .where(
            and(
              eq(companionHurts.id, incidents.hurtId),
              isNull(companionHurts.fightId),
            ),
          )
          .limit(1)
      : [];
    const [argued] = incidents.argumentId
      ? await tx
          .select({ id: pairArguments.id, openedAt: pairArguments.openedAt })
          .from(pairArguments)
          .where(
            and(
              eq(pairArguments.id, incidents.argumentId),
              isNull(pairArguments.fightId),
            ),
          )
          .limit(1)
      : [];
    if (!grudge && !hurt && !argued) return null;

    let fightId = joinableFor(
      await this.recent(pair, now, grudgeDays, tx),
      now,
      argued && !grudge && !hurt ? argued.openedAt : null,
    )?.fight.id;
    if (!fightId) {
      const [made] = await tx
        .insert(pairFights)
        .values({ ...pair, openedAt: now })
        .returning({ id: pairFights.id });
      fightId = made.id;
    }

    let placed = 0;
    if (grudge)
      placed += (
        await tx
          .update(companionGrudges)
          .set({ fightId })
          .where(
            and(
              eq(companionGrudges.id, grudge.id),
              isNull(companionGrudges.fightId),
            ),
          )
          .returning({ id: companionGrudges.id })
      ).length;
    if (hurt)
      placed += (
        await tx
          .update(companionHurts)
          .set({ fightId })
          .where(
            and(eq(companionHurts.id, hurt.id), isNull(companionHurts.fightId)),
          )
          .returning({ id: companionHurts.id })
      ).length;
    if (argued)
      placed += (
        await tx
          .update(pairArguments)
          .set({ fightId })
          .where(
            and(eq(pairArguments.id, argued.id), isNull(pairArguments.fightId)),
          )
          .returning({ id: pairArguments.id })
      ).length;
    await tx
      .update(pairFights)
      .set({ parts: sql`${pairFights.parts} + ${placed}` })
      .where(eq(pairFights.id, fightId));
    return fightId;
  }

  async reconcile(
    tx: GrudgeTx,
    pair: Pair,
    now: Date,
    grudgeDays: number,
    estranged: number,
    source: string,
  ): Promise<string[]> {
    const made: string[] = [];
    for (const view of await this.recent(pair, now, grudgeDays, tx, {
      unresolved: true,
    })) {
      if (!madeUpBy(view, estranged)) continue;
      await tx
        .update(pairFights)
        .set({ madeUpAt: now, madeUpSource: source })
        .where(
          and(eq(pairFights.id, view.fight.id), isNull(pairFights.madeUpAt)),
        );
      made.push(view.fight.id);
    }
    return made;
  }

  async markShown(pair: Pair, fightId: string, at: Date): Promise<void> {
    let id: string | null = fightId;
    if (fightId.startsWith('draft:')) {
      const key = fightId.slice('draft:'.length);
      const [g] = await this.db
        .select({ fightId: companionGrudges.fightId })
        .from(companionGrudges)
        .where(
          and(
            eq(companionGrudges.userId, pair.userId),
            eq(companionGrudges.companionId, pair.companionId),
            eq(companionGrudges.sourceKey, key),
          ),
        )
        .limit(1);
      const [h] = g?.fightId
        ? []
        : await this.db
            .select({ fightId: companionHurts.fightId })
            .from(companionHurts)
            .where(
              and(
                eq(companionHurts.userId, pair.userId),
                eq(companionHurts.companionId, pair.companionId),
                eq(companionHurts.sourceKey, key),
              ),
            )
            .limit(1);
      const [a] =
        g?.fightId || h?.fightId
          ? []
          : await this.db
              .select({ fightId: pairArguments.fightId })
              .from(pairArguments)
              .where(
                and(
                  eq(pairArguments.userId, pair.userId),
                  eq(pairArguments.companionId, pair.companionId),
                  eq(pairArguments.firstSource, key),
                ),
              )
              .limit(1);
      id = g?.fightId ?? h?.fightId ?? a?.fightId ?? null;
    }
    if (!id) return;
    await this.db
      .update(pairFights)
      .set({ shownAt: at })
      .where(
        and(
          eq(pairFights.id, id),
          eq(pairFights.userId, pair.userId),
          eq(pairFights.companionId, pair.companionId),
        ),
      );
  }
}

function toHurt(row: typeof companionHurts.$inferSelect): Hurt {
  return {
    id: row.id,
    cause: row.cause,
    sourceKey: row.sourceKey,
    openedAt: row.openedAt,
    lastReproachedAt: row.lastReproachedAt,
    closedAt: row.closedAt,
    closedBy: row.closedBy === 'accepted' ? 'accepted' : null,
    fightId: row.fightId,
  };
}
