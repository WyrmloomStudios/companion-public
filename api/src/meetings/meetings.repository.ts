import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  exists,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { alias } from 'drizzle-orm/pg-core';

import * as schema from '../../db/schema';
import {
  companionContacts,
  companionPairLooks,
  companionPeople,
  companionRegard,
  companionStories,
  companionStoryParticipants,
  companions,
  conversations,
  scheduleProfiles,
  worldLookBudget,
} from '../../db/schema';
import { DB_TOKEN } from '../database/database.tokens';
import { spokeSince } from '../database/message.repository';
import { nameKey } from '../people/people';
import {
  afterCatchUp,
  CatchUpTake,
  catchUpPairs,
  catchUpsDue,
  pairKey,
  pickDue,
  quietBackoff,
} from './catch-up';
import {
  driftedRegard,
  eligiblePairs,
  LOOK_BUDGET_MS,
  MEET_ACTIVE_MS,
  MEET_COOLDOWN_MS,
  Met,
  nextLookAfterNo,
  ordered,
  Party,
  pick,
  Regard,
  RETRY_AFTER_MS,
} from './meetings';

type Tx = Parameters<
  Parameters<NodePgDatabase<typeof schema>['transaction']>[0]
>[0];

export type LookKind = 'meet' | 'catch_up';

export interface Claim {
  userId: string;
  kind: LookKind;

  token: Date;
  first: Party;
  second: Party;

  linked: boolean;
}

export interface MetSide {
  knowsAs: string;
  take: string;
  regard: Regard;
}

export type Committed = 'met' | 'stale';

export interface CaughtUpSide {
  knowsAs: string;
  take: string;
  change: CatchUpTake;
}

export interface Between {
  stories: {
    kind: string;
    happenedAt: Date;
    medium: 'text' | 'in_person' | null;
    summary: string;
  }[];

  regard: Map<
    string,
    { knowsAs: string; regard: Regard; metAt: Date; lastContactAt: Date }
  >;

  groupContact: Date | null;
}

@Injectable()
export class MeetingsRepository {
  constructor(@Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>) {}

  async usersToLook(now: Date): Promise<string[]> {
    const since = new Date(now.getTime() - MEET_ACTIVE_MS);
    const others = alias(companions, 'others');
    const rows = await this.db
      .selectDistinct({ userId: conversations.userId })
      .from(conversations)
      .innerJoin(companions, eq(companions.id, conversations.companionId))
      .where(
        and(
          isNotNull(companions.worldId),
          spokeSince(since),
          exists(
            this.db
              .select({ one: sql`1` })
              .from(others)
              .where(
                and(
                  eq(others.worldId, companions.worldId),
                  ne(others.id, companions.id),
                ),
              ),
          ),
        ),
      );
    return rows.map((r) => r.userId);
  }

  async strangers(
    userId: string,
    now: Date,
  ): Promise<{ companionId: string; placed: boolean; life: string[] }[]> {
    const since = new Date(now.getTime() - MEET_ACTIVE_MS);
    const lately = await this.db
      .selectDistinct({ worldId: companions.worldId })
      .from(conversations)
      .innerJoin(companions, eq(companions.id, conversations.companionId))
      .where(
        and(
          eq(conversations.userId, userId),
          isNotNull(companions.worldId),
          spokeSince(since),
        ),
      );
    const worldIds = lately.flatMap((w) => (w.worldId ? [w.worldId] : []));
    if (!worldIds.length) return [];
    const rows = await this.db
      .select({
        id: companions.id,
        persona: companions.persona,
        profileId: scheduleProfiles.id,
      })
      .from(companions)
      .leftJoin(
        conversations,
        and(
          eq(conversations.companionId, companions.id),
          eq(conversations.userId, userId),
        ),
      )
      .leftJoin(
        scheduleProfiles,
        and(
          eq(scheduleProfiles.companionId, companions.id),
          eq(scheduleProfiles.userId, userId),
        ),
      )
      .where(
        and(
          inArray(companions.worldId, worldIds),
          sql`${conversations.id} is null`,
        ),
      );
    return rows.map((r) => ({
      companionId: r.id,
      placed: r.profileId !== null,
      life: r.persona?.life ?? [],
    }));
  }

