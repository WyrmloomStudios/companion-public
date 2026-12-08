import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  max,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import type { MessageAttachment } from '../database/message.repository';
import {
  companionContacts,
  companionGroupStarts,
  companionPairLooks,
  companionRegard,
  companionStories,
  companionStoryParticipants,
  companions,
  conversations,
  groupChats,
  groupMembers,
  companionInitiations,
  dailyEventDisclosures,
  groupMessages,
  groupRemovals,
  userSettings,
  users,
} from '../../db/schema';
import { resolvePublicAssetUrl } from '../companions/companions.service';
import { DB_TOKEN } from '../database/database.tokens';
import { COOLDOWN_MS } from '../initiation/initiation.decide';
import { initiationLock } from '../initiation/initiation.lock';
import { GROUP_NEWS_GAP_MS, GroupStanding } from './group-news';
import { groupContact } from '../meetings/meetings.repository';
import { Known, mayStartAGroup } from './group.tools';
import {
  GROUP_MAX_COMPANIONS,
  GROUP_MIN_COMPANIONS,
  GroupPrivacy,
  Line,
  Member,
  namesTitle,
  lineText,
} from './groups';

type Tx = Parameters<
  Parameters<NodePgDatabase<typeof schema>['transaction']>[0]
>[0];
type Db = NodePgDatabase<typeof schema> | Tx;

export type GroupTx = Tx;

const GROUP_ORDER_LOCK = 8202;

export function membershipLockKey(userId: string, companionId: string) {
  return sql`hashtextextended(${`membership:${userId}:${companionId}`}, 0)`;
}

export interface MemberCard extends Member {
  imageUrl: string;
  phoneNumber: string | null;
  worldId: string | null;

  addedBy: string;

  talking: boolean;
}

export interface GroupMessageView {
  id: string;
  seq: number;
  kind: 'text' | 'system';
  speaker: { companionId: string; name: string; imageUrl: string } | null;
  content: string;

  attachments: MessageAttachment[];
  createdAt: Date;
}

export class GroupRefusal extends Error {}

const MET_IN_GROUP = {
  knowsAs: 'someone from a group chat',
  closeness: 0.03,
  trust: 0,
  tension: 0,
};

function groupTake(name: string): string {
  return `At first, all you knew of ${name} was what they said there.`;
}

@Injectable()
export class GroupsRepository {
  constructor(@Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>) {}

  async settingsOf(userId: string): Promise<{
    displayName: string | null;
    groupPrivacy: GroupPrivacy;
  }> {
    const [row] = await this.db
      .select({
        displayName: users.displayName,
        groupPrivacy: userSettings.groupPrivacy,
      })
      .from(users)
      .leftJoin(userSettings, eq(userSettings.userId, users.id))
      .where(eq(users.id, userId))
      .limit(1);
    return {
      displayName: row?.displayName?.trim() || null,
      groupPrivacy: row?.groupPrivacy === 'private' ? 'private' : 'realistic',
    };
  }

  async saveSettings(
    userId: string,
    change: {
      displayName?: string;
      groupPrivacy?: GroupPrivacy;
    },
  ): Promise<void> {
    if (change.displayName !== undefined) {
      await this.db
        .update(users)
        .set({ displayName: change.displayName })
        .where(eq(users.id, userId));
    }
    if (change.groupPrivacy !== undefined) {
      await this.db
        .insert(userSettings)
        .values({ userId, groupPrivacy: change.groupPrivacy })
        .onConflictDoUpdate({
          target: userSettings.userId,
          set: { groupPrivacy: change.groupPrivacy, updatedAt: new Date() },
        });
    }
  }

  async create(
    userId: string,
    companionIds: readonly string[],
    title: string | null,
  ): Promise<string> {
    const ids = [...new Set(companionIds)];
    if (ids.length < GROUP_MIN_COMPANIONS) {
      throw new GroupRefusal(
        `A group needs at least ${GROUP_MIN_COMPANIONS} companions.`,
      );
    }
    if (ids.length > GROUP_MAX_COMPANIONS) {
      throw new GroupRefusal(
        `A group can have at most ${GROUP_MAX_COMPANIONS} companions.`,
      );
    }
    const refuseStrangers = (found: readonly unknown[]) => {
      if (found.length !== ids.length) {
        throw new GroupRefusal(
          'Only companions you already talk to can be in a group.',
        );
      }
    };
    const found = await talkedTo(this.db, userId, ids);
    refuseStrangers(found);
    const worlds = new Set(found.map((c) => c.worldId));
    if (worlds.size !== 1 || found[0].worldId === null) {
      throw new GroupRefusal('Everyone in a group has to be in one world.');
    }

    return this.db.transaction(async (tx) => {
      await lockStarts(tx, userId);
      await lockMemberships(tx, userId, ids);

      refuseStrangers(await talkedTo(tx, userId, ids));
      const [group] = await tx
        .insert(groupChats)
        .values({ userId, title: title?.trim() || null })
        .returning({ id: groupChats.id });

      await tx.insert(groupMembers).values(
        ids.map((companionId) => ({
          groupId: group.id,
          userId,
          companionId,
        })),
      );
      await meetEachOther(tx, userId, found, new Date());
      return group.id;
    });
  }

