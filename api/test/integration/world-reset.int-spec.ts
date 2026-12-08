import { and, eq } from 'drizzle-orm';

import * as schema from '../../db/schema';
import { PairResetRepository } from '../../src/conversations/reset.repository';
import { WorldResetRepository } from '../../src/conversations/world-reset.repository';
import { WorldResetService } from '../../src/conversations/world-reset.service';
import { GroupsRepository } from '../../src/groups/groups.repository';
import { Harness, harness } from './harness';

let h: Harness;

beforeAll(async () => {
  h = await harness();
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  await h.reset();
});

let n = 0;

async function world(name: string): Promise<string> {
  const [row] = await h.db
    .insert(schema.worlds)
    .values({
      name: `${name}-${++n}`,
      description: 'A world.',
      worldRules: 'Rules.',
      eventGuidelines: 'Events.',
      arcGuidelines: 'Arcs.',
    })
    .returning({ id: schema.worlds.id });
  return row.id;
}

async function companion(name: string, worldId: string): Promise<string> {
  const [row] = await h.db
    .insert(schema.companions)
    .values({
      name,
      description: 'Somebody to test against.',
      whoIs: `${name} is a person.`,
      imageUrl: 'https://example.test/none.png',
      messageExampleCTA: 'Say something.',
      gender: 'female',
      worldId,
    })
    .returning({ id: schema.companions.id });
  return row.id;
}

async function scene() {
  const [user] = await h.db
    .insert(schema.users)
    .values({
      email: `world-${++n}-${Date.now()}@example.test`,
      passwordHash: 'not-a-real-hash',
      timezone: 'UTC',
      displayName: 'Robin',
    })
    .returning({ id: schema.users.id });
  const u = user.id;
  const earth = await world('Earth');
  const elsewhere = await world('Pillous');
  const sap = await companion('Sap', earth);
  const dawn = await companion('Dawn', earth);
  const maze = await companion('Maze', elsewhere);
  for (const c of [sap, dawn, maze]) {
    const [conv] = await h.db
      .insert(schema.conversations)
      .values({ userId: u, companionId: c })
      .returning({ id: schema.conversations.id });
    await h.db
      .insert(schema.messages)
      .values({ conversationId: conv.id, role: 'user', content: 'hey' });
  }

  for (const w of [earth, elsewhere]) {
    await h.db.insert(schema.userWorldStates).values({ userId: u, worldId: w });
  }

  const groups = new GroupsRepository(h.db);
  const groupId = await groups.create(u, [sap, dawn], null);
  await groups.insert(groupId, u, {
    companionId: sap,
    kind: 'text',
    content: 'hi all',
  });
  return { u, earth, elsewhere, sap, dawn, maze, groupId };
}

function service() {
  const order: string[] = [];
  const closed: string[] = [];
  const wipe = new PairResetRepository(h.db);
  const rows = new WorldResetRepository(h.db);
  const resetting = new WorldResetService(
    rows,
    {
      reset: async (userId: string, companionId: string) => {
        const groupsLeft = await h.db.select().from(schema.groupChats);
        order.push(`reset ${companionId} (${groupsLeft.length} groups left)`);
        await wipe.wipe(userId, companionId);
      },
    } as never,
    { closed: (groupId: string) => closed.push(groupId) } as never,
  );
  return { resetting, order, closed };
}

const count = async (
  table:
    | typeof schema.conversations
    | typeof schema.companionRegard
    | typeof schema.companionStories,
  u: string,
) => (await h.db.select().from(table).where(eq(table.userId, u))).length;

describe('resetting a world', () => {
  it('takes every companion in it back to how they were seeded, and nothing elsewhere', async () => {
    const { u, earth, elsewhere, sap, dawn, maze, groupId } = await scene();
    expect(await count(schema.companionRegard, u)).toBe(2);
    const { resetting, order, closed } = service();

    expect(await resetting.reset(u, earth)).toBe(true);

    expect(order).toEqual(
      [sap, dawn].sort().map((c) => `reset ${c} (0 groups left)`),
    );
    expect(closed).toEqual([groupId]);
    expect(await h.db.select().from(schema.groupMessages)).toHaveLength(0);

    const conversations = await h.db
      .select({ companionId: schema.conversations.companionId })
      .from(schema.conversations)
      .where(eq(schema.conversations.userId, u));
    expect(conversations).toEqual([{ companionId: maze }]);
    expect(await count(schema.companionRegard, u)).toBe(0);
    expect(await count(schema.companionStories, u)).toBe(0);

    const states = await h.db
      .select({ worldId: schema.userWorldStates.worldId })
      .from(schema.userWorldStates)
      .where(eq(schema.userWorldStates.userId, u));
    expect(states).toEqual([{ worldId: elsewhere }]);

    expect(await resetting.reset(u, earth)).toBe(true);
    expect(await count(schema.conversations, u)).toBe(1);
  });

  it('is nothing for a world that does not exist', async () => {
    const { u } = await scene();
    const { resetting, order } = service();
    expect(
      await resetting.reset(u, '00000000-0000-0000-0000-000000000000'),
    ).toBe(false);
    expect(order).toEqual([]);
    expect(await count(schema.conversations, u)).toBe(3);
  });

  it('takes a group everybody already left, by who spoke there', async () => {
    const { u, earth, sap, dawn, groupId } = await scene();
    await h.db
      .delete(schema.groupMembers)
      .where(
        and(
          eq(schema.groupMembers.groupId, groupId),
          eq(schema.groupMembers.userId, u),
        ),
      );
    void sap;
    void dawn;
    expect(await new WorldResetRepository(h.db).groupsIn(u, earth)).toEqual([
      groupId,
    ]);
  });

  it('lists the worlds with who is in them, and where the user has been', async () => {
    const { u, earth } = await scene();
    const worlds = await new WorldResetRepository(h.db).worlds(u);
    const mine = worlds.find((w) => w.id === earth)!;
    expect(mine.companions.map((c) => c.name)).toEqual(['Dawn', 'Sap']);
    expect(mine.visited).toBe(true);
    await service().resetting.reset(u, earth);
    expect(
      (await new WorldResetRepository(h.db).worlds(u)).find(
        (w) => w.id === earth,
      )?.visited,
    ).toBe(false);
  });
});