  async claim(
    userId: string,
    now: Date,
    random: () => number = Math.random,
  ): Promise<Claim | null> {
    return this.db.transaction(async (tx) => {
      await lockUser(tx, userId);

      const [budget] = await tx
        .select({
          lastLookAt: worldLookBudget.lastLookAt,
          lastKind: worldLookBudget.lastKind,
        })
        .from(worldLookBudget)
        .where(eq(worldLookBudget.userId, userId))
        .limit(1);
      if (
        budget &&
        budget.lastLookAt.getTime() > now.getTime() - LOOK_BUDGET_MS
      ) {
        return null;
      }

      const since = new Date(now.getTime() - MEET_ACTIVE_MS);
      const lately = await tx
        .select({
          companionId: companions.id,
          worldId: companions.worldId,
        })
        .from(conversations)
        .innerJoin(companions, eq(companions.id, conversations.companionId))
        .where(
          and(
            eq(conversations.userId, userId),
            isNotNull(companions.worldId),
            spokeSince(since),
          ),
        );
      if (!lately.length) return null;
      const latelyIds = new Set(lately.map((a) => a.companionId));
      const worldIds = [
        ...new Set(lately.flatMap((a) => (a.worldId ? [a.worldId] : []))),
      ];

      const everyone = await tx
        .select({
          companionId: companions.id,
          name: companions.name,
          worldId: companions.worldId,
          phoneNumber: companions.phoneNumber,
          conversationId: conversations.id,
          conversationCreatedAt: conversations.createdAt,
          profileId: scheduleProfiles.id,
          profileCreatedAt: scheduleProfiles.createdAt,
        })
        .from(companions)
        .leftJoin(
          conversations,
          and(
            eq(conversations.companionId, companions.id),
            eq(conversations.userId, userId),
          ),
        )
        .leftJoin(
          scheduleProfiles,
          and(
            eq(scheduleProfiles.companionId, companions.id),
            eq(scheduleProfiles.userId, userId),
          ),
        )
        .where(inArray(companions.worldId, worldIds));
      const parties: Party[] = everyone.flatMap((c): Party[] => {
        if (!c.profileId) return [];
        const base = {
          companionId: c.companionId,
          name: c.name,
          worldId: c.worldId as string,
          hasNumber: c.phoneNumber !== null,
          lately: latelyIds.has(c.companionId),
        };
        if (c.conversationId) {
          return [
            {
              ...base,
              conversationId: c.conversationId,
              profileId: null,

              began: c.conversationCreatedAt ?? new Date(0),
            },
          ];
        }
        if (c.profileCreatedAt) {
          return [
            {
              ...base,
              conversationId: null,
              profileId: c.profileId,
              began: c.profileCreatedAt,
            },
          ];
        }
        return [];
      });
      if (parties.length < 2) return null;

      const ids = parties.map((a) => a.companionId);
      const [met, looks, names] = await Promise.all([
        tx
          .select({
            companionId: companionRegard.companionId,
            otherId: companionRegard.otherId,
            metAt: companionRegard.metAt,
            lastContactAt: companionRegard.lastContactAt,
            closeness: companionRegard.closeness,
            trust: companionRegard.trust,
            tension: companionRegard.tension,
          })
          .from(companionRegard)
          .where(eq(companionRegard.userId, userId)),
        tx
          .select({
            firstId: companionPairLooks.firstId,
            secondId: companionPairLooks.secondId,
            nextLookAt: companionPairLooks.nextLookAt,
            lastLookedAt: companionPairLooks.lastLookedAt,
          })
          .from(companionPairLooks)
          .where(eq(companionPairLooks.userId, userId)),
        tx
          .select({
            companionId: companionPeople.companionId,
            nameKey: companionPeople.nameKey,
          })
          .from(companionPeople)
          .where(
            and(
              eq(companionPeople.userId, userId),
              inArray(companionPeople.companionId, ids),
            ),
          ),
      ]);

      const contacts = await tx
        .select({
          companionId: companionContacts.companionId,
          contactId: companionContacts.contactId,
        })
        .from(companionContacts)
        .where(eq(companionContacts.userId, userId));
      const linked = new Set(
        contacts.map((c) => ordered(c.companionId, c.contactId).join(':')),
      );
      const eligible = eligiblePairs({
        parties,
        met,
        looks,
        names,
        now,
      });
      const due = catchUpsDue({
        pairs: catchUpPairs(parties, now),
        knowing: met.map((m) => ({
          ...m,
          lastContactAt: m.lastContactAt ?? m.metAt,
        })),
        groupContact: met.length
          ? await groupContact(tx, userId)
          : new Map<string, Date>(),
        waitUntil: new Map(
          looks.map((l) => [`${l.firstId}:${l.secondId}`, l.nextLookAt]),
        ),
        lastLooked: new Map(
          looks.map((l) => [`${l.firstId}:${l.secondId}`, l.lastLookedAt]),
        ),
        now,
      });

      const kind: LookKind | null =
        eligible.length && due.length
          ? budget?.lastKind === 'catch_up'
            ? 'meet'
            : 'catch_up'
          : due.length
            ? 'catch_up'
            : eligible.length
              ? 'meet'
              : null;
      if (!kind) return null;

      let chosen: [Party, Party] | null;
      if (kind === 'meet') {
        const withNumber = eligible.filter(([f, s]) =>
          linked.has(ordered(f.companionId, s.companionId).join(':')),
        );

        chosen = pick(
          withNumber.length && random() < 0.6 ? withNumber : eligible,
          random,
        );
      } else {
        chosen = pickDue(due, random);
      }
      if (!chosen) return null;
      const [first, second] = chosen;

      if (!(await fence(tx, [first, second]))) return null;

      await tx
        .insert(worldLookBudget)
        .values({ userId, lastLookAt: now, lastKind: kind })
        .onConflictDoUpdate({
          target: worldLookBudget.userId,
          set: { lastLookAt: now, lastKind: kind },
        });
      const retry = new Date(now.getTime() + RETRY_AFTER_MS);
      await tx
        .insert(companionPairLooks)
        .values({
          userId,
          firstId: first.companionId,
          secondId: second.companionId,
          lastLookedAt: now,
          nextLookAt: retry,
        })
        .onConflictDoUpdate({
          target: [
            companionPairLooks.userId,
            companionPairLooks.firstId,
            companionPairLooks.secondId,
          ],
          set: { lastLookedAt: now, nextLookAt: retry, answeredAt: null },
        });

      return {
        userId,
        kind,
        token: now,
        first,
        second,
        linked: linked.has(
          ordered(first.companionId, second.companionId).join(':'),
        ),
      };
    });
  }