  async list(userId: string) {
    const groups = await this.db
      .select()
      .from(groupChats)
      .where(eq(groupChats.userId, userId))
      .orderBy(desc(groupChats.lastMessageAt));
    if (!groups.length) return [];
    const ids = groups.map((g) => g.id);
    const [members, lasts] = await Promise.all([
      this.membersOf(ids),
      this.db.execute<{
        group_id: string;
        content: string;
        attachments: MessageAttachment[] | null;
        name: string | null;
        created_at: Date;
      }>(sql`
        select distinct on (m.group_id) m.group_id, m.content, m.attachments, c.name, m.created_at
        from ${groupMessages} m left join ${companions} c on c.id = m.companion_id
        where m.group_id in ${ids}
        order by m.group_id, m.seq desc
      `),
    ]);
    const lastBy = new Map(lasts.rows.map((r) => [r.group_id, r]));
    return groups.map((g) => {
      const mine = members.filter((m) => m.groupId === g.id);
      const last = lastBy.get(g.id);
      return {
        id: g.id,
        title: g.title,
        members: mine.map(card),
        readOnly: mine.length < GROUP_MIN_COMPANIONS,
        lastMessage: last
          ? {
              content: last.content,
              speakerName: last.name,
              at: new Date(last.created_at),

              media: mediaOf(last.attachments),
            }
          : null,
      };
    });
  }

  async view(userId: string, groupId: string, limit = 50) {
    const [group] = await this.db
      .select()
      .from(groupChats)
      .where(and(eq(groupChats.id, groupId), eq(groupChats.userId, userId)))
      .limit(1);
    if (!group) return null;
    const [members, messages] = await Promise.all([
      this.membersOf([groupId]),
      this.messages(groupId, { last: limit }),
    ]);
    return {
      id: group.id,
      title: group.title,
      readOnly: members.length < GROUP_MIN_COMPANIONS,
      members: members.map(card),
      messages,
    };
  }

  async stillIn(
    groupId: string,
    companionId: string,
    joinedAt: Date,
  ): Promise<boolean> {
    const [row] = await this.db
      .select({ joinedAt: groupMembers.joinedAt })
      .from(groupMembers)
      .where(
        and(
          eq(groupMembers.groupId, groupId),
          eq(groupMembers.companionId, companionId),
        ),
      )
      .limit(1);
    return row !== undefined && row.joinedAt.getTime() === joinedAt.getTime();
  }

  async groupsOf(userId: string, companionId: string): Promise<string[]> {
    const rows = await this.db
      .select({ groupId: groupMembers.groupId })
      .from(groupMembers)
      .where(
        and(
          eq(groupMembers.userId, userId),
          eq(groupMembers.companionId, companionId),
        ),
      );
    return rows.map((r) => r.groupId);
  }

