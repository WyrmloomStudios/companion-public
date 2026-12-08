import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import {
  companions,
  groupChats,
  userWorldStates,
  worlds,
} from '../../db/schema';
import { DB_TOKEN } from '../database/database.tokens';

export interface WorldCard {
  id: string;
  name: string;
  companions: { id: string; name: string }[];

  visited: boolean;
}

@Injectable()
export class WorldResetRepository {
  constructor(@Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>) {}

  async worlds(userId: string): Promise<WorldCard[]> {
    const rows = await this.db
      .select({
        id: worlds.id,
        name: worlds.name,
        companionId: companions.id,
        companionName: companions.name,
      })
      .from(worlds)
      .innerJoin(companions, eq(companions.worldId, worlds.id))
      .orderBy(asc(worlds.name), asc(companions.name));
    const visited = new Set(
      (
        await this.db
          .select({ worldId: userWorldStates.worldId })
          .from(userWorldStates)
          .where(eq(userWorldStates.userId, userId))
      ).map((r) => r.worldId),
    );
    const byId = new Map<string, WorldCard>();
    for (const r of rows) {
      const card = byId.get(r.id) ?? {
        id: r.id,
        name: r.name,
        companions: [],
        visited: visited.has(r.id),
      };
      card.companions.push({ id: r.companionId, name: r.companionName });
      byId.set(r.id, card);
    }
    return [...byId.values()];
  }

  async world(worldId: string): Promise<{ id: string; name: string } | null> {
    const [row] = await this.db
      .select({ id: worlds.id, name: worlds.name })
      .from(worlds)
      .where(eq(worlds.id, worldId))
      .limit(1);
    return row ?? null;
  }

  async companionsIn(worldId: string): Promise<string[]> {
    const rows = await this.db
      .select({ id: companions.id })
      .from(companions)
      .where(eq(companions.worldId, worldId))
      .orderBy(asc(companions.id));
    return rows.map((r) => r.id);
  }

  async groupsIn(userId: string, worldId: string): Promise<string[]> {
    const { rows } = await this.db.execute<{ id: string }>(sql`
      select g.id from group_chats g
      where g.user_id = ${userId} and (
        exists (
          select 1 from group_members gm
          join companions c on c.id = gm.companion_id
          where gm.group_id = g.id and c.world_id = ${worldId}
        )
        or exists (
          select 1 from group_messages m
          join companions c on c.id = m.companion_id
          where m.group_id = g.id and c.world_id = ${worldId}
        )
      )
      order by g.id
    `);
    return rows.map((r) => r.id);
  }

  async removeGroups(userId: string, groupIds: readonly string[]) {
    if (!groupIds.length) return 0;
    return this.db.transaction(async (tx) => {
      for (const id of [...groupIds].sort()) {
        await tx.execute(
          sql`select pg_advisory_xact_lock(8202, hashtext(${id}))`,
        );
      }
      const gone = await tx
        .delete(groupChats)
        .where(
          and(
            eq(groupChats.userId, userId),
            inArray(groupChats.id, [...groupIds]),
          ),
        )
        .returning({ id: groupChats.id });
      return gone.length;
    });
  }

  async forgetWorld(userId: string, worldId: string): Promise<void> {
    await this.db
      .delete(userWorldStates)
      .where(
        and(
          eq(userWorldStates.userId, userId),
          eq(userWorldStates.worldId, worldId),
        ),
      );
  }
}
