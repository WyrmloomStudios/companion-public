import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  eq,
  exists,
  inArray,
  isNull,
  getTableName,
  notExists,
  or,
  sql,
  SQL,
} from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { PgColumn, PgTable } from 'drizzle-orm/pg-core';

import * as schema from '../../db/schema';
import { DB_TOKEN } from '../database/database.tokens';
import { membershipLockKey } from '../groups/groups.repository';

export interface PairTable {
  table: PgTable;
  userId: PgColumn;
  companionId: PgColumn;

  only?: SQL;
}

type PairColumns = { userId: PgColumn; companionId: PgColumn };

function pair<T extends PgTable & PairColumns>(table: T): PairTable {
  return { table, userId: table.userId, companionId: table.companionId };
}

export const RESET_TABLES: readonly PairTable[] = [
  pair(schema.userCompanionWorldState),
  pair(schema.companionWorldData),
  pair(schema.expectations),
  pair(schema.conversations),
  pair(schema.emotionalState),
  pair(schema.emotionalHistory),
  pair(schema.lifeArcs),
  pair(schema.dailyEvents),
  pair(schema.companionClaims),
  pair(schema.companionConcerns),
  pair(schema.companionInitiations),
  pair(schema.companionLife),
  pair(schema.companionLifeChanges),
  pair(schema.companionKnowledge),
  pair(schema.companionPeople),
  pair(schema.companionSearches),
  pair(schema.companionCuriosity),
  pair(schema.companionWants),
  pair(schema.companionFound),
  pair(schema.companionDrives),

  {
    ...pair(schema.companionImages),
    only: isNull(schema.companionImages.groupId),
  },
  pair(schema.pendingPhotos),

  pair(schema.photoFeedback),

  pair(schema.betweenUs),

  pair(schema.companionGrudges),

  pair(schema.companionHurts),
  pair(schema.pairArguments),

  pair(schema.viceCues),

  pair(schema.makingSessions),
  pair(schema.companionProjects),
  pair(schema.pairFights),
  pair(schema.companionOutfit),

  pair(schema.scheduleProfiles),

  pair(schema.companionTrips),

  pair(schema.groupMembers),

  pair(schema.groupRemovals),

  pair(schema.companionGroupStarts),
];

export const KEPT_TABLES: readonly { table: PgTable; because: string }[] = [
  {
    table: schema.groupMessages,
    because:
      "a line the companion said in a group chat is that group's history, which the other members still read; a reset takes the companion out of the group, not out of the conversation the others had",
  },
  {
    table: schema.userPlatforms,
    because:
      'which companion a Telegram or Discord chat is currently talking to is a property of the chat, and the next message there simply meets the companion afresh',
  },
];

export const ACROSS_TABLES: readonly { table: PgTable; how: string }[] = [
  {
    table: schema.companionStories,
    how: 'every story the companion is a participant in',
  },
  {
    table: schema.companionStoryParticipants,
    how: 'with their stories, and any left over naming the companion',
  },
  {
    table: schema.companionRegard,
    how: 'how the companion feels about others, and how others feel about them',
  },
  {
    table: schema.companionPairLooks,
    how: 'every pair the companion is either side of',
  },
  {
    table: schema.companionContacts,
    how: 'the numbers the companion has, and everyone who has theirs',
  },
];

export interface Removed {
  table: string;
  rows: number;
}

@Injectable()
export class PairResetRepository {
  constructor(@Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>) {}

  async uploadUrls(userId: string, companionId: string): Promise<string[]> {
    const result = await this.db.execute<{ url: string }>(sql`
      select distinct a->>'url' as url
      from ${schema.messages} m
      join ${schema.conversations} c on c.id = m.conversation_id
      cross join lateral json_array_elements(m.attachments) a
      where c.user_id = ${userId}
        and c.companion_id = ${companionId}
        and json_typeof(m.attachments) = 'array'
        and coalesce(a->>'url', '') <> ''
      except
      select a->>'url'
      from ${schema.messages} m
      join ${schema.conversations} c on c.id = m.conversation_id
      cross join lateral json_array_elements(m.attachments) a
      where not (c.user_id = ${userId} and c.companion_id = ${companionId})
        and json_typeof(m.attachments) = 'array'
      order by url
    `);
    return result.rows.map((row) => row.url);
  }