  async ownerOf(groupId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ userId: groupChats.userId })
      .from(groupChats)
      .where(eq(groupChats.id, groupId))
      .limit(1);
    return row?.userId ?? null;
  }

  async titleOf(groupId: string): Promise<string> {
    const [row] = await this.db
      .select({ title: groupChats.title })
      .from(groupChats)
      .where(eq(groupChats.id, groupId))
      .limit(1);
    if (row?.title) return row.title;
    const members = await this.membersOf([groupId]);
    return namesTitle(members.map((m) => m.name));
  }

  async userLastTextWith(
    userId: string,
    companionId: string,
  ): Promise<Date | null> {
    const [row] = await this.db
      .select({ at: groupMessages.createdAt })
      .from(groupMessages)
      .innerJoin(
        groupMembers,
        and(
          eq(groupMembers.groupId, groupMessages.groupId),
          eq(groupMembers.userId, userId),
          eq(groupMembers.companionId, companionId),
        ),
      )
      .where(
        and(
          eq(groupMessages.userId, userId),
          eq(groupMessages.kind, 'text'),
          sql`${groupMessages.companionId} is null`,
        ),
      )
      .orderBy(desc(groupMessages.createdAt))
      .limit(1);
    return row?.at ?? null;
  }

  async pairsInGroups(): Promise<
    {
      userId: string;
      companionId: string;
      companionName: string;
      timezone: string;
    }[]
  > {
    const { rows } = await this.db.execute<{
      user_id: string;
      companion_id: string;
      name: string;
      timezone: string;
    }>(sql`
      select distinct gm.user_id, gm.companion_id, c.name, u.timezone
      from group_members gm
      join companions c on c.id = gm.companion_id
      join users u on u.id = gm.user_id
      order by gm.user_id, gm.companion_id`);
    return rows.map((r) => ({
      userId: r.user_id,
      companionId: r.companion_id,
      companionName: r.name,
      timezone: r.timezone,
    }));
  }

  async standingsOf(
    userId: string,
    companionId: string,
    now: Date,
  ): Promise<(GroupStanding & { lastSeq: number })[]> {
    const { rows } = await this.db.execute<{
      group_id: string;
      last_seq: string | null;
      last_at: Date | null;
      last_by_user: boolean | null;
      user_at: Date | null;
      news_at: Date | null;
    }>(sql`
      select gm.group_id,
        (select max(seq) from group_messages m where m.group_id = gm.group_id) as last_seq,
        l.created_at as last_at,
        (l.companion_id is null) as last_by_user,
        (select max(created_at) from group_messages m
          where m.group_id = gm.group_id and m.kind = 'text' and m.companion_id is null) as user_at,
        (select max(created_at) from companion_initiations i
          where i.group_id = gm.group_id) as news_at
      from group_members gm
      left join lateral (
        select created_at, companion_id from group_messages m
        where m.group_id = gm.group_id and m.kind = 'text'
        order by seq desc limit 1
      ) l on true
      where gm.user_id = ${userId} and gm.companion_id = ${companionId}
      order by gm.group_id`);
    const since = (at: Date | null) =>
      at === null ? null : now.getTime() - new Date(at).getTime();
    return rows.map((r) => ({
      groupId: r.group_id,
      lastSeq: Number(r.last_seq ?? 0),
      sinceLastLineMs: since(r.last_at),
      userLineUnanswered: r.last_by_user === true,
      sinceUserWroteMs: since(r.user_at),
      sinceNewsMs: since(r.news_at),
    }));
  }

  async insertNews(input: {
    groupId: string;
    userId: string;
    companionId: string;
    texts: readonly string[];
    reason: 'daily_event' | 'life_news';
    eventId: string | null;
    dedupeKey: string;
  }): Promise<{ lines: GroupMessageView[] } | null> {
    const { groupId, userId, companionId } = input;
    if (!input.texts.length) return null;
    return this.db.transaction(async (tx) => {
      await tx.execute(initiationLock(userId, companionId));
      const [recent] = await tx
        .select({ createdAt: companionInitiations.createdAt })
        .from(companionInitiations)
        .where(
          and(
            eq(companionInitiations.userId, userId),
            eq(companionInitiations.companionId, companionId),
          ),
        )
        .orderBy(desc(companionInitiations.createdAt))
        .limit(1);
      if (recent && Date.now() - recent.createdAt.getTime() < COOLDOWN_MS) {
        return null;
      }
      await lockGroup(tx, groupId);
      const [lastNews] = await tx
        .select({ createdAt: companionInitiations.createdAt })
        .from(companionInitiations)
        .where(eq(companionInitiations.groupId, groupId))
        .orderBy(desc(companionInitiations.createdAt))
        .limit(1);
      if (
        lastNews &&
        Date.now() - lastNews.createdAt.getTime() < GROUP_NEWS_GAP_MS
      ) {
        return null;
      }
      const [claim] = await tx
        .insert(companionInitiations)
        .values({
          userId,
          companionId,
          reason: input.reason,
          sourceEventId: input.eventId,
          dedupeKey: input.dedupeKey,
          groupId,
        })
        .onConflictDoNothing()
        .returning({ id: companionInitiations.id });
      if (!claim) return null;
      const lines: GroupMessageView[] = [];
      for (const content of input.texts) {
        lines.push(
          await insertLine(tx, groupId, userId, {
            companionId,
            kind: 'text',
            content,
          }),
        );
      }
      await tx
        .update(companionInitiations)
        .set({ groupMessageId: lines[0].id })
        .where(eq(companionInitiations.id, claim.id));
      if (input.eventId !== null) {
        await tx
          .insert(dailyEventDisclosures)
          .values({ eventId: input.eventId, userId })
          .onConflictDoNothing();
      }
      return { lines };
    });
  }

  async members(groupId: string): Promise<MemberCard[]> {
    return (await this.membersOf([groupId])).map((m) => ({
      companionId: m.companionId,
      name: m.name,
      joinedAt: m.joinedAt,
      joinedSeq: m.joinedSeq,
      imageUrl: resolvePublicAssetUrl(m.imageUrl),
      phoneNumber: m.phoneNumber,
      worldId: m.worldId,
      addedBy: m.addedBy,
      talking: m.talking,
    }));
  }

  private async membersOf(groupIds: readonly string[]) {
    if (!groupIds.length) return [];
    return this.db
      .select({
        groupId: groupMembers.groupId,
        companionId: groupMembers.companionId,
        joinedAt: groupMembers.joinedAt,
        joinedSeq: groupMembers.joinedSeq,
        addedBy: groupMembers.addedBy,
        talking: sql<boolean>`exists (select 1 from ${conversations} where ${conversations.userId} = ${groupMembers.userId} and ${conversations.companionId} = ${groupMembers.companionId})`,
        name: companions.name,
        imageUrl: companions.imageUrl,
        phoneNumber: companions.phoneNumber,
        worldId: companions.worldId,
      })
      .from(groupMembers)
      .innerJoin(companions, eq(companions.id, groupMembers.companionId))
      .where(inArray(groupMembers.groupId, [...groupIds]))
      .orderBy(asc(groupMembers.joinedAt), asc(companions.name));
  }

  async addMember(
    userId: string,
    groupId: string,
    companionId: string,
  ): Promise<{ name: string }> {
    if ((await this.ownerOf(groupId)) !== userId) {
      throw new GroupRefusal('No such group.');
    }
    const strangers = () =>
      new GroupRefusal('Only companions you already talk to can be added.');
    if (!(await talkedTo(this.db, userId, [companionId])).length) {
      throw strangers();
    }
    return this.db.transaction(async (tx) => {
      await lockStarts(tx, userId);
      await lockMemberships(tx, userId, [companionId]);
      await lockGroup(tx, groupId);
      const [newcomer] = await talkedTo(tx, userId, [companionId]);
      if (!newcomer) throw strangers();
      const present = await presentIn(tx, groupId);
      if (present.some((p) => p.companionId === companionId)) {
        throw new GroupRefusal(`${newcomer.name} is already here.`);
      }
      if (present.length >= GROUP_MAX_COMPANIONS) {
        throw new GroupRefusal(
          `A group can have at most ${GROUP_MAX_COMPANIONS} companions.`,
        );
      }
      if (present.some((p) => p.worldId !== newcomer.worldId)) {
        throw new GroupRefusal('Everyone in a group has to be in one world.');
      }

      await tx.insert(groupMembers).values({
        groupId,
        userId,
        companionId,
        joinedSeq: await lastSeq(tx, groupId),
      });

      await tx
        .delete(groupRemovals)
        .where(
          and(
            eq(groupRemovals.groupId, groupId),
            eq(groupRemovals.companionId, companionId),
          ),
        );
      await insertLine(tx, groupId, userId, {
        companionId: null,
        kind: 'system',
        content: `${newcomer.name} joined`,
      });
      await meetEachOther(tx, userId, [...present, newcomer], new Date());
      return { name: newcomer.name };
    });
  }

  async removeMember(
    userId: string,
    groupId: string,
    companionId: string,
  ): Promise<void> {
    if ((await this.ownerOf(groupId)) !== userId) {
      throw new GroupRefusal('No such group.');
    }
    const { displayName } = await this.settingsOf(userId);
    await this.db.transaction(async (tx) => {
      await lockStarts(tx, userId);
      await lockGroup(tx, groupId);
      await keepContact(tx, userId, groupId);
      const gone = await tx
        .delete(groupMembers)
        .where(
          and(
            eq(groupMembers.groupId, groupId),
            eq(groupMembers.companionId, companionId),
          ),
        )
        .returning({ companionId: groupMembers.companionId });
      if (!gone.length) return;
      const [who] = await tx
        .select({ name: companions.name })
        .from(companions)
        .where(eq(companions.id, companionId));
      await tx
        .insert(groupRemovals)
        .values({ groupId, userId, companionId })
        .onConflictDoUpdate({
          target: [groupRemovals.groupId, groupRemovals.companionId],
          set: { removedAt: new Date() },
        });
      const name = who?.name ?? 'Someone';
      await insertLine(tx, groupId, userId, {
        companionId: null,
        kind: 'system',
        content: displayName
          ? `${displayName} removed ${name}`
          : `${name} was removed`,
      });
    });
  }

  async addableTo(
    userId: string,
    groupId: string,
    adderId: string,
  ): Promise<Known[]> {
    const present = await presentIn(this.db, groupId);
    const adder = present.find((p) => p.companionId === adderId);
    if (!adder || present.length >= GROUP_MAX_COMPANIONS) return [];
    const [known, removed] = await Promise.all([
      knownBy(this.db, userId, adderId),
      this.db
        .select({ companionId: groupRemovals.companionId })
        .from(groupRemovals)
        .where(eq(groupRemovals.groupId, groupId)),
    ]);
    const out = new Set([
      ...present.map((p) => p.companionId),
      ...removed.map((r) => r.companionId),
    ]);
    return known
      .filter((k) => k.worldId === adder.worldId && !out.has(k.companionId))
      .map(({ companionId, name }) => ({ companionId, name }));
  }

  async addByCompanion(
    userId: string,
    groupId: string,
    adderId: string,
    newcomerId: string,
  ): Promise<{ name: string; line: GroupMessageView }> {
    return this.db.transaction(async (tx) => {
      await lockStarts(tx, userId);
      await lockMemberships(tx, userId, [newcomerId]);
      await lockGroup(tx, groupId);
      const [group] = await tx
        .select({ userId: groupChats.userId })
        .from(groupChats)
        .where(eq(groupChats.id, groupId));
      if (group?.userId !== userId)
        throw new GroupRefusal('That group is gone.');
      const present = await presentIn(tx, groupId);
      const adder = present.find((p) => p.companionId === adderId);
      if (!adder) throw new GroupRefusal('You are not in that group any more.');
      const newcomer = (await knownBy(tx, userId, adderId)).find(
        (k) => k.companionId === newcomerId,
      );
      if (!newcomer || newcomer.worldId !== adder.worldId) {
        throw new GroupRefusal('That is not somebody you can add here.');
      }
      if (present.some((p) => p.companionId === newcomerId)) {
        throw new GroupRefusal(`${newcomer.name} is already here.`);
      }
      if (present.length >= GROUP_MAX_COMPANIONS) {
        throw new GroupRefusal('The group is full.');
      }
      const [removed] = await tx
        .select({ at: groupRemovals.removedAt })
        .from(groupRemovals)
        .where(
          and(
            eq(groupRemovals.groupId, groupId),
            eq(groupRemovals.companionId, newcomerId),
          ),
        )
        .limit(1);
      if (removed) {
        throw new GroupRefusal(
          `${newcomer.name} was taken out of this group. Leave it that way.`,
        );
      }
      await tx.insert(groupMembers).values({
        groupId,
        userId,
        companionId: newcomerId,
        addedBy: adderId,
        joinedSeq: await lastSeq(tx, groupId),
      });
      const line = await insertLine(tx, groupId, userId, {
        companionId: null,
        kind: 'system',
        content: `${adder.name} added ${newcomer.name}`,
      });
      await meetEachOther(tx, userId, [...present, newcomer], new Date());
      return { name: newcomer.name, line };
    });
  }

  async startableBy(
    userId: string,
    starterId: string,
    now = new Date(),
  ): Promise<Known[]> {
    const [me] = await this.db
      .select({ worldId: companions.worldId })
      .from(companions)
      .where(eq(companions.id, starterId))
      .limit(1);
    if (!me?.worldId) return [];
    if (!mayStartAGroup(await lastStarted(this.db, userId, starterId), now)) {
      return [];
    }
    return (await knownBy(this.db, userId, starterId))
      .filter((k) => k.worldId === me.worldId)
      .map(({ companionId, name }) => ({ companionId, name }));
  }

  async startByCompanion(input: {
    userId: string;
    starterId: string;
    withIds: readonly string[];
    title: string | null;

    firstMessage: string | null;
    now?: Date;
  }): Promise<{
    groupId: string;
    title: string;
    names: string[];

    opener: GroupMessageView | null;
  }> {
    const { userId, starterId } = input;
    const now = input.now ?? new Date();
    const others = [...new Set(input.withIds)].filter((id) => id !== starterId);
    const ids = [starterId, ...others];
    if (ids.length < GROUP_MIN_COMPANIONS) {
      throw new GroupRefusal('Say who else is in it.');
    }
    if (ids.length > GROUP_MAX_COMPANIONS) {
      throw new GroupRefusal(
        `A group can have at most ${GROUP_MAX_COMPANIONS - 1} others besides you.`,
      );
    }
    return this.db.transaction(async (tx) => {
      await lockStarts(tx, userId);
      await lockMemberships(tx, userId, ids);
      const [starter] = await talkedTo(tx, userId, [starterId]);
      if (!starter?.worldId) {
        throw new GroupRefusal('You cannot start a group right now.');
      }
      if (!mayStartAGroup(await lastStarted(tx, userId, starterId), now)) {
        throw new GroupRefusal(
          'You started a group not long ago. Give that one time first.',
        );
      }
      const known = await knownBy(tx, userId, starterId);
      const chosen = others.map((id) =>
        known.find((k) => k.companionId === id),
      );
      if (chosen.some((c) => !c || c.worldId !== starter.worldId)) {
        throw new GroupRefusal(
          'You can only start a group with people you know.',
        );
      }
      const people = [starter, ...(chosen as KnownRow[])];

      const theirs = await tx
        .select({
          groupId: groupMembers.groupId,
          companionId: groupMembers.companionId,
        })
        .from(groupMembers)
        .where(eq(groupMembers.userId, userId));
      const byGroup = new Map<string, Set<string>>();
      for (const m of theirs) {
        const set = byGroup.get(m.groupId) ?? new Set<string>();
        set.add(m.companionId);
        byGroup.set(m.groupId, set);
      }
      for (const set of byGroup.values()) {
        if (set.size === ids.length && ids.every((id) => set.has(id))) {
          throw new GroupRefusal(
            'There is already a group of exactly you all. Talk there instead.',
          );
        }
      }

      const [group] = await tx
        .insert(groupChats)
        .values({ userId, title: input.title, startedBy: starterId })
        .returning({ id: groupChats.id });

      await tx.insert(groupMembers).values(
        people.map((p) => ({
          groupId: group.id,
          userId,
          companionId: p.companionId,
          addedBy: starterId,
        })),
      );
      await insertLine(tx, group.id, userId, {
        companionId: null,
        kind: 'system',
        content: `${starter.name} started the group`,
      });
      const opener = input.firstMessage
        ? await insertLine(tx, group.id, userId, {
            companionId: starterId,
            kind: 'text',
            content: input.firstMessage,
          })
        : null;
      await tx
        .insert(companionGroupStarts)
        .values({ userId, companionId: starterId, startedAt: now })
        .onConflictDoUpdate({
          target: [
            companionGroupStarts.userId,
            companionGroupStarts.companionId,
          ],
          set: { startedAt: now },
        });
      await meetEachOther(tx, userId, people, now);
      const names = people.map((p) => p.name);
      return {
        groupId: group.id,
        title: input.title ?? namesTitle(names),
        names,
        opener,
      };
    });
  }

  async remove(userId: string, groupId: string): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      await lockGroup(tx, groupId);
      if ((await this.ownerOfIn(tx, groupId)) !== userId) return false;
      await keepContact(tx, userId, groupId);
      const gone = await tx
        .delete(groupChats)
        .where(and(eq(groupChats.id, groupId), eq(groupChats.userId, userId)))
        .returning({ id: groupChats.id });
      return gone.length > 0;
    });
  }

  private async ownerOfIn(tx: Tx, groupId: string): Promise<string | null> {
    const [row] = await tx
      .select({ userId: groupChats.userId })
      .from(groupChats)
      .where(eq(groupChats.id, groupId))
      .limit(1);
    return row?.userId ?? null;
  }

  async insert(
    groupId: string,
    userId: string,
    line: {
      companionId: string | null;
      kind: 'text' | 'system';
      content: string;
      attachments?: MessageAttachment[] | null;
    },
    within?: (tx: Tx) => Promise<void>,
  ): Promise<GroupMessageView> {
    return this.db.transaction(async (tx) => {
      await lockGroup(tx, groupId);
      const saved = await insertLine(tx, groupId, userId, line);
      if (within) await within(tx);
      return saved;
    });
  }

  async insertHeld(input: {
    groupId: string;
    userId: string;
    companionId: string;

    decidedAt: Date;
    line: { content: string; attachments: MessageAttachment[] };

    claim: (tx: Tx) => Promise<boolean>;

    mark: (tx: Tx, line: GroupMessageView) => Promise<void>;
  }): Promise<GroupMessageView | 'gone' | 'lost'> {
    const { groupId, userId, companionId } = input;
    return this.db.transaction(async (tx) => {
      await lockGroup(tx, groupId);
      const [member] = await tx
        .select({ joinedAt: groupMembers.joinedAt })
        .from(groupMembers)
        .where(
          and(
            eq(groupMembers.groupId, groupId),
            eq(groupMembers.companionId, companionId),
          ),
        )
        .limit(1);
      if (!member || member.joinedAt > input.decidedAt) return 'gone';
      if (!(await input.claim(tx))) return 'lost';
      const line = await insertLine(tx, groupId, userId, {
        companionId,
        kind: 'text',
        ...input.line,
      });
      await input.mark(tx, line);
      return line;
    });
  }

  async tail(
    groupId: string,
    n: number,
  ): Promise<(Line & { name: string | null })[]> {
    const rows = await this.db
      .select({
        seq: groupMessages.seq,
        kind: groupMessages.kind,
        companionId: groupMessages.companionId,
        content: groupMessages.content,
        attachments: groupMessages.attachments,
        createdAt: groupMessages.createdAt,
        name: companions.name,
      })
      .from(groupMessages)
      .leftJoin(companions, eq(companions.id, groupMessages.companionId))
      .where(eq(groupMessages.groupId, groupId))
      .orderBy(desc(groupMessages.seq))
      .limit(n);
    return rows.reverse().map((r) => ({
      ...r,
      kind: r.kind === 'system' ? ('system' as const) : ('text' as const),
      attachments: (r.attachments ?? null) as MessageAttachment[] | null,
    }));
  }

  async messages(
    groupId: string,
    which: { last?: number; after?: number },
  ): Promise<GroupMessageView[]> {
    const rows = await this.db
      .select({
        id: groupMessages.id,
        seq: groupMessages.seq,
        kind: groupMessages.kind,
        companionId: groupMessages.companionId,
        content: groupMessages.content,
        attachments: groupMessages.attachments,
        createdAt: groupMessages.createdAt,
        name: companions.name,
        imageUrl: companions.imageUrl,
      })
      .from(groupMessages)
      .leftJoin(companions, eq(companions.id, groupMessages.companionId))
      .where(
        which.after !== undefined
          ? and(
              eq(groupMessages.groupId, groupId),
              gt(groupMessages.seq, which.after),
            )
          : eq(groupMessages.groupId, groupId),
      )
      .orderBy(
        which.after !== undefined
          ? asc(groupMessages.seq)
          : desc(groupMessages.seq),
      )
      .limit(which.last ?? 200);
    const ordered = which.after !== undefined ? rows : rows.reverse();
    return ordered.map(toView);
  }

  async lastActivityWith(
    userId: string,
    companionId: string,
  ): Promise<Date | null> {
    const [row] = await this.db
      .select({ at: groupMessages.createdAt })
      .from(groupMessages)
      .innerJoin(
        groupMembers,
        and(
          eq(groupMembers.groupId, groupMessages.groupId),
          eq(groupMembers.userId, userId),
          eq(groupMembers.companionId, companionId),
        ),
      )
      .where(
        and(
          eq(groupMessages.userId, userId),
          eq(groupMessages.kind, 'text'),
          or(
            sql`${groupMessages.companionId} is null`,
            eq(groupMessages.companionId, companionId),
          ),
        ),
      )
      .orderBy(desc(groupMessages.createdAt))
      .limit(1);
    return row?.at ?? null;
  }

  async latelyFor(
    userId: string,
    companionId: string,
    since: Date,
    perGroup = 8,
  ): Promise<{ title: string; lines: { who: string; content: string }[] }[]> {
    const groups = await this.db
      .select({
        groupId: groupMembers.groupId,
        joinedSeq: groupMembers.joinedSeq,
      })
      .from(groupMembers)
      .innerJoin(groupChats, eq(groupChats.id, groupMembers.groupId))
      .where(
        and(
          eq(groupMembers.userId, userId),
          eq(groupMembers.companionId, companionId),
          gte(groupChats.lastMessageAt, since),
        ),
      )
      .orderBy(desc(groupChats.lastMessageAt))
      .limit(3);
    const out: { title: string; lines: { who: string; content: string }[] }[] =
      [];
    for (const g of groups) {
      const rows = await this.db
        .select({
          content: groupMessages.content,
          attachments: groupMessages.attachments,
          companionId: groupMessages.companionId,
          name: companions.name,
        })
        .from(groupMessages)
        .leftJoin(companions, eq(companions.id, groupMessages.companionId))
        .where(
          and(
            eq(groupMessages.groupId, g.groupId),
            eq(groupMessages.kind, 'text'),

            gt(groupMessages.seq, g.joinedSeq),
            gte(groupMessages.createdAt, since),
          ),
        )
        .orderBy(desc(groupMessages.seq))
        .limit(perGroup);
      if (!rows.length) continue;
      out.push({
        title: await this.titleOf(g.groupId),
        lines: rows.reverse().map((r) => ({
          who:
            r.companionId === null
              ? 'them'
              : r.companionId === companionId
                ? 'you'
                : (r.name ?? 'someone'),

          content: clipped(
            lineText({
              content: r.content,
              attachments: (r.attachments ?? null) as
                | MessageAttachment[]
                | null,
            }),
          ),
        })),
      });
    }
    return out;
  }
}