  async saidNo(claim: Claim, now: Date): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      await lockUser(tx, claim.userId);
      const [row] = await tx
        .select({
          looks: companionPairLooks.looks,
          quiet: companionPairLooks.quiet,
        })
        .from(companionPairLooks)
        .where(owned(claim))
        .for('update');
      if (!row) return false;
      if (claim.kind === 'catch_up') {
        const quiet = row.quiet + 1;
        await tx
          .update(companionPairLooks)
          .set({
            quiet,
            nextLookAt: new Date(now.getTime() + quietBackoff(quiet)),
            answeredAt: now,
          })
          .where(owned(claim));
        return true;
      }
      const looks = row.looks + 1;
      await tx
        .update(companionPairLooks)
        .set({
          looks,
          nextLookAt: nextLookAfterNo(looks, now),
          answeredAt: now,
        })
        .where(owned(claim));
      return true;
    });
  }

  async commit(
    claim: Claim,
    meeting: {
      happenedAt: Date;
      summary: string;
      first: MetSide;
      second: MetSide;

      swapNumbers?: boolean;
    },
    now: Date,
  ): Promise<Committed> {
    const { first, second } = claim;
    return this.db.transaction(async (tx) => {
      await lockUser(tx, claim.userId);
      if (!(await fence(tx, [first, second]))) return 'stale';

      const [mine] = await tx
        .select({ firstId: companionPairLooks.firstId })
        .from(companionPairLooks)
        .where(owned(claim))
        .for('update');
      if (!mine) return 'stale';

      const both = [first.companionId, second.companionId];
      const cooldown = new Date(now.getTime() - MEET_COOLDOWN_MS);
      const [clash] = await tx
        .select({ id: companionRegard.id })
        .from(companionRegard)
        .where(
          and(
            eq(companionRegard.userId, claim.userId),
            or(
              and(
                inArray(companionRegard.companionId, both),
                inArray(companionRegard.otherId, both),
              ),
              and(
                inArray(companionRegard.companionId, both),
                gt(companionRegard.metAt, cooldown),
              ),
            ),
          ),
        )
        .limit(1);
      if (clash) return 'stale';

      const [namesake] = await tx
        .select({ id: companionPeople.id })
        .from(companionPeople)
        .where(
          and(
            eq(companionPeople.userId, claim.userId),
            or(
              and(
                eq(companionPeople.companionId, first.companionId),
                eq(companionPeople.nameKey, nameKey(second.name)),
              ),
              and(
                eq(companionPeople.companionId, second.companionId),
                eq(companionPeople.nameKey, nameKey(first.name)),
              ),
            ),
          ),
        )
        .limit(1);
      if (namesake) return 'stale';

      const [story] = await tx
        .insert(companionStories)
        .values({
          userId: claim.userId,
          kind: 'met',
          happenedAt: meeting.happenedAt,
          summary: meeting.summary,
        })
        .returning({ id: companionStories.id });

      await tx.insert(companionStoryParticipants).values([
        {
          storyId: story.id,
          userId: claim.userId,
          companionId: first.companionId,
          take: meeting.first.take,
        },
        {
          storyId: story.id,
          userId: claim.userId,
          companionId: second.companionId,
          take: meeting.second.take,
        },
      ]);

      await tx.insert(companionRegard).values([
        {
          userId: claim.userId,
          companionId: first.companionId,
          otherId: second.companionId,
          knowsAs: meeting.first.knowsAs,
          ...meeting.first.regard,
          metAt: meeting.happenedAt,
          lastContactAt: meeting.happenedAt,
        },
        {
          userId: claim.userId,
          companionId: second.companionId,
          otherId: first.companionId,
          knowsAs: meeting.second.knowsAs,
          ...meeting.second.regard,
          metAt: meeting.happenedAt,
          lastContactAt: meeting.happenedAt,
        },
      ]);

      if (meeting.swapNumbers && first.hasNumber && second.hasNumber) {
        await tx
          .insert(companionContacts)
          .values([
            {
              userId: claim.userId,
              companionId: first.companionId,
              contactId: second.companionId,
              how: 'swapped',
              learnedAt: meeting.happenedAt,
            },
            {
              userId: claim.userId,
              companionId: second.companionId,
              contactId: first.companionId,
              how: 'swapped',
              learnedAt: meeting.happenedAt,
            },
          ])
          .onConflictDoNothing();
      }

      await tx
        .update(companionPairLooks)
        .set({ nextLookAt: null, answeredAt: now })
        .where(owned(claim));
      return 'met';
    });
  }

  async commitCatchUp(
    claim: Claim,
    catchUp: {
      happenedAt: Date;
      summary: string;
      medium: 'text' | 'in_person';
      first: CaughtUpSide;
      second: CaughtUpSide;
      swapNumbers?: boolean;
    },
    now: Date,
  ): Promise<Committed> {
    const { first, second } = claim;
    return this.db.transaction(async (tx) => {
      await lockUser(tx, claim.userId);
      if (!(await fence(tx, [first, second]))) return 'stale';

      const [mine] = await tx
        .select({ firstId: companionPairLooks.firstId })
        .from(companionPairLooks)
        .where(owned(claim))
        .for('update');
      if (!mine) return 'stale';

      const both = [first.companionId, second.companionId];
      const rows = await tx
        .select()
        .from(companionRegard)
        .where(
          and(
            eq(companionRegard.userId, claim.userId),
            inArray(companionRegard.companionId, both),
            inArray(companionRegard.otherId, both),
          ),
        )
        .orderBy(asc(companionRegard.id))
        .for('update');
      if (rows.length !== 2) return 'stale';

      const [story] = await tx
        .insert(companionStories)
        .values({
          userId: claim.userId,
          kind: 'caught_up',
          happenedAt: catchUp.happenedAt,
          summary: catchUp.summary,
          medium: catchUp.medium,
        })
        .returning({ id: companionStories.id });
      await tx.insert(companionStoryParticipants).values([
        {
          storyId: story.id,
          userId: claim.userId,
          companionId: first.companionId,
          take: catchUp.first.take,
        },
        {
          storyId: story.id,
          userId: claim.userId,
          companionId: second.companionId,
          take: catchUp.second.take,
        },
      ]);

      const talked =
        (await groupContact(tx, claim.userId)).get(
          pairKey(first.companionId, second.companionId),
        ) ?? null;
      for (const row of rows) {
        const side =
          row.companionId === first.companionId
            ? catchUp.first
            : catchUp.second;
        const last = new Date(
          Math.max(
            (row.lastContactAt ?? row.metAt).getTime(),
            talked?.getTime() ?? 0,
          ),
        );
        const then = driftedRegard(
          {
            closeness: row.closeness,
            trust: row.trust,
            tension: row.tension,
          },
          last,
          catchUp.happenedAt,
        );
        await tx
          .update(companionRegard)
          .set({
            ...afterCatchUp(then, side.change),
            knowsAs: side.knowsAs,
            lastContactAt: new Date(
              Math.max(last.getTime(), catchUp.happenedAt.getTime()),
            ),
            updatedAt: now,
          })
          .where(eq(companionRegard.id, row.id));
      }

      if (catchUp.swapNumbers && first.hasNumber && second.hasNumber) {
        await tx
          .insert(companionContacts)
          .values([
            {
              userId: claim.userId,
              companionId: first.companionId,
              contactId: second.companionId,
              how: 'swapped',
              learnedAt: catchUp.happenedAt,
            },
            {
              userId: claim.userId,
              companionId: second.companionId,
              contactId: first.companionId,
              how: 'swapped',
              learnedAt: catchUp.happenedAt,
            },
          ])
          .onConflictDoNothing();
      }

      await tx
        .update(companionPairLooks)
        .set({ nextLookAt: null, quiet: 0, answeredAt: now })
        .where(owned(claim));
      return 'met';
    });
  }

  async between(
    userId: string,
    a: string,
    b: string,
    recent: number,
  ): Promise<Between> {
    const pa = alias(companionStoryParticipants, 'pa');
    const pb = alias(companionStoryParticipants, 'pb');
    const [stories, regard, talked] = await Promise.all([
      this.db
        .select({
          kind: companionStories.kind,
          happenedAt: companionStories.happenedAt,
          medium: companionStories.medium,
          summary: companionStories.summary,
        })
        .from(companionStories)
        .innerJoin(
          pa,
          and(eq(pa.storyId, companionStories.id), eq(pa.companionId, a)),
        )
        .innerJoin(
          pb,
          and(eq(pb.storyId, companionStories.id), eq(pb.companionId, b)),
        )
        .where(eq(companionStories.userId, userId))
        .orderBy(asc(companionStories.happenedAt)),
      this.db
        .select()
        .from(companionRegard)
        .where(
          and(
            eq(companionRegard.userId, userId),
            inArray(companionRegard.companionId, [a, b]),
            inArray(companionRegard.otherId, [a, b]),
          ),
        ),
      groupContact(this.db, userId),
    ]);
    const kept = stories.map((s) => ({
      ...s,
      medium:
        s.medium === 'text'
          ? ('text' as const)
          : s.medium === 'in_person'
            ? ('in_person' as const)
            : null,
    }));
    return {
      stories:
        kept.length > recent + 1 ? [kept[0], ...kept.slice(-recent)] : kept,
      regard: new Map(
        regard.map((r) => [
          r.companionId,
          {
            knowsAs: r.knowsAs,
            regard: {
              closeness: r.closeness,
              trust: r.trust,
              tension: r.tension,
            },
            metAt: r.metAt,
            lastContactAt: r.lastContactAt ?? r.metAt,
          },
        ]),
      ),
      groupContact: talked.get(pairKey(a, b)) ?? null,
    };
  }

  async knownNames(userId: string, companionId: string): Promise<string[]> {
    const rows = await this.db
      .selectDistinct({ name: companions.name })
      .from(companions)
      .where(
        or(
          exists(
            this.db
              .select({ one: sql`1` })
              .from(companionRegard)
              .where(
                and(
                  eq(companionRegard.userId, userId),
                  eq(companionRegard.companionId, companionId),
                  eq(companionRegard.otherId, companions.id),
                ),
              ),
          ),
          exists(
            this.db
              .select({ one: sql`1` })
              .from(companionContacts)
              .where(
                and(
                  eq(companionContacts.userId, userId),
                  eq(companionContacts.companionId, companionId),
                  eq(companionContacts.contactId, companions.id),
                ),
              ),
          ),
        ),
      );
    return rows.map((r) => r.name);
  }

  async metBy(userId: string, companionId: string): Promise<Met[]> {
    const other = alias(companions, 'other');
    const mine = alias(companionStoryParticipants, 'mine');
    const theirs = alias(companionStoryParticipants, 'theirs');
    const rows = await this.db
      .select({
        id: other.id,
        name: other.name,
        knowsAs: companionRegard.knowsAs,
        lastContactAt: companionRegard.lastContactAt,
        closeness: companionRegard.closeness,
        trust: companionRegard.trust,
        tension: companionRegard.tension,
        metAt: companionRegard.metAt,
        summary: companionStories.summary,
        take: mine.take,
      })
      .from(companionRegard)
      .innerJoin(other, eq(other.id, companionRegard.otherId))
      .innerJoin(
        mine,
        and(
          eq(mine.userId, companionRegard.userId),
          eq(mine.companionId, companionRegard.companionId),
        ),
      )
      .innerJoin(
        companionStories,
        and(
          eq(companionStories.id, mine.storyId),
          eq(companionStories.kind, 'met'),
        ),
      )
      .innerJoin(
        theirs,
        and(
          eq(theirs.storyId, companionStories.id),
          eq(theirs.companionId, companionRegard.otherId),
        ),
      )
      .where(
        and(
          eq(companionRegard.userId, userId),
          eq(companionRegard.companionId, companionId),
        ),
      );
    if (!rows.length) return [];

    const caughtQuery = this.db
      .selectDistinctOn([theirs.companionId], {
        otherId: theirs.companionId,
        at: companionStories.happenedAt,
        medium: companionStories.medium,
        summary: companionStories.summary,
        take: mine.take,
      })
      .from(mine)
      .innerJoin(
        companionStories,
        and(
          eq(companionStories.id, mine.storyId),
          eq(companionStories.kind, 'caught_up'),
        ),
      )
      .innerJoin(
        theirs,
        and(
          eq(theirs.storyId, companionStories.id),
          ne(theirs.companionId, companionId),
        ),
      )
      .where(and(eq(mine.userId, userId), eq(mine.companionId, companionId)))
      .orderBy(theirs.companionId, desc(companionStories.happenedAt));
    const [caught, talked] = await Promise.all([
      caughtQuery,
      groupContact(this.db, userId, { companionId }),
    ]);
    const latest = new Map(caught.map((c) => [c.otherId, c]));

    return rows.map((r) => {
      const lately = latest.get(r.id);
      const inGroup = talked.get(pairKey(companionId, r.id));
      const last = Math.max(
        (r.lastContactAt ?? r.metAt).getTime(),
        inGroup?.getTime() ?? 0,
      );
      return {
        id: r.id,
        name: r.name,
        knowsAs: r.knowsAs,
        regard: { closeness: r.closeness, trust: r.trust, tension: r.tension },
        metAt: r.metAt,
        summary: r.summary,
        take: r.take,
        lastContactAt: new Date(last),
        ...(lately
          ? {
              lately: {
                at: lately.at,
                medium: lately.medium === 'text' ? 'text' : 'in_person',
                summary: lately.summary,
                take: lately.take,
              },
            }
          : {}),
      } satisfies Met;
    });
  }

  async numbersBetween(
    userId: string,
    a: Party,
    b: Party,
  ): Promise<
    { holder: string; whose: string; how: 'given' | 'swapped' | 'group' }[]
  > {
    const rows = await this.db
      .select({
        companionId: companionContacts.companionId,
        how: companionContacts.how,
      })
      .from(companionContacts)
      .where(
        and(
          eq(companionContacts.userId, userId),
          or(
            and(
              eq(companionContacts.companionId, a.companionId),
              eq(companionContacts.contactId, b.companionId),
            ),
            and(
              eq(companionContacts.companionId, b.companionId),
              eq(companionContacts.contactId, a.companionId),
            ),
          ),
        ),
      );
    return rows.map((r) => {
      const holder = r.companionId === a.companionId ? a : b;
      const whose = holder === a ? b : a;
      return {
        holder: holder.name,
        whose: whose.name,
        how: r.how === 'swapped' || r.how === 'group' ? r.how : 'given',
      };
    });
  }

  async storiesBetween(
    userId: string,
    companionId: string,
    from: Date,
    to: Date,
  ): Promise<Date[]> {
    const rows = await this.db
      .select({ happenedAt: companionStories.happenedAt })
      .from(companionStories)
      .innerJoin(
        companionStoryParticipants,
        eq(companionStoryParticipants.storyId, companionStories.id),
      )
      .where(
        and(
          eq(companionStoryParticipants.userId, userId),
          eq(companionStoryParticipants.companionId, companionId),
          gte(companionStories.happenedAt, from),
          lt(companionStories.happenedAt, to),

          or(
            isNull(companionStories.medium),
            ne(companionStories.medium, 'text'),
          ),
        ),
      );
    return rows.map((r) => r.happenedAt);
  }
}

