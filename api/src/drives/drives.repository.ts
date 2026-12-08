import { Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import { companionDrives } from '../../db/schema';
import { DB_TOKEN } from '../database/database.tokens';
import { SEED_SATISFIED } from './drive.seed';
import { Drive, DriveEvent, DriveKind, feedDrives, TurnRead } from './drives';

export type DriveRow = typeof companionDrives.$inferSelect;

export type ShownDrive = Drive & { shownAt: Date | null };

export type Executor = Pick<
  NodePgDatabase<typeof schema>,
  'select' | 'insert' | 'update'
>;

@Injectable()
export class DrivesRepository {
  constructor(@Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>) {}

  async load(
    userId: string,
    companionId: string,
    on: Executor = this.db,
  ): Promise<(Drive & { shownAt: Date | null })[]> {
    const rows = await on
      .select()
      .from(companionDrives)
      .where(
        and(
          eq(companionDrives.userId, userId),
          eq(companionDrives.companionId, companionId),
        ),
      );
    return rows.map(toDrive).sort((a, b) => a.kind.localeCompare(b.kind));
  }

  async seed(
    userId: string,
    companionId: string,
    seeds: readonly { kind: DriveKind; strength: number }[],
    on: Executor = this.db,
    now = new Date(),
  ): Promise<void> {
    if (!seeds.length) return;
    await on
      .insert(companionDrives)
      .values(
        seeds.map((seed) => ({
          userId,
          companionId,
          kind: seed.kind,
          strength: seed.strength,
          satisfied: SEED_SATISFIED,
          satisfiedAt: now,
          createdAt: now,
          updatedAt: now,
        })),
      )
      .onConflictDoNothing({
        target: [
          companionDrives.userId,
          companionDrives.companionId,
          companionDrives.kind,
        ],
      });
  }

  async markShown(
    userId: string,
    companionId: string,
    kind: DriveKind,
    at = new Date(),
  ): Promise<void> {
    await this.db
      .update(companionDrives)
      .set({ shownAt: at, updatedAt: at })
      .where(
        and(
          eq(companionDrives.userId, userId),
          eq(companionDrives.companionId, companionId),
          eq(companionDrives.kind, kind),
        ),
      );
  }

  async feed(
    on: Executor,
    userId: string,
    companionId: string,
    turn: TurnRead,
    now = new Date(),
  ): Promise<DriveEvent[]> {
    const before = await this.load(userId, companionId, on);
    if (!before.length) return [];
    const { drives, events } = feedDrives(before, turn, now);
    for (const drive of drives) {
      await on
        .update(companionDrives)
        .set({
          satisfied: drive.satisfied,
          satisfiedAt: drive.satisfiedAt,
          paceMs: drive.paceMs === null ? null : Math.round(drive.paceMs),
          fedAt: drive.fedAt,
          starvedAt: drive.starvedAt,
          fed: drive.fed,
          starved: drive.starved,
          updatedAt: now,
        })
        .where(
          and(
            eq(companionDrives.userId, userId),
            eq(companionDrives.companionId, companionId),
            eq(companionDrives.kind, drive.kind),
          ),
        );
    }
    return events;
  }
}

function toDrive(row: DriveRow): Drive & { shownAt: Date | null } {
  return {
    shownAt: row.shownAt,
    kind: row.kind,
    strength: row.strength,
    satisfied: row.satisfied,
    satisfiedAt: row.satisfiedAt,
    paceMs: row.paceMs,
    fedAt: row.fedAt,
    starvedAt: row.starvedAt,
    fed: row.fed,
    starved: row.starved,
    why: row.why,
    saidAt: row.saidAt,
  };
}