function clipped(text: string): string {
  return text.length > 200 ? `${text.slice(0, 200)}...` : text;
}

function mediaOf(
  attachments: readonly MessageAttachment[] | null | undefined,
): 'photo' | 'link' | null {
  if (!attachments?.length) return null;
  if (attachments.some((a) => a.kind === 'link')) return 'link';
  if (attachments.some((a) => a.isImage)) return 'photo';
  return null;
}

function card(m: {
  companionId: string;
  name: string;
  imageUrl: string;
  joinedAt: Date;
}) {
  return {
    companionId: m.companionId,
    name: m.name,
    imageUrl: resolvePublicAssetUrl(m.imageUrl),
    joinedAt: m.joinedAt,
  };
}

function toView(r: {
  id: string;
  seq: number;
  kind: string;
  companionId: string | null;
  content: string;
  attachments?: MessageAttachment[] | null;
  createdAt: Date;
  name: string | null;
  imageUrl: string | null;
}): GroupMessageView {
  return {
    id: r.id,
    seq: r.seq,
    kind: r.kind === 'system' ? 'system' : 'text',
    speaker:
      r.companionId && r.name
        ? {
            companionId: r.companionId,
            name: r.name,
            imageUrl: resolvePublicAssetUrl(r.imageUrl ?? ''),
          }
        : null,
    content: r.content,
    attachments: r.attachments ?? [],
    createdAt: r.createdAt,
  };
}

