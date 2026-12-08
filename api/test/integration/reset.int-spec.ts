import { and, count, eq, isNull } from 'drizzle-orm';

import * as schema from '../../db/schema';
import {
  PairResetRepository,
  RESET_TABLES,
} from '../../src/conversations/reset.repository';
import { DrivesRepository } from '../../src/drives/drives.repository';
import { EmotionService } from '../../src/emotion/emotion.service';
import { ImagesRepository } from '../../src/images/images.repository';
import { Harness, harness } from './harness';

let h: Harness;
let repo: PairResetRepository;
let userId: string;
let companionId: string;
let worldId: string;

beforeAll(async () => {
  h = await harness();
  repo = new PairResetRepository(h.db);
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  await h.reset();
  ({ userId, companionId } = await h.somebody());
  const [companion] = await h.db
    .select({ worldId: schema.companions.worldId })
    .from(schema.companions)
    .where(eq(schema.companions.id, companionId));
  worldId = companion.worldId as string;
});

function emotion(): EmotionService {
  const stub = {} as never;
  return new EmotionService(
    h.db,
    stub,
    stub,
    stub,
    { markFelt: () => Promise.resolve() } as never,
    { markFelt: () => Promise.resolve() } as never,
    new DrivesRepository(h.db),
  );
}

async function relationship(user: string, companion: string) {
  const [conversation] = await h.db
    .insert(schema.conversations)
    .values({ userId: user, companionId: companion })
    .returning({ id: schema.conversations.id });

  const picture = (file: string) => ({
    url: `https://cdn.example/uploads/2026/10/${file}`,
    name: file,
    size: 3,
    isImage: true,
    isVideo: false,
  });
  const [origin, accept] = await h.db
    .insert(schema.messages)
    .values([
      {
        conversationId: conversation.id,
        role: 'user',
        content: 'look at this',

        attachments: [picture('a.jpg'), picture(`${user}.jpg`)],
      },
      { conversationId: conversation.id, role: 'assistant', content: 'oh' },
    ])
    .returning({ id: schema.messages.id });

  await h.db.insert(schema.expectations).values({
    userId: user,
    companionId: companion,
    responsibleActor: 'user',
    proposedBy: 'companion',
    terms: {
      version: 1,
      action: 'cook dinner',
      responsibleActor: 'user',
      conditions: [
        {
          id: 'dinner',
          kind: 'reported',
          what: 'dinner is cooked',
          when: { kind: 'open' },
        },
      ],
    },
    version: 1,
    basis: 'committed',
    weight: 0.4,
    originatedInMessageId: origin.id,
    acceptedInMessageId: accept.id,
    acceptedVersion: 1,
  });

  await (
    emotion() as unknown as {
      loadOrInitRow(u: string, c: string): Promise<unknown>;
    }
  ).loadOrInitRow(user, companion);

  await h.db.insert(schema.lifeArcs).values({
    companionId: companion,
    userId: user,
    title: 'Their thing',
    description: 'Something between them.',
    emotionalWeight: 3,
  });

  await h.db
    .insert(schema.userWorldStates)
    .values({ userId: user, worldId })
    .onConflictDoNothing();
  const [data] = await h.db
    .insert(schema.companionWorldData)
    .values({
      userId: user,
      companionId: companion,
      worldId,
      relationshipWithUser: 'close_friend',
    })
    .returning({ id: schema.companionWorldData.id });
  await h.db.insert(schema.userCompanionWorldState).values({
    userId: user,
    companionId: companion,
    worldId,
    worldDataId: data.id,
  });

  const [profile] = await h.db
    .insert(schema.scheduleProfiles)
    .values({ userId: user, companionId: companion, timezone: 'UTC' })
    .returning({ id: schema.scheduleProfiles.id });
  await h.db.insert(schema.scheduleTimeBlocks).values({
    profileId: profile.id,
    dayOfWeek: 'MONDAY',
    startTime: '09:00',
    endTime: '17:00',
    activity: 'work',
    energyLevel: 3,
    adherence: 0.9,
  });

  return conversation.id;
}

async function rowsFor(
  table: (typeof RESET_TABLES)[number],
  user: string,
  companion: string,
): Promise<number> {
  const [row] = await h.db
    .select({ n: count() })
    .from(table.table)
    .where(and(eq(table.userId, user), eq(table.companionId, companion)));
  return Number(row.n);
}