async function lockUser(tx: Tx, userId: string): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${'world-look:' + userId}, 0))`,
  );
}

async function fence(tx: Tx, sides: readonly Party[]): Promise<boolean> {
  const talks = sides.flatMap((s) =>
    s.conversationId ? [s.conversationId] : [],
  );
  const weeks = sides.flatMap((s) =>
    !s.conversationId && s.profileId ? [s.profileId] : [],
  );
  if (talks.length + weeks.length !== sides.length) return false;
  const talking = talks.length
    ? await tx
        .select({ id: conversations.id })
        .from(conversations)
        .where(inArray(conversations.id, talks.sort()))
        .orderBy(conversations.id)
        .for('share')
    : [];
  const placed = weeks.length
    ? await tx
        .select({ id: scheduleProfiles.id })
        .from(scheduleProfiles)
        .where(inArray(scheduleProfiles.id, weeks.sort()))
        .orderBy(scheduleProfiles.id)
        .for('share')
    : [];
  return talking.length === talks.length && placed.length === weeks.length;
}

function owned(claim: Claim) {
  const [firstId, secondId] = ordered(
    claim.first.companionId,
    claim.second.companionId,
  );
  return and(
    eq(companionPairLooks.userId, claim.userId),
    eq(companionPairLooks.firstId, firstId),
    eq(companionPairLooks.secondId, secondId),
    eq(companionPairLooks.lastLookedAt, claim.token),

    isNull(companionPairLooks.answeredAt),
  );
}

export async function groupContact(
  db: Tx | NodePgDatabase<typeof schema>,
  userId: string,
  only: { companionId?: string; groupId?: string } = {},
): Promise<Map<string, Date>> {
  const { rows } = await db.execute<{
    a: string;
    b: string;
    at: Date | string;
  }>(sql`
    with mine as (
      select gm.group_id, gm.companion_id, gm.joined_seq
      from group_members gm
      where gm.user_id = ${userId}
      ${only.groupId ? sql`and gm.group_id = ${only.groupId}` : sql``}
    ),
    pairs as (
      select x.group_id, x.companion_id as a, y.companion_id as b,
        greatest(x.joined_seq, y.joined_seq) as since
      from mine x
      join mine y on y.group_id = x.group_id
        and x.companion_id::text < y.companion_id::text
      ${only.companionId ? sql`where x.companion_id = ${only.companionId} or y.companion_id = ${only.companionId}` : sql``}
    ),
    spoke as (
      select p.a, p.b,
        (select max(m.created_at) from group_messages m
          where m.group_id = p.group_id and m.companion_id = p.a
            and m.kind = 'text' and m.seq > p.since) as at_a,
        (select max(m.created_at) from group_messages m
          where m.group_id = p.group_id and m.companion_id = p.b
            and m.kind = 'text' and m.seq > p.since) as at_b
      from pairs p
    )
    select a::text as a, b::text as b, max(least(at_a, at_b)) as at
    from spoke
    where at_a is not null and at_b is not null
    group by a, b
  `);
  return new Map(rows.map((r) => [pairKey(r.a, r.b), new Date(r.at)]));
}