async function keepContact(
  tx: Tx,
  userId: string,
  groupId: string,
): Promise<void> {
  const talked = await groupContact(tx, userId, { groupId });
  for (const [key, at] of talked) {
    const [a, b] = key.split(':');
    await tx
      .update(companionRegard)
      .set({
        lastContactAt: sql`greatest(coalesce(${companionRegard.lastContactAt}, ${companionRegard.metAt}), ${at})`,
      })
      .where(
        and(
          eq(companionRegard.userId, userId),
          or(
            and(
              eq(companionRegard.companionId, a),
              eq(companionRegard.otherId, b),
            ),
            and(
              eq(companionRegard.companionId, b),
              eq(companionRegard.otherId, a),
            ),
          ),
        ),
      );
  }
}

async function lockGroup(tx: Tx, groupId: string): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(${GROUP_ORDER_LOCK}, hashtext(${groupId}))`,
  );
}

async function lockMemberships(
  tx: Tx,
  userId: string,
  companionIds: readonly string[],
): Promise<void> {
  for (const id of [...new Set(companionIds)].sort()) {
    await tx.execute(
      sql`select pg_advisory_xact_lock_shared(${membershipLockKey(userId, id)})`,
    );
  }
}

interface KnownRow {
  companionId: string;
  name: string;
  worldId: string | null;
  phoneNumber: string | null;
}

const KNOWN_COLUMNS = {
  companionId: companions.id,
  name: companions.name,
  worldId: companions.worldId,
  phoneNumber: companions.phoneNumber,
};

async function talkedTo(
  db: Db,
  userId: string,
  ids: readonly string[],
): Promise<KnownRow[]> {
  if (!ids.length) return [];
  return db
    .select(KNOWN_COLUMNS)
    .from(conversations)
    .innerJoin(companions, eq(companions.id, conversations.companionId))
    .where(
      and(
        eq(conversations.userId, userId),
        inArray(conversations.companionId, [...ids]),
      ),
    );
}

async function presentIn(db: Db, groupId: string): Promise<KnownRow[]> {
  return db
    .select(KNOWN_COLUMNS)
    .from(groupMembers)
    .innerJoin(companions, eq(companions.id, groupMembers.companionId))
    .where(eq(groupMembers.groupId, groupId));
}

async function knownBy(
  db: Db,
  userId: string,
  companionId: string,
): Promise<KnownRow[]> {
  const met = db
    .select({ id: companionRegard.otherId })
    .from(companionRegard)
    .where(
      and(
        eq(companionRegard.userId, userId),
        eq(companionRegard.companionId, companionId),
      ),
    );
  const numbers = db
    .select({ id: companionContacts.contactId })
    .from(companionContacts)
    .where(
      and(
        eq(companionContacts.userId, userId),
        eq(companionContacts.companionId, companionId),
      ),
    );
  return db
    .select(KNOWN_COLUMNS)
    .from(companions)
    .where(
      and(
        ne(companions.id, companionId),
        or(inArray(companions.id, met), inArray(companions.id, numbers)),
      ),
    )
    .orderBy(asc(companions.name));
}

async function lastStarted(
  db: Db,
  userId: string,
  starterId: string,
): Promise<Date | null> {
  const [row] = await db
    .select({ at: companionGroupStarts.startedAt })
    .from(companionGroupStarts)
    .where(
      and(
        eq(companionGroupStarts.userId, userId),
        eq(companionGroupStarts.companionId, starterId),
      ),
    )
    .limit(1);
  return row?.at ?? null;
}

async function lockStarts(tx: Tx, userId: string): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${'group-start:' + userId}, 0))`,
  );
}