  async wipe(userId: string, companionId: string): Promise<Removed[]> {
    return this.db.transaction(async (tx) => {
      const removed: Removed[] = [];

      await tx.execute(
        sql`select pg_advisory_xact_lock(${membershipLockKey(userId, companionId)})`,
      );

      const groups = await tx
        .select({
          groupId: schema.groupMembers.groupId,
          name: schema.companions.name,
        })
        .from(schema.groupMembers)
        .innerJoin(
          schema.companions,
          eq(schema.companions.id, schema.groupMembers.companionId),
        )
        .where(
          and(
            eq(schema.groupMembers.userId, userId),
            eq(schema.groupMembers.companionId, companionId),
          ),
        )
        .orderBy(asc(schema.groupMembers.groupId));

      for (const g of groups) {
        await tx.execute(
          sql`select pg_advisory_xact_lock(8202, hashtext(${g.groupId}))`,
        );
      }
      for (const t of RESET_TABLES) {
        const result = await tx
          .delete(t.table)
          .where(
            and(eq(t.userId, userId), eq(t.companionId, companionId), t.only),
          );
        removed.push({
          table: getTableName(t.table),
          rows: result.rowCount ?? 0,
        });
      }

      removed.push(...(await wipeAcross(tx, userId, companionId)));

      for (const g of groups) {
        const [line] = await tx
          .insert(schema.groupMessages)
          .values({
            groupId: g.groupId,
            userId,
            companionId: null,
            kind: 'system',
            content: `${g.name} left`,
          })
          .returning({ createdAt: schema.groupMessages.createdAt });
        await tx
          .update(schema.groupChats)
          .set({ lastMessageAt: line.createdAt })
          .where(eq(schema.groupChats.id, g.groupId));
      }

      const herWorld = tx
        .select({ worldId: sql`${schema.companions.worldId}::text` })
        .from(schema.companions)
        .where(eq(schema.companions.id, companionId));
      const worlds = await tx.delete(schema.userWorldStates).where(
        and(
          eq(schema.userWorldStates.userId, userId),
          inArray(schema.userWorldStates.worldId, herWorld),
          notExists(
            tx
              .select({ one: sql`1` })
              .from(schema.companionWorldData)
              .where(
                and(
                  eq(schema.companionWorldData.userId, userId),
                  eq(
                    schema.companionWorldData.worldId,
                    schema.userWorldStates.worldId,
                  ),
                ),
              ),
          ),
        ),
      );
      removed.push({
        table: getTableName(schema.userWorldStates),
        rows: worlds.rowCount ?? 0,
      });

      return removed;
    });
  }
}

async function wipeAcross(
  tx: Pick<NodePgDatabase<typeof schema>, 'delete' | 'select'>,
  userId: string,
  companionId: string,
): Promise<Removed[]> {
  const p = schema.companionStoryParticipants;
  const stories = await tx.delete(schema.companionStories).where(
    and(
      eq(schema.companionStories.userId, userId),
      exists(
        tx
          .select({ one: sql`1` })
          .from(p)
          .where(
            and(
              eq(p.storyId, schema.companionStories.id),
              eq(p.companionId, companionId),
            ),
          ),
      ),
    ),
  );
  const participants = await tx
    .delete(p)
    .where(and(eq(p.userId, userId), eq(p.companionId, companionId)));
  const r = schema.companionRegard;
  const regard = await tx
    .delete(r)
    .where(
      and(
        eq(r.userId, userId),
        or(eq(r.companionId, companionId), eq(r.otherId, companionId)),
      ),
    );
  const l = schema.companionPairLooks;
  const looks = await tx
    .delete(l)
    .where(
      and(
        eq(l.userId, userId),
        or(eq(l.firstId, companionId), eq(l.secondId, companionId)),
      ),
    );
  const k = schema.companionContacts;
  const contacts = await tx
    .delete(k)
    .where(
      and(
        eq(k.userId, userId),
        or(eq(k.companionId, companionId), eq(k.contactId, companionId)),
      ),
    );
  return [
    [schema.companionStories, stories],
    [p, participants],
    [r, regard],
    [l, looks],
    [k, contacts],
  ].map(([table, result]) => ({
    table: getTableName(table as PgTable),
    rows: (result as { rowCount: number | null }).rowCount ?? 0,
  }));
}
