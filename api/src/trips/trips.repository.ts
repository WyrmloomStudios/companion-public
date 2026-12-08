import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gt, lt, lte, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import { companionTrips, users } from '../../db/schema';
import { DB_TOKEN } from '../database/database.tokens';
import { overlaps, Proposed, Trip } from './trips';

type Row = typeof companionTrips.$inferSelect;

function toTrip(row: Row): Trip {
  return {
    id: row.id,
    place: row.place,
    timezone: row.timezone,
    why: row.why,
    departsAt: row.departsAt,
    returnsAt: row.returnsAt,
    source: row.source === 'chat' ? 'chat' : 'life',
  };
}

export type Planned =
  | { ok: true; trip: Trip }
  | { ok: false; reason: 'overlaps'; with: Trip };

@Injectable()
export class TripsRepository {
  constructor(@Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>) {}

  async at(
    userId: string,
    companionId: string,
    instant: Date,
  ): Promise<Trip | null> {
    const [row] = await this.db
      .select()
      .from(companionTrips)
      .where(
        and(
          eq(companionTrips.userId, userId),
          eq(companionTrips.companionId, companionId),
          lte(companionTrips.departsAt, instant),
          gt(companionTrips.returnsAt, instant),
        ),
      )
      .limit(1);
    return row ? toTrip(row) : null;
  }

  async next(
    userId: string,
    companionId: string,
    after: Date,
  ): Promise<Trip | null> {
    const [row] = await this.db
      .select()
      .from(companionTrips)
      .where(
        and(
          eq(companionTrips.userId, userId),
          eq(companionTrips.companionId, companionId),
          gt(companionTrips.departsAt, after),
        ),
      )
      .orderBy(asc(companionTrips.departsAt))
      .limit(1);
    return row ? toTrip(row) : null;
  }

  async touching(
    userId: string,
    companionId: string,
    from: Date,
    to: Date,
  ): Promise<Trip[]> {
    const rows = await this.db
      .select()
      .from(companionTrips)
      .where(
        and(
          eq(companionTrips.userId, userId),
          eq(companionTrips.companionId, companionId),
          lt(companionTrips.departsAt, to),
          gt(companionTrips.returnsAt, from),
        ),
      )
      .orderBy(asc(companionTrips.departsAt));
    return rows.map(toTrip);
  }

  async lastHome(
    userId: string,
    companionId: string,
    before: Date,
  ): Promise<Date | null> {
    const [row] = await this.db
      .select({ returnsAt: companionTrips.returnsAt })
      .from(companionTrips)
      .where(
        and(
          eq(companionTrips.userId, userId),
          eq(companionTrips.companionId, companionId),
          lte(companionTrips.returnsAt, before),
        ),
      )
      .orderBy(desc(companionTrips.returnsAt))
      .limit(1);
    return row?.returnsAt ?? null;
  }

  async traveller(
    userId: string,
  ): Promise<{ timezone: string | null; displayName: string | null }> {
    const [row] = await this.db
      .select({ timezone: users.timezone, displayName: users.displayName })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return {
      timezone: row?.timezone ?? null,
      displayName: row?.displayName ?? null,
    };
  }

  async plan(
    userId: string,
    companionId: string,
    trip: Proposed,
    source: Trip['source'],
  ): Promise<Planned> {
    return this.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`trips:${userId}:${companionId}`}, 0))`,
      );
      const clashes = await tx
        .select()
        .from(companionTrips)
        .where(
          and(
            eq(companionTrips.userId, userId),
            eq(companionTrips.companionId, companionId),
            lt(companionTrips.departsAt, trip.returnsAt),
            gt(companionTrips.returnsAt, trip.departsAt),
          ),
        )
        .limit(1);
      const clash = clashes.map(toTrip).find((t) => overlaps(t, trip));
      if (clash) return { ok: false, reason: 'overlaps', with: clash };

      const [row] = await tx
        .insert(companionTrips)
        .values({ userId, companionId, ...trip, source })
        .returning();
      return { ok: true, trip: toTrip(row) };
    });
  }
}