async function lastSeq(tx: Tx, groupId: string): Promise<number> {
  const [row] = await tx
    .select({ seq: max(groupMessages.seq) })
    .from(groupMessages)
    .where(eq(groupMessages.groupId, groupId));
  return Number(row?.seq ?? 0);
}

async function insertLine(
  tx: Db,
  groupId: string,
  userId: string,
  line: {
    companionId: string | null;
    kind: 'text' | 'system';
    content: string;
    attachments?: MessageAttachment[] | null;
  },
): Promise<GroupMessageView> {
  const [row] = await tx
    .insert(groupMessages)
    .values({ groupId, userId, ...line })
    .returning();
  await tx
    .update(groupChats)
    .set({ lastMessageAt: row.createdAt })
    .where(eq(groupChats.id, groupId));
  let speaker: GroupMessageView['speaker'] = null;
  if (row.companionId) {
    const [c] = await tx
      .select({ name: companions.name, imageUrl: companions.imageUrl })
      .from(companions)
      .where(eq(companions.id, row.companionId));
    if (c) {
      speaker = {
        companionId: row.companionId,
        name: c.name,
        imageUrl: resolvePublicAssetUrl(c.imageUrl),
      };
    }
  }
  return {
    id: row.id,
    seq: row.seq,
    kind: row.kind === 'system' ? 'system' : 'text',
    speaker,
    content: row.content,
    attachments: (row.attachments ?? []) as MessageAttachment[],
    createdAt: row.createdAt,
  };
}