describe('resetting a pair', () => {
  it('removes every pair row, and what cascades from the conversation, and nothing that should stay', async () => {
    const conversationId = await relationship(userId, companionId);
    await h.db.insert(schema.lifeArcs).values({
      companionId,
      scope: 'GLOBAL',
      title: 'Her own thing',
      description: 'Nothing to do with anybody.',
      emotionalWeight: 2,
    });

    const uploads = await repo.uploadUrls(userId, companionId);
    expect([...uploads].sort()).toEqual(
      [
        'https://cdn.example/uploads/2026/10/a.jpg',
        `https://cdn.example/uploads/2026/10/${userId}.jpg`,
      ].sort(),
    );

    const removed = await repo.wipe(userId, companionId);
    const byTable = Object.fromEntries(removed.map((r) => [r.table, r.rows]));
    expect(byTable.conversations).toBe(1);
    expect(byTable.expectations).toBe(1);
    expect(byTable.emotional_state).toBe(1);
    expect(byTable.life_arcs).toBe(1);
    expect(byTable.user_companion_world_state).toBe(1);
    expect(byTable.companion_world_data).toBe(1);

    expect(byTable.user_world_states).toBe(1);

    for (const table of RESET_TABLES) {
      expect([table.table, await rowsFor(table, userId, companionId)]).toEqual([
        table.table,
        0,
      ]);
    }

    const [messages] = await h.db
      .select({ n: count() })
      .from(schema.messages)
      .where(eq(schema.messages.conversationId, conversationId));
    expect(Number(messages.n)).toBe(0);

    const globalArcs = await h.db
      .select()
      .from(schema.lifeArcs)
      .where(
        and(
          eq(schema.lifeArcs.companionId, companionId),
          isNull(schema.lifeArcs.userId),
        ),
      );
    expect(globalArcs.map((a) => a.title)).toEqual(['Her own thing']);

    const blocks = await h.db
      .select({ n: count() })
      .from(schema.scheduleTimeBlocks)
      .innerJoin(
        schema.scheduleProfiles,
        eq(schema.scheduleTimeBlocks.profileId, schema.scheduleProfiles.id),
      )
      .where(eq(schema.scheduleProfiles.userId, userId));
    expect(Number(blocks[0].n)).toBe(0);
    const worldStates = await h.db
      .select()
      .from(schema.userWorldStates)
      .where(eq(schema.userWorldStates.userId, userId));
    expect(worldStates).toHaveLength(0);
  });

  it('keeps the world membership while another companion of theirs is still in it', async () => {
    await relationship(userId, companionId);
    const [second] = await h.db
      .insert(schema.companions)
      .values({
        name: `Second-${Date.now()}`,
        description: 'Somebody else in the same world.',
        whoIs: 'A person.',
        worldId,
        imageUrl: 'https://example.test/none.png',
        messageExampleCTA: 'Say something.',
        gender: 'male',
      })
      .returning({ id: schema.companions.id });
    await h.db.insert(schema.companionWorldData).values({
      userId,
      companionId: second.id,
      worldId,
    });

    const removed = await repo.wipe(userId, companionId);
    const byTable = Object.fromEntries(removed.map((r) => [r.table, r.rows]));
    expect(byTable.companion_world_data).toBe(1);
    expect(byTable.user_world_states).toBe(0);

    const worldStates = await h.db
      .select()
      .from(schema.userWorldStates)
      .where(eq(schema.userWorldStates.userId, userId));
    expect(worldStates).toHaveLength(1);
    const theirs = await h.db
      .select({ companionId: schema.companionWorldData.companionId })
      .from(schema.companionWorldData)
      .where(eq(schema.companionWorldData.userId, userId));
    expect(theirs.map((r) => r.companionId)).toEqual([second.id]);
  });

  it('leaves another user with the same companion exactly as they were, and an upload they share', async () => {
    await relationship(userId, companionId);
    const [other] = await h.db
      .insert(schema.users)
      .values({
        email: `other-${Date.now()}@example.test`,
        passwordHash: 'not-a-real-hash',
      })
      .returning({ id: schema.users.id });
    await relationship(other.id, companionId);

    expect(await repo.uploadUrls(userId, companionId)).toEqual([
      `https://cdn.example/uploads/2026/10/${userId}.jpg`,
    ]);

    const before = await Promise.all(
      RESET_TABLES.map((t) => rowsFor(t, other.id, companionId)),
    );
    expect(before.some((n) => n > 0)).toBe(true);

    await repo.wipe(userId, companionId);

    const after = await Promise.all(
      RESET_TABLES.map((t) => rowsFor(t, other.id, companionId)),
    );
    expect(after).toEqual(before);

    const otherWorld = await h.db
      .select()
      .from(schema.userWorldStates)
      .where(eq(schema.userWorldStates.userId, other.id));
    expect(otherWorld).toHaveLength(1);
  });

  it("keeps the pictures she sent into a group chat, and lets the pair's go", async () => {
    const [group] = await h.db
      .insert(schema.groupChats)
      .values({ userId })
      .returning({ id: schema.groupChats.id });
    const picture = (path: string, groupId: string | null) => ({
      userId,
      companionId,
      conversationId: null,
      groupId,
      path,
      prompt: 'p',
      description: 'd',
      seed: '1',
    });
    await h.db
      .insert(schema.companionImages)
      .values([picture('pair.png', null), picture('room.png', group.id)]);
    const images = new ImagesRepository(h.db);
    expect(await images.pathsFor(userId, companionId)).toEqual(['pair.png']);
    expect(await images.pathsInGroup(group.id)).toEqual(['room.png']);

    await repo.wipe(userId, companionId);

    const left = await h.db
      .select({ path: schema.companionImages.path })
      .from(schema.companionImages);
    expect(left.map((r) => r.path)).toEqual(['room.png']);
  });

  it('is nothing to do twice: a second wipe finds nothing and does not fail', async () => {
    await relationship(userId, companionId);
    await repo.wipe(userId, companionId);
    const again = await repo.wipe(userId, companionId);
    expect(again.every((r) => r.rows === 0)).toBe(true);
    expect(await repo.uploadUrls(userId, companionId)).toEqual([]);
  });
});