async function meetEachOther(
  tx: Tx,
  userId: string,
  people: readonly {
    companionId: string;
    name: string;
    phoneNumber: string | null;
  }[],
  at: Date,
): Promise<void> {
  if (people.length < 2) return;
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${'world-look:' + userId}, 0))`,
  );
  const ids = people.map((p) => p.companionId);
  const met = await tx
    .select({
      companionId: companionRegard.companionId,
      otherId: companionRegard.otherId,
    })
    .from(companionRegard)
    .where(
      and(
        eq(companionRegard.userId, userId),
        inArray(companionRegard.companionId, ids),
        inArray(companionRegard.otherId, ids),
      ),
    );
  const known = new Set(met.map((m) => `${m.companionId}:${m.otherId}`));

  for (let i = 0; i < people.length; i++) {
    for (let j = i + 1; j < people.length; j++) {
      const a = people[i];
      const b = people[j];
      if (
        known.has(`${a.companionId}:${b.companionId}`) ||
        known.has(`${b.companionId}:${a.companionId}`)
      ) {
        continue;
      }

      const [story] = await tx
        .insert(companionStories)
        .values({
          userId,
          kind: 'met',
          happenedAt: at,
          summary: `${a.name} and ${b.name} ended up in the same group chat.`,
        })
        .returning({ id: companionStories.id });
      await tx.insert(companionStoryParticipants).values([
        {
          storyId: story.id,
          userId,
          companionId: a.companionId,
          take: groupTake(b.name),
        },
        {
          storyId: story.id,
          userId,
          companionId: b.companionId,
          take: groupTake(a.name),
        },
      ]);
      await tx.insert(companionRegard).values([
        {
          userId,
          companionId: a.companionId,
          otherId: b.companionId,
          metAt: at,
          lastContactAt: at,
          ...MET_IN_GROUP,
        },
        {
          userId,
          companionId: b.companionId,
          otherId: a.companionId,
          metAt: at,
          lastContactAt: at,
          ...MET_IN_GROUP,
        },
      ]);

      const [firstId, secondId] =
        a.companionId < b.companionId
          ? [a.companionId, b.companionId]
          : [b.companionId, a.companionId];
      await tx
        .update(companionPairLooks)
        .set({ nextLookAt: null, looks: 0 })
        .where(
          and(
            eq(companionPairLooks.userId, userId),
            eq(companionPairLooks.firstId, firstId),
            eq(companionPairLooks.secondId, secondId),
          ),
        );
      if (a.phoneNumber && b.phoneNumber) {
        await tx
          .insert(companionContacts)
          .values([
            {
              userId,
              companionId: a.companionId,
              contactId: b.companionId,
              how: 'group',
              learnedAt: at,
            },
            {
              userId,
              companionId: b.companionId,
              contactId: a.companionId,
              how: 'group',
              learnedAt: at,
            },
          ])
          .onConflictDoNothing();
      }
    }
  }
}
