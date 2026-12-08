import { and, eq, sql } from 'drizzle-orm';

import * as schema from '../../db/schema';
import { PairResetRepository } from '../../src/conversations/reset.repository';
import { DEFAULT_EMOTION_CONFIG } from '../../src/emotion/emotion.engine';
import { GroupChatService } from '../../src/groups/group-chat.service';
import { GroupNewsService } from '../../src/groups/group-news.service';
import {
  GroupRefusal,
  GroupsRepository,
  membershipLockKey,
} from '../../src/groups/groups.repository';
import { FACT_LOOKUP_TOOL } from '../../src/chat/conversation.tools';
import { buildSendLinkTool } from '../../src/chat/send-link.tool';
import { SEND_PHOTO_TOOL } from '../../src/chat/send-photo.tool';
import { takingIt } from '../../src/chat/held-photo.told';
import type { MessageAttachment } from '../../src/database/message.repository';
import type { GroupToolContext } from '../../src/groups/group.tools';
import {
  FoundRepository,
  FoundSeed,
  seedAttachment,
} from '../../src/found/found.repository';
import { historyFor } from '../../src/groups/groups';
import { MeetingsRepository } from '../../src/meetings/meetings.repository';
import { Harness, harness } from './harness';

let h: Harness;
let groups: GroupsRepository;

beforeAll(async () => {
  h = await harness();
  groups = new GroupsRepository(h.db);
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  await h.reset();
});

let n = 0;

async function world(): Promise<string> {
  const [row] = await h.db
    .insert(schema.worlds)
    .values({
      name: `World-${++n}`,
      description: 'The ordinary world.',
      worldRules: 'Nothing supernatural.',
      eventGuidelines: 'Everyday life.',
      arcGuidelines: 'Ordinary arcs.',
    })
    .returning({ id: schema.worlds.id });
  return row.id;
}

async function user(displayName: string | null = 'Robin'): Promise<string> {
  const [row] = await h.db
    .insert(schema.users)
    .values({
      email: `groups-${++n}-${Date.now()}@example.test`,
      passwordHash: 'not-a-real-hash',
      timezone: 'UTC',
      displayName,
    })
    .returning({ id: schema.users.id });
  return row.id;
}

async function companion(
  name: string,
  worldId: string,
  phoneNumber: string | null = null,
): Promise<string> {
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
      phoneNumber,
    })
    .returning({ id: schema.companions.id });
  return row.id;
}

async function talksTo(userId: string, companionId: string) {
  await h.db.insert(schema.conversations).values({ userId, companionId });
}

async function knows(userId: string, companionId: string, otherId: string) {
  await h.db.insert(schema.companionRegard).values({
    userId,
    companionId,
    otherId,
    knowsAs: 'a friend from the climbing gym',
    closeness: 0.3,
    trust: 0.2,
    tension: 0,
    metAt: new Date(),
  });
}

async function hasNumber(
  userId: string,
  companionId: string,
  contactId: string,
) {
  await h.db.insert(schema.companionContacts).values({
    userId,
    companionId,
    contactId,
    how: 'given',
    learnedAt: new Date(),
  });
}

async function untilWaiting(): Promise<number> {
  for (let i = 0; i < 100; i++) {
    const { rows } = await h.db.execute<{ n: number }>(
      sql`select count(*)::int as n from pg_locks where locktype = 'advisory' and not granted`,
    );
    if (rows[0].n > 0) return rows[0].n;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return 0;
}

async function landed(
  userId: string,
  groupId: string,
  content: string,
): Promise<void> {
  for (let i = 0; i < 100; i++) {
    const view = await groups.view(userId, groupId);
    if (view?.messages.some((m) => m.content === content)) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`"${content}" never landed in the group`);
}

async function cast() {
  const earth = await world();
  const u = await user();
  const sap = await companion('Sap', earth, '+1 (720) 555-0142');
  const dawn = await companion('Dawn', earth, '+1 (480) 555-0127');
  const blue = await companion('Blue', earth);
  for (const c of [sap, dawn, blue]) await talksTo(u, c);
  return { earth, u, sap, dawn, blue };
}

describe('starting a group', () => {
  it('takes two or three companions the user talks to, all in one world', async () => {
    const { earth, u, sap, dawn, blue } = await cast();
    const fourth = await companion('Ember', earth);
    await talksTo(u, fourth);
    const strangerUser = await companion('Akiko', earth);
    const elsewhere = await companion('Maze', await world());
    await talksTo(u, elsewhere);

    const refused = (ids: string[]) =>
      expect(groups.create(u, ids, null)).rejects.toBeInstanceOf(GroupRefusal);
    await refused([sap]);
    await refused([sap, dawn, blue, fourth]);
    await refused([sap, strangerUser]);
    await refused([sap, elsewhere]);

    const id = await groups.create(u, [sap, dawn, blue], 'The crew');
    const view = await groups.view(u, id);
    expect(view?.title).toBe('The crew');
    expect(view?.readOnly).toBe(false);
    expect(view?.members.map((m) => m.name).sort()).toEqual([
      'Blue',
      'Dawn',
      'Sap',
    ]);

    expect(await groups.view(await user(), id)).toBeNull();
  });

  it('is where companions who never met, meet -- with each other’s numbers', async () => {
    const { u, sap, dawn, blue } = await cast();
    await groups.create(u, [sap, dawn, blue], null);

    const meetings = new MeetingsRepository(h.db);
    const sapMet = await meetings.metBy(u, sap);
    expect(sapMet.map((m) => m.name).sort()).toEqual(['Blue', 'Dawn']);
    expect(sapMet[0].summary).toMatch(/ended up in the same group chat\.$/);

    for (const m of sapMet) {
      expect(m.take).toBe(
        `At first, all you knew of ${m.name} was what they said there.`,
      );
    }

    const contacts = await h.db
      .select()
      .from(schema.companionContacts)
      .where(eq(schema.companionContacts.userId, u));

    expect(contacts).toHaveLength(2);
    expect(contacts.every((c) => c.how === 'group')).toBe(true);

    await groups.create(u, [sap, dawn], null);
    expect(await meetings.metBy(u, sap)).toHaveLength(2);
  });
});

describe('who is in a group', () => {
  it('changes with a line each time, and a group of one goes quiet', async () => {
    const { u, sap, dawn, blue } = await cast();
    const id = await groups.create(u, [sap, dawn], null);

    await groups.addMember(u, id, blue);
    await expect(groups.addMember(u, id, blue)).rejects.toBeInstanceOf(
      GroupRefusal,
    );
    await groups.removeMember(u, id, dawn);
    await groups.removeMember(u, id, blue);

    const view = await groups.view(u, id);
    expect(view?.messages.map((m) => [m.kind, m.content])).toEqual([
      ['system', 'Blue joined'],
      ['system', 'Robin removed Dawn'],
      ['system', 'Robin removed Blue'],
    ]);
    expect(view?.readOnly).toBe(true);
  });

  it('shows faces at their full address, wherever the page is', async () => {
    const { u, sap, dawn } = await cast();

    await h.db
      .update(schema.companions)
      .set({ imageUrl: 'companions/sapcompanion.png' })
      .where(eq(schema.companions.id, sap));
    const before = process.env.ASSET_CDN_BASE;
    process.env.ASSET_CDN_BASE = 'https://cdn.example.test/';
    try {
      const id = await groups.create(u, [sap, dawn], null);
      const line = await groups.insert(id, u, {
        companionId: sap,
        kind: 'text',
        content: 'hey',
      });
      const full = 'https://cdn.example.test/companions/sapcompanion.png';
      expect(line.speaker?.imageUrl).toBe(full);
      const view = await groups.view(u, id);
      expect(view?.members.find((m) => m.companionId === sap)?.imageUrl).toBe(
        full,
      );
      expect(view?.messages[0].speaker?.imageUrl).toBe(full);
      expect(
        (await groups.list(u))[0].members.find((m) => m.companionId === sap)
          ?.imageUrl,
      ).toBe(full);
    } finally {
      if (before === undefined) delete process.env.ASSET_CDN_BASE;
      else process.env.ASSET_CDN_BASE = before;
    }
  });

  it('shows somebody added the line that added them', async () => {
    const { u, sap, dawn, blue } = await cast();
    const id = await groups.create(u, [sap, dawn], null);
    await groups.addMember(u, id, blue);
    const me = (await groups.members(id)).find((m) => m.companionId === blue)!;
    const names = new Map([[sap, 'Sap']]);
    expect(historyFor(await groups.tail(id, 40), me, names, 'Robin')).toEqual([
      { role: 'user', content: '(Blue joined)' },
    ]);
  });

  it('loses a companion who is reset, who leaves a line and her words behind', async () => {
    const { u, sap, dawn, blue } = await cast();
    const id = await groups.create(u, [sap, dawn, blue], null);
    await groups.insert(id, u, {
      companionId: sap,
      kind: 'text',
      content: 'heyy',
    });

    await new PairResetRepository(h.db).wipe(u, sap);

    const view = await groups.view(u, id);
    expect(view?.members.map((m) => m.name).sort()).toEqual(['Blue', 'Dawn']);
    expect(view?.messages.map((m) => m.content)).toEqual(['heyy', 'Sap left']);
    expect(view?.messages[0].speaker?.name).toBe('Sap');
  });
});

describe('a reset and the groups she is in', () => {
  it('takes their locks before it deletes a row of hers', async () => {
    const { u, sap, dawn } = await cast();
    const id = await groups.create(u, [sap, dawn], null);

    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let holding!: () => void;
    const isHeld = new Promise<void>((resolve) => (holding = resolve));
    const add = h.other.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(8202, hashtext(${id}))`,
      );
      holding();
      await held;
    });
    await isHeld;

    const wiping = new PairResetRepository(h.db).wipe(u, sap);
    try {
      let waiting = 0;
      for (let i = 0; i < 100 && !waiting; i++) {
        const { rows } = await h.db.execute<{ n: number }>(
          sql`select count(*)::int as n from pg_locks where locktype = 'advisory' and not granted`,
        );
        waiting = rows[0].n;
        if (!waiting) await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect(waiting).toBe(1);

      const { rows: hers } = await h.db.transaction((tx) =>
        tx.execute(
          sql`select 1 from ${schema.conversations} where ${schema.conversations.userId} = ${u} and ${schema.conversations.companionId} = ${sap} for share nowait`,
        ),
      );
      expect(hers).toHaveLength(1);
    } finally {
      release();
      await add;
      await wiping;
    }
    expect((await groups.members(id)).map((m) => m.name)).toEqual(['Dawn']);
  });
});

describe('companions bringing people in', () => {
  it('offers her only people she knows, in her world, not here and not taken out', async () => {
    const { earth, u, sap, dawn, blue } = await cast();
    const ember = await companion('Ember', earth);
    const maze = await companion('Maze', await world());
    const akiko = await companion('Akiko', earth);
    await knows(u, sap, ember);
    await knows(u, sap, maze);
    await hasNumber(u, sap, blue);
    void akiko;
    const id = await groups.create(u, [sap, dawn], null);

    const names = async (adder: string) =>
      (await groups.addableTo(u, id, adder)).map((k) => k.name);

    expect(await names(sap)).toEqual(['Blue', 'Ember']);

    expect(await names(blue)).toEqual([]);

    await groups.addMember(u, id, blue);
    await groups.removeMember(u, id, blue);
    expect(await names(sap)).toEqual(['Ember']);

    await groups.addByCompanion(u, id, sap, ember);

    expect(await names(sap)).toEqual([]);
  });

  it('adds somebody the user has never talked to, who meets the others there', async () => {
    const { earth, u, sap, dawn } = await cast();
    const ember = await companion('Ember', earth, '+1 (303) 555-0199');
    await knows(u, sap, ember);
    const id = await groups.create(u, [sap, dawn], null);

    await expect(
      groups.addByCompanion(u, id, dawn, ember),
    ).rejects.toBeInstanceOf(GroupRefusal);
    const added = await groups.addByCompanion(u, id, sap, ember);
    expect(added.line.content).toBe('Sap added Ember');

    const members = await groups.members(id);
    const newcomer = members.find((m) => m.companionId === ember)!;
    expect(newcomer).toMatchObject({ addedBy: sap, talking: false });
    expect(members.find((m) => m.companionId === sap)?.talking).toBe(true);

    const theirs = await h.db
      .select()
      .from(schema.conversations)
      .where(
        and(
          eq(schema.conversations.userId, u),
          eq(schema.conversations.companionId, ember),
        ),
      );
    expect(theirs).toHaveLength(0);

    const met = await new MeetingsRepository(h.db).metBy(u, ember);
    expect(met.map((m) => m.name)).toEqual(['Dawn']);

    expect(
      historyFor(await groups.tail(id, 40), newcomer, new Map(), 'Robin'),
    ).toEqual([{ role: 'user', content: '(Sap added Ember)' }]);

    await expect(
      groups.addByCompanion(u, id, sap, ember),
    ).rejects.toBeInstanceOf(GroupRefusal);
  });

  it('reads from the line that added them, whatever was written while the add waited', async () => {
    const { earth, u, sap, dawn } = await cast();
    const ember = await companion('Ember', earth);
    await knows(u, sap, ember);
    const id = await groups.create(u, [sap, dawn], null);

    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let holding!: () => void;
    const isHeld = new Promise<void>((resolve) => (holding = resolve));
    const reset = h.other.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(${membershipLockKey(u, ember)})`,
      );
      holding();
      await held;
    });
    await isHeld;
    const adding = groups.addByCompanion(u, id, sap, ember);
    try {
      expect(await untilWaiting()).toBe(1);

      await groups.insert(id, u, {
        companionId: null,
        kind: 'text',
        content: 'before Ember',
      });
    } finally {
      release();
      await reset;
    }
    await adding;

    const newcomer = (await groups.members(id)).find(
      (m) => m.companionId === ember,
    )!;
    expect(
      historyFor(await groups.tail(id, 40), newcomer, new Map(), 'Robin'),
    ).toEqual([{ role: 'user', content: '(Sap added Ember)' }]);

    expect(await groups.latelyFor(u, ember, new Date(0))).toEqual([]);
  });

  it('never adds back somebody the user took out, until the user does', async () => {
    const { u, sap, dawn, blue } = await cast();
    await hasNumber(u, sap, blue);
    const id = await groups.create(u, [sap, dawn, blue], null);
    await groups.removeMember(u, id, blue);

    await expect(groups.addByCompanion(u, id, sap, blue)).rejects.toThrow(
      'was taken out of this group',
    );
    await groups.addMember(u, id, blue);
    const removals = () =>
      h.db
        .select({ companionId: schema.groupRemovals.companionId })
        .from(schema.groupRemovals)
        .where(eq(schema.groupRemovals.groupId, id));

    expect(await removals()).toEqual([]);
    await groups.removeMember(u, id, dawn);
    expect(await removals()).toEqual([{ companionId: dawn }]);
    await expect(groups.addByCompanion(u, id, sap, dawn)).rejects.toThrow(
      'was taken out of this group',
    );
  });

  it('starts a group with the user: her line in it, once in a while, never the same people twice', async () => {
    const { earth, u, sap, dawn } = await cast();
    const ember = await companion('Ember', earth);
    const akiko = await companion('Akiko', earth);
    await knows(u, sap, ember);
    await knows(u, sap, dawn);
    const t0 = new Date();

    expect(
      (await groups.startableBy(u, sap, t0)).map((k) => k.name).sort(),
    ).toEqual(['Dawn', 'Ember']);
    await expect(
      groups.startByCompanion({
        userId: u,
        starterId: sap,
        withIds: [akiko],
        title: null,
        firstMessage: 'hi',
      }),
    ).rejects.toBeInstanceOf(GroupRefusal);

    const made = await groups.startByCompanion({
      userId: u,
      starterId: sap,
      withIds: [ember],
      title: null,
      firstMessage: 'ok you two need to meet',
      now: t0,
    });
    expect(made.title).toBe('Sap & Ember');
    const view = await groups.view(u, made.groupId);
    expect(
      view?.messages.map((m) => [m.speaker?.name ?? null, m.content]),
    ).toEqual([
      [null, 'Sap started the group'],
      ['Sap', 'ok you two need to meet'],
    ]);
    const [row] = await h.db
      .select({ startedBy: schema.groupChats.startedBy })
      .from(schema.groupChats)
      .where(eq(schema.groupChats.id, made.groupId));
    expect(row.startedBy).toBe(sap);

    const newcomer = (await groups.members(made.groupId)).find(
      (m) => m.companionId === ember,
    )!;
    expect(
      historyFor(
        await groups.tail(made.groupId, 40),
        newcomer,
        new Map([[sap, 'Sap']]),
        'Robin',
      ),
    ).toEqual([
      { role: 'user', content: '(Sap started the group)' },
      { role: 'user', content: 'Sap: ok you two need to meet' },
    ]);

    expect(await groups.remove(u, made.groupId)).toBe(true);
    const soon = new Date(Date.now() + 60_000);
    expect(await groups.startableBy(u, sap, soon)).toEqual([]);
    await expect(
      groups.startByCompanion({
        userId: u,
        starterId: sap,
        withIds: [dawn],
        title: null,
        firstMessage: 'hey',
        now: soon,
      }),
    ).rejects.toThrow('not long ago');

    const later = new Date(t0.getTime() + 8 * 86_400_000);
    await groups.startByCompanion({
      userId: u,
      starterId: sap,
      withIds: [ember],
      title: null,
      firstMessage: 'hey again',
      now: later,
    });
    const after = new Date(later.getTime() + 8 * 86_400_000);
    await expect(
      groups.startByCompanion({
        userId: u,
        starterId: sap,
        withIds: [ember],
        title: null,
        firstMessage: 'and again',
        now: after,
      }),
    ).rejects.toThrow('already a group');
    await groups.startByCompanion({
      userId: u,
      starterId: sap,
      withIds: [dawn, ember],
      title: 'Friday',
      firstMessage: 'who is in',
      now: after,
    });
  });

  it('starts with nothing said when what the user says stays private', async () => {
    const { u, sap, dawn } = await cast();
    await knows(u, sap, dawn);
    const made = await groups.startByCompanion({
      userId: u,
      starterId: sap,
      withIds: [dawn],
      title: null,
      firstMessage: null,
    });
    expect(
      (await groups.view(u, made.groupId))?.messages.map((m) => m.content),
    ).toEqual(['Sap started the group']);
  });
});

describe('a turn', () => {
  type Tools = {
    names: string[];
    call: (name: string, args: Record<string, unknown>) => Promise<string>;

    spoke: (said: string) => Promise<void>;
  };
  function setup(
    reply: (
      prompt: string,
      history: { content: string }[],
      tools: Tools | null,
    ) => string | Promise<string>,
    opts: { starting?: (companionId: string) => Promise<void> } = {},
  ) {
    const events: { event: string; payload: any }[] = [];
    const drafts: string[] = [];
    const prompts: string[] = [];
    const started: string[] = [];
    const pushes: {
      groupId: string;
      title: string;
      icon?: string;
      lines: { name: string; content: string }[];
    }[] = [];
    const stored: {
      scope: {
        userId: string;
        companionId: string;
        conversationId: string;
        origin?: string;
      };
      chunkId: string;
      summary: string;
    }[] = [];
    const retrieves: { maxResults: number; origin?: string }[] = [];
    const readings: { companionId: string; addressed?: boolean }[] = [];
    const memory = { down: false };
    const extractions: {
      me: string;
      others: string[];
      userName: string;
      lines: string[];
    }[] = [];
    const recorded: {
      userId: string;
      companionId: string;
      conversationId: string | null;
      batchId: string;
      claims: string[];
      groupId: string | null;
    }[] = [];
    const state = {
      energy: 50,
      intensity: 40,
      frustration: 20,
      guard: 30,
    };
    const service = new GroupChatService(
      groups,
      {
        settledState: (_u: string, companionId: string) => {
          drafts.push(`settle ${companionId}`);
          return Promise.resolve(state);
        },
        prepareMessage: (
          _u: string,
          companionId: string,
          _text: string,
          _turns: unknown,
          _signal: unknown,
          options?: { group?: boolean; addressed?: boolean },
        ) => {
          drafts.push(`prepare ${companionId}`);
          readings.push({ companionId, addressed: options?.addressed });
          return Promise.resolve({
            value: {
              state,
              appraisal: { ask: 'none' },
              signals: { desire: 0, distress: 0 },
              intrusion: { level: 0 },
            },
            commit: () => {
              drafts.push(`commit ${companionId}`);
              return Promise.resolve();
            },
            discard: () => {
              drafts.push(`discard ${companionId}`);
              return Promise.resolve();
            },
          });
        },
      } as never,
      {
        assemble: (..._args: unknown[]) => {
          const group = _args[11] as { block: string };
          prompts.push(group.block);
          return Promise.resolve({ prompt: group.block, offeredEventIds: [] });
        },
      } as never,
      {
        chat: (system: string, history: { content: string }[]) =>
          Promise.resolve(reply(system, history, null)),
        chatWithTools: (
          system: string,
          history: { content: string }[],
          tools: {
            function: {
              name: string;
              parameters?: { properties?: { name?: { enum?: string[] } } };
            };
          }[],
          call: Tools['call'],
          options?: { onToolCall?: (said: string) => Promise<void> },
        ) =>
          Promise.resolve(
            reply(system, history, {
              spoke: (said: string) =>
                options?.onToolCall?.(said) ?? Promise.resolve(),

              names: tools.flatMap(
                (t) =>
                  t.function.parameters?.properties?.name?.enum ?? [
                    t.function.name,
                  ],
              ),
              call,
            }),
          ),
      } as never,
      { restingNow: () => Promise.resolve({ resting: false }) } as never,
      { isMuted: () => Promise.resolve(false) } as never,
      {
        retrieve: (
          _scope: unknown,
          _text: string,
          options: { maxResults: number; origin?: string },
        ) => {
          retrieves.push({ ...options });
          return Promise.resolve([]);
        },
        store: (
          scope: (typeof stored)[number]['scope'],
          chunkId: string,
          payload: { summary: string },
        ) => {
          if (memory.down) return Promise.reject(new Error('Chroma is down'));
          stored.push({
            scope: { ...scope },
            chunkId,
            summary: payload.summary,
          });
          return Promise.resolve();
        },
        extractGroupClaims: (input: {
          lines: { who: string | null; content: string }[];
          me: string;
          others: string[];
          userName: string;
        }) => {
          extractions.push({
            me: input.me,
            others: input.others,
            userName: input.userName,
            lines: input.lines.map((l) => `${l.who ?? '()'}: ${l.content}`),
          });
          return Promise.resolve([
            {
              subject: 'pet',
              claim: `You have a dog, ${input.me} said.`,
              verdict: 'new',
            },
          ]);
        },
      } as never,
      { findById: () => Promise.resolve(null) } as never,
      new MeetingsRepository(h.db),
      { markEventsOffered: () => Promise.resolve() } as never,
      {
        ensureWorldInitialized: async (_u: string, c: string) => {
          await opts.starting?.(c);
          started.push(`world ${c}`);
          return null;
        },
      } as never,
      {
        ensureSeeded: (_u: string, c: string) => {
          started.push(`wants ${c}`);
          return Promise.resolve();
        },
      } as never,
      {
        ensure: (_u: string, c: string) => {
          started.push(`week ${c}`);
          return Promise.resolve('created');
        },
      } as never,
      {
        available: true,
        notifyGroup: (
          _u: string,
          groupId: string,
          turn: Omit<(typeof pushes)[number], 'groupId'>,
        ) => {
          pushes.push({
            groupId,
            ...turn,
            lines: turn.lines.map(({ name, content }) => ({ name, content })),
          });
          return Promise.resolve();
        },
      } as never,
      {
        knownFor: () => Promise.resolve([]),
        record: (
          userId: string,
          companionId: string,
          conversationId: string | null,
          batchId: string,
          claims: { claim: string }[],
          _known: unknown,
          groupId: string | null,
        ) => {
          recorded.push({
            userId,
            companionId,
            conversationId,
            batchId,
            claims: claims.map((c) => c.claim),
            groupId,
          });
          return Promise.resolve();
        },
      } as never,
      { ensureSeeded: () => Promise.resolve(null) } as never,
    );
    service.pace = {
      debounceMs: 0,
      openerMs: 0,
      typing: false,
      roughUp: false,
    };
    service.attach({
      toGroup: (_g, event, payload) => events.push({ event, payload }),
      toSocket: (_s, event, payload) => events.push({ event, payload }),
      toGroupExcept: (_g, _s, event, payload) =>
        events.push({ event, payload }),
    });
    return {
      service,
      events,
      drafts,
      prompts,
      started,
      pushes,
      stored,
      retrieves,
      memory,
      readings,
      extractions,
      recorded,
    };
  }

  it('reads a push only on a line that was to her: named, or she spoke last', async () => {
    const { u, sap, dawn } = await cast();
    const id = await groups.create(u, [sap, dawn], null);
    const { service, readings } = setup((_system, history) =>
      history[0]?.content.includes('Decide who answers')
        ? '{"answer": ["Dawn"]}'
        : 'sure',
    );

    service.handleMessage(u, id, 'anyone up for pho?', 's', 'c-1');
    await service.settled(id);

    service.handleMessage(u, id, 'please', 's', 'c-2');
    await service.settled(id);

    service.handleMessage(u, id, 'Sap please', 's', 'c-3');
    await service.settled(id);

    expect(readings).toEqual([
      { companionId: dawn, addressed: false },
      { companionId: dawn, addressed: true },
      { companionId: sap, addressed: true },
    ]);
  });

  it('offers the tools the chat service hands it, and runs them as her', async () => {
    const { u, sap, dawn } = await cast();
    const id = await groups.create(u, [sap, dawn], null);
    const runs: unknown[] = [];
    const { service, drafts } = setup(async (system, _history, tools) => {
      if (!system.includes('You are Dawn')) return 'nope';
      if (tools?.names.includes('look_up_fact')) {
        const found = await tools.call('look_up_fact', {
          query: 'how far is the moon',
        });
        return `about ${found}, apparently`;
      }
      return 'no tools here';
    });
    service.attachTools({
      offered: (ctx) => {
        runs.push(['offered', ctx.companionId]);
        return Promise.resolve([FACT_LOOKUP_TOOL]);
      },
      run: (name, args, ctx) => {
        runs.push([
          name,
          args,
          ctx.userId,
          ctx.companionId,
          ctx.privacy,
          drafts.includes(`commit ${ctx.companionId}`),

          ctx.heard,
        ]);
        ctx.emitActivity('searching');
        return Promise.resolve('384,400 km');
      },
      recordLink: () => Promise.resolve(),
      announcePhotos: () => Promise.resolve(),
      heldPhotoLines: () => Promise.resolve([]),
    });

    service.handleMessage(u, id, 'Dawn how far is the moon?', 's', 'c');
    await service.settled(id);

    expect(runs).toEqual([
      ['offered', dawn],
      [
        'look_up_fact',
        { query: 'how far is the moon' },
        u,
        dawn,
        'realistic',
        true,
        ['Dawn how far is the moon?'],
      ],
    ]);
    expect((await groups.view(u, id))?.messages.map((m) => m.content)).toEqual([
      'Dawn how far is the moon?',
      'about 384,400 km, apparently',
    ]);
  });

  const SEED: FoundSeed = {
    link: {
      url: 'https://youtu.be/x',
      provider: 'youtube',
      embedId: 'x',
      host: 'youtu.be',
    },
    title: 'Weightless (live)',
    thumbnail: null,
    why: 'they cannot sleep',
  };

  function linking(recorded: unknown[]) {
    return {
      offered: () => Promise.resolve([buildSendLinkTool()]),
      run: (
        name: string,
        _args: unknown,
        ctx: { held: { link: FoundSeed | null } },
      ) => {
        if (name === 'send_link') ctx.held.link = SEED;
        return Promise.resolve('sending it');
      },
      recordLink: (
        ctx: { companionId: string },
        seed: FoundSeed,
        lineId: string,
      ) => {
        recorded.push([ctx.companionId, seed.title, lineId]);
        return Promise.resolve();
      },
      announcePhotos: () => Promise.resolve(),
      heldPhotoLines: () => Promise.resolve([]),
    };
  }

  const PHOTO: MessageAttachment = {
    url: 'https://cdn.example/desk.png',
    name: 'desk.png',
    size: 9,
    isImage: true,
    isVideo: false,
    description: 'my desk',
  };

  function photographing(promised: unknown[]) {
    return {
      offered: () => Promise.resolve([SEND_PHOTO_TOOL]),
      run: (name: string, _args: unknown, ctx: GroupToolContext) => {
        if (name === 'send_photo') {
          ctx.photo.started += 1;
          ctx.photo.held.push('photo-1');
          return Promise.resolve('taking it');
        }
        return Promise.resolve('no');
      },
      recordLink: () => Promise.resolve(),
      announcePhotos: (ctx: GroupToolContext, tx?: unknown) => {
        promised.push([
          ctx.companionId,
          [...ctx.photo.held],
          tx ? "in the line's transaction" : 'plainly',
        ]);
        return Promise.resolve();
      },
      heldPhotoLines: () =>
        Promise.resolve([
          'You are taking a photo of my desk. It is not sent yet.',
        ]),
    };
  }

  it('keeps what she said alongside a tool call, and says it first', async () => {
    const { u, sap, dawn } = await cast();
    const id = await groups.create(u, [sap, dawn], null);
    const { service } = setup(async (system, _history, tools) => {
      if (!system.includes('You are Dawn')) return 'should not be asked';
      if (!tools?.names.includes('look_up_fact')) return 'no tools here';
      await tools.spoke('hang on, let me get the light');
      await tools.call('look_up_fact', { query: 'x' });
      return 'There. The mug gets its own portrait';
    });
    service.attachTools({
      offered: () => Promise.resolve([FACT_LOOKUP_TOOL]),
      run: () => Promise.resolve('found'),
      announcePhotos: () => Promise.resolve(),
      heldPhotoLines: () => Promise.resolve([]),
      recordLink: () => Promise.resolve(),
    } as never);

    service.handleMessage(u, id, 'Dawn send a selfie', 's', 'c-1');
    await service.settled(id);

    const view = await groups.view(u, id);
    const hers = view!.messages
      .filter((m) => m.speaker?.name === 'Dawn')
      .map((m) => m.content)
      .join('\n');
    expect(hers).toBe(
      'hang on, let me get the light\nThere. The mug gets its own portrait',
    );
  });

  it('sends what she said while taking a photograph, and not the "There." after it', async () => {
    const { u, sap, dawn } = await cast();
    const id = await groups.create(u, [sap, dawn], null);
    const { service } = setup(async (system, _history, tools) => {
      if (!system.includes('You are Dawn')) return 'should not be asked';
      if (!tools?.names.includes('send_photo')) return 'no tools here';
      await tools.spoke('hang on, let me get the light right');
      await tools.call('send_photo', { subject: 'self', what: 'a selfie' });
      return '[photo] There. The mug gets its own portrait';
    });
    service.attachTools({
      offered: () => Promise.resolve([SEND_PHOTO_TOOL]),
      run: () => Promise.resolve(takingIt('a selfie', 0)),
      announcePhotos: () => Promise.resolve(),
      heldPhotoLines: () => Promise.resolve([]),
      recordLink: () => Promise.resolve(),
    } as never);

    service.handleMessage(u, id, 'Dawn send a selfie', 's', 'c-1');
    await service.settled(id);

    const view = await groups.view(u, id);
    expect(
      view!.messages
        .filter((m) => m.speaker?.name === 'Dawn')
        .map((m) => m.content),
    ).toEqual(['hang on, let me get the light right']);
  });

  it('promises a photograph she starts with her first line, in its transaction', async () => {
    const { u, sap, dawn } = await cast();
    const id = await groups.create(u, [sap, dawn], null);
    const promised: unknown[] = [];
    const systems: string[] = [];
    const { service } = setup(async (system, _history, tools) => {
      if (!system.includes('You are Dawn')) return 'nope';
      systems.push(system);
      if (tools?.names.includes('send_photo')) {
        await tools.call('send_photo', {
          subject: 'self',
          what: 'my desk',
          framing: 'phone up',
        });
        return 'hang on, one sec';
      }
      return 'no tools here';
    });
    service.attachTools(photographing(promised));

    service.handleMessage(u, id, 'Dawn send a pic of your desk', 's', 'c');
    await service.settled(id);

    expect(systems[0]).toContain(
      '## Photos you are taking for this group chat',
    );
    expect(systems[0]).toContain('my desk');

    expect(promised).toEqual([
      [dawn, ['photo-1'], "in the line's transaction"],
      [dawn, ['photo-1'], 'plainly'],
    ]);
    expect((await groups.view(u, id))?.messages.map((m) => m.content)).toEqual([
      'Dawn send a pic of your desk',
      'hang on, one sec',
    ]);
  });

  it('promises it plainly when she says nothing', async () => {
    const { u, sap, dawn } = await cast();
    const id = await groups.create(u, [sap, dawn], null);
    const promised: unknown[] = [];
    const { service } = setup(async (system, _history, tools) => {
      if (!system.includes('You are Dawn')) return 'nope';
      if (tools?.names.includes('send_photo')) {
        await tools.call('send_photo', { subject: 'self', what: 'my desk' });
      }
      return '';
    });
    service.attachTools(photographing(promised));

    service.handleMessage(u, id, 'Dawn send a pic of your desk', 's', 'c');
    await service.settled(id);

    expect(promised).toEqual([[dawn, ['photo-1'], 'plainly']]);
    expect((await groups.view(u, id))?.messages.map((m) => m.content)).toEqual([
      'Dawn send a pic of your desk',
    ]);
  });

  it('lands a photograph she was holding, tells of it, and lets the others answer it', async () => {
    const { u, sap, dawn } = await cast();
    const id = await groups.create(u, [sap, dawn], null);
    const { service, pushes, events } = setup((system, history) => {
      const last = history[history.length - 1]?.content ?? '';
      if (history[0]?.content?.includes('Decide who answers')) {
        return '{"answer": ["Sap"]}';
      }
      if (
        system.includes('You are Sap') &&
        last.includes('sent a photo: my desk')
      ) {
        return 'cute desk';
      }
      return '';
    });
    const within: unknown[] = [];

    const landed = await service.deliver({
      userId: u,
      groupId: id,
      companionId: dawn,

      decidedAt: new Date(Date.now() + 60_000),
      line: { content: '', attachments: [PHOTO] },
      said: '(sent a photo: my desk)',
      claim: (tx) => {
        within.push(['claim', typeof tx]);
        return Promise.resolve(true);
      },
      mark: (_tx, line) => {
        within.push(['mark', line.seq]);
        return Promise.resolve();
      },
    });
    await service.settled(id);

    expect(landed).toBe('sent');
    const view = (await groups.view(u, id))!;
    expect(
      view.messages.map((m) => [
        m.speaker?.name ?? null,
        m.content,
        m.attachments.length,
      ]),
    ).toEqual([
      ['Dawn', '', 1],
      ['Sap', 'cute desk', 0],
    ]);
    expect(view.messages[0].attachments[0]).toMatchObject({
      isImage: true,
      description: 'my desk',
    });
    expect(within).toEqual([
      ['claim', 'object'],
      ['mark', view.messages[0].seq],
    ]);
    expect(
      events.some(
        (e) =>
          e.event === 'group:message' &&
          (e.payload as { message: { attachments?: unknown[] } }).message
            .attachments?.length === 1,
      ),
    ).toBe(true);

    expect(pushes.map((p) => p.lines)).toEqual([
      [
        { name: 'Dawn', content: '(sent a photo: my desk)' },
        { name: 'Sap', content: 'cute desk' },
      ],
    ]);
  });

  it('lets a photograph land quietly when the director says nobody', async () => {
    const { u, sap, dawn } = await cast();
    const id = await groups.create(u, [sap, dawn], null);
    const { service, pushes } = setup((_system, history) =>
      history[0]?.content?.includes('Decide who answers')
        ? '{"answer": []}'
        : 'should not be asked',
    );

    const landed = await service.deliver({
      userId: u,
      groupId: id,
      companionId: dawn,
      decidedAt: new Date(Date.now() + 60_000),
      line: { content: '', attachments: [PHOTO] },
      said: '(sent a photo: my desk)',
      claim: () => Promise.resolve(true),
      mark: () => Promise.resolve(),
    });
    await service.settled(id);

    expect(landed).toBe('sent');
    expect((await groups.view(u, id))?.messages.map((m) => m.content)).toEqual([
      '',
    ]);
    expect(pushes.map((p) => p.lines)).toEqual([
      [{ name: 'Dawn', content: '(sent a photo: my desk)' }],
    ]);
  });

  it('does not land while the room is mid-turn', async () => {
    const { u, sap, dawn } = await cast();
    const id = await groups.create(u, [sap, dawn], null);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let asked = false;
    const { service } = setup(async (system) => {
      if (system.includes('You are Dawn')) {
        asked = true;
        await held;
        return 'here';
      }
      return '';
    });

    service.handleMessage(u, id, 'Dawn you there?', 's', 'c');
    for (let i = 0; i < 200 && !asked; i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(asked).toBe(true);
    const landed = await service.deliver({
      userId: u,
      groupId: id,
      companionId: sap,
      decidedAt: new Date(Date.now() + 60_000),
      line: { content: '', attachments: [PHOTO] },
      said: '(sent a photo: my desk)',
      claim: () => Promise.resolve(true),
      mark: () => Promise.resolve(),
    });
    release();
    await service.settled(id);

    expect(landed).toBe('busy');
    expect((await groups.view(u, id))?.messages.map((m) => m.content)).toEqual([
      'Dawn you there?',
      'here',
    ]);
  });

  it('does not land for somebody who left, was brought back since, or whose row is gone', async () => {
    const { u, sap, dawn, blue } = await cast();
    const id = await groups.create(u, [sap, dawn, blue], null);
    const { service } = setup(() => '');
    const claims: string[] = [];
    const attempt = (companionId: string, decidedAt: Date, claim = true) =>
      service.deliver({
        userId: u,
        groupId: id,
        companionId,
        decidedAt,
        line: { content: '', attachments: [PHOTO] },
        said: '(sent a photo: my desk)',
        claim: () => {
          claims.push(companionId);
          return Promise.resolve(claim);
        },
        mark: () => Promise.resolve(),
      });

    await groups.removeMember(u, id, dawn);
    expect(await attempt(dawn, new Date(Date.now() + 60_000))).toBe('gone');
    await groups.addMember(u, id, dawn);

    expect(await attempt(dawn, new Date(0))).toBe('gone');
    expect(claims).toEqual([]);
    expect(await attempt(sap, new Date(Date.now() + 60_000), false)).toBe(
      'lost',
    );
    expect(claims).toEqual([sap]);
    await service.settled(id);

    expect(
      (await groups.view(u, id))?.messages.filter((m) => m.kind === 'text'),
    ).toEqual([]);
  });

  it('carries a link she finds on her first line, recorded against it', async () => {
    const { u, sap, dawn } = await cast();
    const id = await groups.create(u, [sap, dawn], null);
    const recorded: unknown[] = [];
    const { service } = setup(async (system, _history, tools) => {
      if (!system.includes('You are Dawn')) return 'nope';
      if (tools?.names.includes('send_link')) {
        await tools.call('send_link', {
          looking_for: 'weightless live',
          kind: 'song',
          why: 'because',
        });
        return 'this one, the live version';
      }
      return 'no tools here';
    });
    service.attachTools(linking(recorded));

    service.handleMessage(u, id, 'Dawn got a song for me?', 's', 'c');
    await service.settled(id);

    const hers = (await groups.view(u, id))!.messages.find(
      (m) => m.speaker?.companionId === dawn,
    )!;
    expect(hers.content).toBe('this one, the live version');
    expect(hers.attachments).toEqual([
      expect.objectContaining({
        kind: 'link',
        url: SEED.link.url,
        title: SEED.title,
      }),
    ]);
    expect(recorded).toEqual([[dawn, SEED.title, hers.id]]);
  });

  it('sends a link with nothing said on a line of its own', async () => {
    const { u, sap, dawn } = await cast();
    const id = await groups.create(u, [sap, dawn], null);
    const recorded: unknown[] = [];
    const { service, pushes } = setup(async (system, _history, tools) => {
      if (!system.includes('You are Dawn')) return 'nope';
      if (tools?.names.includes('send_link')) {
        await tools.call('send_link', {
          looking_for: 'weightless live',
          kind: 'song',
          why: 'because',
        });
        return '';
      }
      return '';
    });
    service.attachTools(linking(recorded));

    service.handleMessage(u, id, 'Dawn got a song for me?', 's', 'c');
    await service.settled(id);

    const hers = (await groups.view(u, id))!.messages.find(
      (m) => m.speaker?.companionId === dawn,
    )!;
    expect(hers.content).toBe('');
    expect(hers.attachments[0]).toMatchObject({
      kind: 'link',
      url: SEED.link.url,
    });
    expect(recorded).toEqual([[dawn, SEED.title, hers.id]]);
    expect(pushes[0]?.lines).toEqual([
      { name: 'Dawn', content: `(sent a link: ${SEED.title})` },
    ]);
  });

  it('records a link sent in a room against its line', async () => {
    const { u, sap, dawn } = await cast();
    const id = await groups.create(u, [sap, dawn], null);
    const line = await groups.insert(id, u, {
      companionId: dawn,
      kind: 'text',
      content: '',
      attachments: [seedAttachment(SEED)],
    });
    const found = new FoundRepository(h.db);
    const pair = { userId: u, companionId: dawn };

    expect(await found.recordInGroup(pair, SEED, line.id)).toBe(true);
    expect(await found.recordInGroup(pair, SEED, line.id)).toBe(false);
    const [row] = await h.db
      .select()
      .from(schema.companionFound)
      .where(eq(schema.companionFound.url, SEED.link.url));
    expect(row).toMatchObject({
      status: 'shared',
      sharedInGroupMessageId: line.id,
      sharedInMessageId: null,
    });

    expect(
      (await groups.view(u, id))!.messages.find((m) => m.id === line.id)!
        .attachments[0].url,
    ).toBe(SEED.link.url);
  });

  it('lets the others answer what she said, once', async () => {
    const { u, sap, dawn } = await cast();
    const id = await groups.create(u, [sap, dawn], null);
    const asked: string[] = [];
    const { service, prompts } = setup((system, history) => {
      const director = history[0]?.content ?? '';
      if (director.includes('Decide who answers')) {
        asked.push(director.includes("Sap's latest") ? 'Sap' : 'user');

        return director.includes("Sap's latest")
          ? '{"answer": ["Dawn"]}'
          : '{"answer": ["Sap"]}';
      }
      if (system.includes('You are Dawn')) return 'no way Sap!! congrats';
      return 'guess what, got the job';
    });

    service.handleMessage(u, id, 'anyone around?', 's', 'c');
    await service.settled(id);

    expect(
      (await groups.view(u, id))?.messages.map((m) => [
        m.speaker?.name ?? null,
        m.content,
      ]),
    ).toEqual([
      [null, 'anyone around?'],
      ['Sap', 'guess what, got the job'],
      ['Dawn', 'no way Sap!! congrats'],
    ]);
    expect(asked).toEqual(['user', 'Sap']);

    expect(
      prompts.some((p) => p.includes('Sap just said something to the group')),
    ).toBe(true);
  });

  it('lets nobody react when the director says nobody', async () => {
    const { u, sap, dawn } = await cast();
    const id = await groups.create(u, [sap, dawn], null);
    const { service } = setup((system, history) => {
      const director = history[0]?.content ?? '';
      if (director.includes('Decide who answers')) {
        return director.includes("Sap's latest")
          ? '{"answer": []}'
          : '{"answer": ["Sap"]}';
      }
      return system.includes('You are Sap') ? 'nothing much' : 'nope';
    });

    service.handleMessage(u, id, 'anyone around?', 's', 'c');
    await service.settled(id);

    expect((await groups.view(u, id))?.messages.map((m) => m.content)).toEqual([
      'anyone around?',
      'nothing much',
    ]);
  });

  it('lets whoever was named answer, keeps only her words, and always ends', async () => {
    const { u, sap, dawn } = await cast();
    const id = await groups.create(u, [sap, dawn], null);
    const { service, events, drafts, prompts, pushes } = setup((system) =>
      system.includes('You are Dawn')
        ? 'Dawn: omg hi Robin\nSap: hiii'
        : 'should not be asked',
    );

    service.handleMessage(u, id, 'Dawn how was work?', 'socket-1', 'c-1');
    await service.settled(id);

    const view = await groups.view(u, id);
    expect(
      view?.messages.map((m) => [m.speaker?.name ?? 'Robin', m.content]),
    ).toEqual([
      ['Robin', 'Dawn how was work?'],
      ['Dawn', 'omg hi Robin'],
    ]);
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain('- Sap: someone from a group chat');
    expect(drafts).toEqual([`prepare ${dawn}`, `commit ${dawn}`]);

    expect(pushes).toEqual([
      {
        groupId: id,
        title: 'Dawn & Sap',
        icon: 'https://example.test/none.png',
        lines: [{ name: 'Dawn', content: 'omg hi Robin' }],
      },
    ]);
    const kinds = events.map((e) => e.event);
    expect(kinds[0]).toBe('message:receipt');
    expect(kinds).toContain('group:message');
    expect(events[events.length - 1]).toEqual({
      event: 'group:end',
      payload: { throughSeq: view!.messages[0].seq, silent: false },
    });
  });

  it('puts the line back before a name she ran onto a word', async () => {
    const { u, sap, dawn } = await cast();
    const id = await groups.create(u, [sap, dawn], null);
    const { service } = setup((system) =>
      system.includes('You are Dawn')
        ? 'He can be charming at me from a distanceSap, nobody is asking you to rush'
        : 'should not be asked',
    );

    service.handleMessage(u, id, 'Dawn how was work?', 'socket-1', 'c-1');
    await service.settled(id);

    const view = await groups.view(u, id);
    const hers = view!.messages
      .filter((m) => m.speaker?.name === 'Dawn')
      .map((m) => m.content)
      .join('\n');
    expect(hers).not.toContain('distanceSap');
    expect(hers).toMatch(/distance\nSap\b/);
  });

  it('asks once more when the reply was everybody but her', async () => {
    const { u, sap, dawn } = await cast();
    const id = await groups.create(u, [sap, dawn], null);
    let asked = 0;
    const { service } = setup((system) => {
      if (!system.includes('You are Dawn')) return 'nope';
      asked += 1;
      return system.includes('your own message only')
        ? 'twelve hours, i am dead'
        : 'Sap: ugh\nRobin: tell us';
    });
    service.handleMessage(u, id, 'Dawn how was work?', 's', 'c');
    await service.settled(id);
    expect(asked).toBe(2);
    expect((await groups.view(u, id))?.messages.map((m) => m.content)).toEqual([
      'Dawn how was work?',
      'twelve hours, i am dead',
    ]);
  });

  it('lets nobody speak who was taken out while somebody else was speaking', async () => {
    const { u, sap, dawn, blue } = await cast();
    const id = await groups.create(u, [sap, dawn, blue], null);
    const { service, drafts } = setup((system) => {
      if (system.includes('You are Dawn')) {
        return groups.removeMember(u, id, sap).then(() => 'on it');
      }
      return 'should not be here';
    });
    service.handleMessage(u, id, 'Dawn and Sap, you there?', 's', 'c');
    await service.settled(id);
    expect(drafts.some((d) => d.endsWith(sap))).toBe(false);
    const said = (await groups.view(u, id))?.messages.map((m) => m.content);
    expect(said).not.toContain('should not be here');
  });

  it('keeps a burst to the queue, and saves nothing to a closed group', async () => {
    const { u, sap, dawn } = await cast();
    const id = await groups.create(u, [sap, dawn], null);
    const { service, events } = setup(() => '{"answer": []}');
    for (let i = 0; i < 8; i++)
      service.handleMessage(u, id, `line ${i}`, 's', `c${i}`);
    await service.settled(id);
    const saved = (await groups.view(u, id))?.messages ?? [];
    expect(saved.length).toBeLessThanOrEqual(5);
    expect(events.some((e) => e.event === 'error')).toBe(true);

    await groups.removeMember(u, id, dawn);
    const before = (await groups.view(u, id))?.messages.length;
    service.handleMessage(u, id, 'anyone?', 's', 'closed');
    await service.settled(id);
    expect((await groups.view(u, id))?.messages.length).toBe(before);
    expect(
      events.some(
        (e) =>
          e.event === 'error' &&
          (e.payload as { clientMessageId?: string }).clientMessageId ===
            'closed',
      ),
    ).toBe(true);
  });

  it('tells the group a reset companion was in that she left', async () => {
    const { u, sap, dawn } = await cast();
    const id = await groups.create(u, [sap, dawn], null);
    const { service, events } = setup(() => 'hi');
    await service.quiesce(u, sap);
    service.release(u, sap);
    expect(events).toContainEqual({ event: 'group:changed', payload: {} });
    void id;
  });

  it('can be nobody, and says so', async () => {
    const { u, sap, dawn } = await cast();
    const id = await groups.create(u, [sap, dawn], null);

    const { service, events } = setup(() => '{"answer": []}');
    service.handleMessage(u, id, 'ok', 'socket-1', 'c-1');
    await service.settled(id);
    expect(events[events.length - 1].payload).toMatchObject({ silent: true });
    expect((await groups.view(u, id))?.messages).toHaveLength(1);
  });

  it('lets a second speaker pass, and keeps nothing of it', async () => {
    const { u, sap, dawn } = await cast();
    const id = await groups.create(u, [sap, dawn], null);
    const { service, drafts } = setup((system) =>
      system.includes('You are Sap') ? 'PASS' : 'love that',
    );
    service.handleMessage(u, id, 'Dawn and Sap, guess what', 's', 'c');
    await service.settled(id);
    const lines = (await groups.view(u, id))?.messages ?? [];
    expect(lines.map((m) => m.content)).toEqual([
      'Dawn and Sap, guess what',
      'love that',
    ]);

    expect(drafts).toEqual([
      `prepare ${dawn}`,
      `commit ${dawn}`,
      `prepare ${sap}`,
      `commit ${sap}`,
    ]);
  });

  it('prepares nothing for a companion being reset', async () => {
    const { u, sap, dawn } = await cast();
    const id = await groups.create(u, [sap, dawn], null);
    const { service, drafts } = setup(() => 'hey');
    await service.quiesce(u, dawn);
    service.handleMessage(u, id, 'Dawn?', 's', 'c');
    await service.settled(id);
    service.release(u, dawn);
    expect(drafts.some((d) => d.endsWith(dawn))).toBe(false);

    expect(drafts).toEqual([`prepare ${sap}`, `commit ${sap}`]);
  });

  it('lets a companion add somebody she knows; the newcomer speaks from the next turn', async () => {
    const { earth, u, sap, dawn, blue } = await cast();
    const ember = await companion('Ember', earth);
    await knows(u, sap, ember);
    await hasNumber(u, dawn, blue);
    const id = await groups.create(u, [sap, dawn], null);
    const offered: string[][] = [];
    const answers: string[] = [];
    const { service, events, prompts, started, drafts } = setup(
      async (system, _history, tools) => {
        if (tools) offered.push(tools.names);
        if (system.includes('You are Sap') && tools) {
          answers.push(await tools.call('add_to_group', { name: 'ember' }));
          drafts.push('added');

          return 'adding Ember, she knows the place\nEmber: hi!!';
        }
        if (system.includes('You are Dawn') && tools) {
          answers.push(await tools.call('add_to_group', { name: 'Blue' }));
          return 'same';
        }
        if (system.includes('You are Ember')) return 'hi all!';
        return 'hm';
      },
    );

    service.handleMessage(
      u,
      id,
      'Sap and Dawn, where should we go friday',
      's',
      'c1',
    );
    await service.settled(id);

    expect(offered).toEqual([['Ember']]);
    expect(answers[0]).toMatch(/^Added\. Ember is in the group now/);
    const said = (await groups.view(u, id))?.messages ?? [];
    expect(said.map((m) => [m.speaker?.name ?? null, m.content])).toEqual([
      [null, 'Sap and Dawn, where should we go friday'],
      [null, 'Sap added Ember'],
      ['Sap', 'adding Ember, she knows the place'],
      ['Dawn', 'hm'],
    ]);
    expect(events).toContainEqual({ event: 'group:changed', payload: {} });

    expect(drafts.slice(0, 3)).toEqual([
      `prepare ${sap}`,
      `commit ${sap}`,
      'added',
    ]);

    expect(prompts[1]).toContain('- Ember: someone from a group chat');

    expect(started).toEqual([]);

    service.handleMessage(u, id, 'Ember welcome!', 's', 'c2');
    await service.settled(id);
    service.handleMessage(u, id, 'Ember what do you do?', 's', 'c3');
    await service.settled(id);

    expect(started).toEqual([
      `world ${ember}`,
      `wants ${ember}`,
      `week ${ember}`,
    ]);
    const emberPrompt = prompts.find((p) => p.includes('You are Ember'))!;
    expect(emberPrompt).toContain(
      'You have never talked with Robin before: Sap added you, and this is how you meet them.',
    );
    expect(
      (await groups.view(u, id))?.messages.filter(
        (m) => m.speaker?.name === 'Ember',
      ),
    ).toHaveLength(2);
  });

  it('keeps what she read when her reply fails after she added somebody', async () => {
    const { earth, u, sap, dawn } = await cast();
    const ember = await companion('Ember', earth);
    await knows(u, sap, ember);
    const id = await groups.create(u, [sap, dawn], null);
    const { service, drafts } = setup(async (system, _history, tools) => {
      if (system.includes('You are Sap') && tools) {
        await tools.call('add_to_group', { name: 'Ember' });
        throw new Error('the provider fell over');
      }
      return 'PASS';
    });
    service.handleMessage(u, id, 'Sap who else?', 's', 'c');
    await service.settled(id);
    expect(drafts).toContain(`commit ${sap}`);
    expect(drafts).not.toContain(`discard ${sap}`);
    expect((await groups.members(id)).map((m) => m.name)).toContain('Ember');
  });

  it('lets somebody added after the user spoke sit that turn out', async () => {
    const { earth, u, sap, dawn } = await cast();
    const ember = await companion('Ember', earth);
    await knows(u, sap, ember);
    const id = await groups.create(u, [sap, dawn], null);
    const { service, drafts } = setup(() => 'hey');

    service.pace = {
      debounceMs: 400,
      openerMs: 0,
      typing: false,
      roughUp: false,
    };

    service.handleMessage(u, id, 'Ember are you there?', 's', 'c');
    for (let i = 0; i < 100; i++) {
      if ((await groups.view(u, id))?.messages.length) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await groups.addByCompanion(u, id, sap, ember);
    await service.settled(id);

    expect(drafts.some((d) => d.endsWith(ember))).toBe(false);
    expect(drafts.length).toBeGreaterThan(0);
  });

  it('lets a reset of a newcomer wait for them to be started first', async () => {
    const { earth, u, sap, dawn } = await cast();
    const ember = await companion('Ember', earth);
    await knows(u, sap, ember);
    const id = await groups.create(u, [sap, dawn], null);
    await groups.addByCompanion(u, id, sap, ember);

    const order: string[] = [];
    let go!: () => void;
    const gate = new Promise<void>((resolve) => (go = resolve));
    const { service } = setup(() => '{"answer": []}', {
      starting: async () => {
        order.push('starting');
        await gate;
      },
    });
    service.handleMessage(u, id, 'Ember hi', 's', 'c');
    for (let i = 0; i < 100 && !order.length; i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const quiet = service.quiesce(u, ember).then(() => order.push('quiet'));
    await new Promise((resolve) => setTimeout(resolve, 50));
    order.push('let go');
    go();
    await quiet;
    service.release(u, ember);
    await service.settled(id);

    expect(order).toEqual(['starting', 'let go', 'quiet']);
  });

  describe('in a group a companion opens', () => {
    async function opened(
      firstMessage: string | null,
      also: 'blue' | null = 'blue',
    ) {
      const c = await cast();
      await knows(c.u, c.sap, c.dawn);
      await knows(c.u, c.sap, c.blue);
      const made = await groups.startByCompanion({
        userId: c.u,
        starterId: c.sap,
        withIds: also ? [c.dawn, c.blue] : [c.dawn],
        title: null,
        firstMessage,
      });
      return { ...c, id: made.groupId, opener: made.opener! };
    }

    it('has the others answer her first line, never read as the user’s words', async () => {
      const { u, dawn, id, opener, sap } = await opened(
        'Sap here -- Dawn, you in for pho saturday?',
      );
      let read: string[] = [];
      const { service, events, drafts, pushes } = setup((system, history) => {
        if (!system.includes('You are Dawn')) return 'should not be asked';
        read = history.map((t) => t.content);
        return 'yes!! what time';
      });

      service.opened(u, id, opener, sap);
      await service.settled(id);

      const view = await groups.view(u, id);
      expect(
        view?.messages.map((m) => [m.speaker?.name ?? null, m.content]),
      ).toEqual([
        [null, 'Sap started the group'],
        ['Sap', 'Sap here -- Dawn, you in for pho saturday?'],
        ['Dawn', 'yes!! what time'],
      ]);
      expect(read[read.length - 1]).toContain(
        'Sap: Sap here -- Dawn, you in for pho saturday?',
      );

      expect(drafts).toEqual([`settle ${dawn}`]);
      expect(pushes.map((p) => p.lines)).toEqual([
        [{ name: 'Dawn', content: 'yes!! what time' }],
      ]);
      expect(events[events.length - 1]).toEqual({
        event: 'group:end',
        payload: { throughSeq: opener.seq, silent: false },
      });
    });

    it('gets an answer even when it names nobody and asks nothing', async () => {
      const { u, id, opener, sap } = await opened('pho saturday, all of us');

      const { service } = setup((system) =>
        system.includes('You are Sap') ? 'should not be asked' : 'mm, yes',
      );

      service.opened(u, id, opener, sap);
      await service.settled(id);

      const said = (await groups.view(u, id))!.messages.filter(
        (m) => m.seq > opener.seq,
      );
      expect(said).toHaveLength(1);
      expect(['Dawn', 'Blue']).toContain(said[0].speaker?.name);
    });

    it('steps aside when the user spoke first: their turn reads her line', async () => {
      const { u, dawn, id, opener, sap } = await opened('pho saturday?', null);
      const { service, events, drafts } = setup((system) =>
        system.includes('You are Dawn') ? 'in' : 'should not be asked',
      );

      service.handleMessage(u, id, 'Dawn yes or no', 's', 'c');
      service.opened(u, id, opener, sap);
      await service.settled(id);

      expect(drafts).toEqual([`prepare ${dawn}`, `commit ${dawn}`]);
      expect(events.filter((e) => e.event === 'group:end')).toHaveLength(1);
      expect(
        (await groups.view(u, id))!.messages.filter(
          (m) => m.speaker?.name === 'Dawn',
        ),
      ).toHaveLength(1);
    });

    it('steps aside for a line the user sent while it was reading the group', async () => {
      const { u, dawn, id, opener, sap } = await opened('pho saturday?', null);
      const { service, events, drafts } = setup((system) =>
        system.includes('You are Dawn') ? 'in' : 'should not be asked',
      );

      const realTail = (groupId: string, n: number) => groups.tail(groupId, n);
      let reading!: () => void;
      const read = new Promise<void>((resolve) => (reading = resolve));
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      const tail = jest
        .spyOn(groups, 'tail')
        .mockImplementationOnce(async (groupId: string, n: number) => {
          const rows = await realTail(groupId, n);
          reading();
          await held;
          return rows;
        });
      try {
        service.opened(u, id, opener, sap);
        await read;
        service.handleMessage(u, id, 'Dawn yes or no', 's', 'c');
        release();
        await service.settled(id);
      } finally {
        tail.mockRestore();
      }

      expect(drafts).toEqual([`prepare ${dawn}`, `commit ${dawn}`]);
      expect(events.filter((e) => e.event === 'group:end')).toHaveLength(1);
    });

    it('writes the first line herself when it started with nothing said, then the others answer', async () => {
      const { u, sap, dawn, id } = await opened(null, null);
      const { service, events, drafts, prompts, pushes } = setup((system) =>
        system.includes('this is your first message in it')
          ? 'pho saturday, all of us?'
          : system.includes('You are Dawn')
            ? 'yes!! what time'
            : 'should not be asked',
      );

      service.opened(u, id, null, sap);
      await service.settled(id);

      const view = await groups.view(u, id);
      expect(
        view?.messages.map((m) => [m.speaker?.name ?? null, m.content]),
      ).toEqual([
        [null, 'Sap started the group'],
        ['Sap', 'pho saturday, all of us?'],
        ['Dawn', 'yes!! what time'],
      ]);

      expect(drafts).toEqual([`settle ${sap}`, `settle ${dawn}`]);
      expect(prompts[0]).toContain('you made this group');

      expect(pushes.map((p) => p.lines)).toEqual([
        [
          { name: 'Sap', content: 'pho saturday, all of us?' },
          { name: 'Dawn', content: 'yes!! what time' },
        ],
      ]);
      expect(events[events.length - 1].event).toBe('group:end');

      service.opened(u, id, null, sap);
      await service.settled(id);
      expect(
        (await groups.view(u, id))!.messages.filter(
          (m) => m.speaker?.name === 'Sap',
        ),
      ).toHaveLength(1);
    });

    it('does not open it when the user spoke first', async () => {
      const { u, sap, id } = await opened(null, null);
      const { service, events } = setup((system) =>
        system.includes('this is your first message in it')
          ? 'should not be asked'
          : 'in',
      );

      service.handleMessage(u, id, 'Dawn yes or no', 's', 'c');
      service.opened(u, id, null, sap);
      await service.settled(id);

      const sapLines = (await groups.view(u, id))!.messages.filter(
        (m) => m.speaker?.name === 'Sap' && m.kind === 'text',
      );

      expect(sapLines.length).toBeLessThanOrEqual(1);
      expect(events.filter((e) => e.event === 'group:end')).toHaveLength(1);
    });

    it('is gone with its group: a group closed in the pause answers nothing', async () => {
      const { u, id, opener, sap } = await opened('pho saturday?');
      const { service, drafts } = setup(() => 'hey');
      service.pace = {
        debounceMs: 0,
        openerMs: 50,
        typing: false,
        roughUp: false,
      };

      service.opened(u, id, opener, sap);
      service.closed(id);
      await new Promise((resolve) => setTimeout(resolve, 150));
      await service.settled(id);
      expect(drafts).toEqual([]);
    });

    it('keeps a session with an opener still in its pause', async () => {
      const { u, id, opener, sap } = await opened('pho saturday?');
      const { service } = setup(() => 'hey');
      service.pace = {
        debounceMs: 0,
        openerMs: 300,
        typing: false,
        roughUp: false,
      };

      service.opened(u, id, opener, sap);
      const later = Date.now() + 31 * 60 * 1000;
      expect(service.evictIdle(later)).toBe(0);
      await service.settled(id);
      expect(service.evictIdle(Date.now() + 31 * 60 * 1000)).toBe(1);
    });
  });

  describe('its session', () => {
    it('is let go after half an hour idle, and made again by the next line', async () => {
      const { u, sap, dawn } = await cast();
      const id = await groups.create(u, [sap, dawn], null);
      const { service } = setup((system) =>
        system.includes('You are Dawn') ? 'hey' : 'should not be asked',
      );

      service.handleMessage(u, id, 'Dawn hi', 's', 'c-1');
      await service.settled(id);
      expect(service.sessionsHeld).toBe(1);
      expect(service.evictIdle(Date.now() + 5 * 60 * 1000)).toBe(0);
      expect(service.evictIdle(Date.now() + 31 * 60 * 1000)).toBe(1);
      expect(service.sessionsHeld).toBe(0);

      service.handleMessage(u, id, 'Dawn again', 's', 'c-2');
      await service.settled(id);
      expect(
        (await groups.view(u, id))!.messages.filter(
          (m) => m.speaker?.name === 'Dawn',
        ),
      ).toHaveLength(2);
    });
  });

  describe('remembering', () => {
    const dawnAnswers = (system: string) =>
      system.includes('You are Dawn') ? 'hey' : 'should not be asked';

    it('writes each stretch to everyone in it once complete, only what each was there for', async () => {
      const { u, sap, dawn, blue } = await cast();
      const id = await groups.create(u, [sap, dawn], null);
      const { service, stored } = setup(dawnAnswers);
      service.chunk = { lines: 4 };

      service.handleMessage(u, id, 'Dawn hi', 's', 'c-1');
      await service.settled(id);

      expect(stored).toEqual([]);

      service.handleMessage(u, id, 'Dawn again', 's', 'c-2');
      await service.settled(id);
      expect(stored.map((w) => w.scope.companionId).sort()).toEqual(
        [dawn, sap].sort(),
      );
      for (const w of stored) {
        expect(w.scope).toEqual({
          userId: u,
          companionId: w.scope.companionId,
          conversationId: id,
          origin: 'group',
        });
        expect(w.chunkId).toBe(`group_${id}_1_${w.scope.companionId}`);
        expect(w.summary).toMatch(/^In the group chat "Dawn & Sap" with /);
        expect(w.summary).toMatch(/\n(Robin|Them): Dawn hi\n/);
      }

      expect(
        stored.find((w) => w.scope.companionId === dawn)?.summary,
      ).toContain('\nYou: hey');
      expect(
        stored.find((w) => w.scope.companionId === sap)?.summary,
      ).toContain('\nDawn: hey');

      service.handleMessage(u, id, 'Dawn more', 's', 'c-3');
      await service.settled(id);
      expect(stored).toHaveLength(2);

      await groups.addMember(u, id, blue);
      service.handleMessage(u, id, 'Dawn once more', 's', 'c-4');
      await service.settled(id);
      const second = stored.filter((w) => w.chunkId.includes('_2_'));
      expect(second.map((w) => w.scope.companionId).sort()).toEqual(
        [blue, dawn, sap].sort(),
      );
      const blues = second.find((w) => w.scope.companionId === blue)!.summary;
      expect(blues).not.toContain('Dawn more');
      expect(blues).toContain('Dawn once more');
    });

    it('reads her own claims out of a stretch, and nobody else’s', async () => {
      const { u, sap, dawn } = await cast();
      const id = await groups.create(u, [sap, dawn], null);
      const { service, extractions, recorded } = setup(dawnAnswers);
      service.chunk = { lines: 4 };

      service.handleMessage(u, id, 'Dawn hi', 's', 'c-1');
      await service.settled(id);
      service.handleMessage(u, id, 'Dawn again', 's', 'c-2');
      await service.settled(id);

      expect(extractions.map((e) => e.me)).toEqual(['Dawn']);
      expect(extractions[0].others).toEqual(['Sap']);
      expect(extractions[0].lines).toEqual([
        expect.stringMatching(/^(Robin|Them): Dawn hi$/),
        'You: hey',
        expect.stringMatching(/^(Robin|Them): Dawn again$/),
        'You: hey',
      ]);

      expect(recorded).toEqual([
        {
          userId: u,
          companionId: dawn,
          conversationId: null,
          batchId: `group_${id}_1_${dawn}`,
          claims: ['You have a dog, Dawn said.'],
          groupId: id,
        },
      ]);
    });

    it('remembers a photograph she sent as what it showed', async () => {
      const { u, sap, dawn } = await cast();
      const id = await groups.create(u, [sap, dawn], null);
      const { service, stored } = setup(dawnAnswers);
      service.chunk = { lines: 4 };
      await groups.insert(id, u, {
        companionId: dawn,
        kind: 'text',
        content: '',
        attachments: [
          {
            url: 'https://cdn.example/desk.png',
            name: 'desk.png',
            size: 9,
            isImage: true,
            isVideo: false,
            description: 'my desk',
          },
        ],
      });

      service.handleMessage(u, id, 'Dawn nice', 's', 'c-1');
      await service.settled(id);
      service.handleMessage(u, id, 'Dawn right?', 's', 'c-2');
      await service.settled(id);

      expect(
        stored.find((w) => w.scope.companionId === sap)?.summary,
      ).toContain('\nDawn: (sent a photo: my desk)\n');
      expect(
        stored.find((w) => w.scope.companionId === dawn)?.summary,
      ).toContain('\nYou: (sent a photo: my desk)\n');
    });

    it('tries a stretch again when the memory store was down', async () => {
      const { u, sap, dawn } = await cast();
      const id = await groups.create(u, [sap, dawn], null);
      const { service, stored, memory } = setup(dawnAnswers);
      service.chunk = { lines: 4 };

      service.handleMessage(u, id, 'Dawn hi', 's', 'c-1');
      await service.settled(id);
      memory.down = true;
      service.handleMessage(u, id, 'Dawn again', 's', 'c-2');
      await service.settled(id);
      expect(stored).toEqual([]);

      memory.down = false;
      service.handleMessage(u, id, 'Dawn more', 's', 'c-3');
      await service.settled(id);
      expect(stored.map((w) => w.chunkId).sort()).toEqual(
        [`group_${id}_1_${dawn}`, `group_${id}_1_${sap}`].sort(),
      );
    });

    it('lets a private group draw on what happened in groups, and nothing else', async () => {
      const { u, sap, dawn } = await cast();
      const id = await groups.create(u, [sap, dawn], null);
      const { service, retrieves } = setup(dawnAnswers);

      await groups.saveSettings(u, { groupPrivacy: 'private' });
      service.handleMessage(u, id, 'Dawn hi', 's', 'c-1');
      await service.settled(id);
      expect(retrieves).toEqual([{ maxResults: 5, origin: 'group' }]);

      await groups.saveSettings(u, { groupPrivacy: 'realistic' });
      service.handleMessage(u, id, 'Dawn again', 's', 'c-2');
      await service.settled(id);
      expect(retrieves[1]).toEqual({ maxResults: 5 });
    });
  });

  describe('news dropped in a group', () => {
    const HOUR = 60 * 60 * 1000;
    const calm = {
      warmth: 70,
      energy: 70,
      guard: 20,
      playfulness: 50,
      frustration: 10,
      valence: 60,
      intensity: 40,
      inhibition: 20,
      closeness: 10,
      trustScore: 0.6,
      familiarity: 0.3,
      interactionCount: 5,
      userEmotionProfile: {},
      recentBids: [],
      askedForSpaceAge: null,
      hurtAge: null,
      rivalAge: null,
    };

    function afternoonZone(): string {
      const ahead = ((14 - new Date().getUTCHours() + 36) % 24) - 12;
      if (ahead === 0) return 'Etc/UTC';
      return ahead > 0 ? `Etc/GMT-${ahead}` : `Etc/GMT+${-ahead}`;
    }

    async function age(groupId: string, ms: number) {
      const by = `${Math.round(ms / 1000)} seconds`;
      await h.db.execute(
        sql`update group_messages set created_at = created_at - ${by}::interval where group_id = ${groupId}`,
      );
      await h.db.execute(
        sql`update group_chats set last_message_at = last_message_at - ${by}::interval where id = ${groupId}`,
      );
    }

    const newsAndAnswer = (system: string) =>
      system.includes('you have news for the group')
        ? 'guess what. got the job'
        : system.includes('You are Dawn')
          ? 'no way!! congrats'
          : 'should not be asked';

    async function newsroom(
      reply: Parameters<typeof setup>[0] = newsAndAnswer,
    ) {
      const { u, sap, dawn } = await cast();
      await h.db
        .update(schema.users)
        .set({ timezone: afternoonZone() })
        .where(eq(schema.users.id, u));
      const id = await groups.create(u, [sap, dawn], null);
      const made = setup(reply);
      made.service.handleMessage(u, id, 'Dawn hi', 's', 'c-0');
      await made.service.settled(id);
      await age(id, 6 * HOUR);
      const eventId = `ev-${id}`;
      await h.db.insert(schema.dailyEvents).values({
        id: eventId,
        userId: u,
        companionId: sap,
        date: new Date().toISOString().slice(0, 10),
        activity: 'got the job',
        emotionalWeight: 9,
      });
      const news = new GroupNewsService(
        h.db,
        groups,
        made.service,
        {
          restingNow: () =>
            Promise.resolve({
              resting: false,
              localHour: 14,
              homeTimezone: 'America/Chicago',
            }),
        } as never,
        { isMuted: () => Promise.resolve(false) } as never,
        {
          settledState: () => Promise.resolve({ ...calm }),
          getConfig: () => Promise.resolve(DEFAULT_EMOTION_CONFIG),
        } as never,
        {
          untoldEvents: async (userId: string, companionId: string) => {
            const events = await h.db
              .select()
              .from(schema.dailyEvents)
              .where(eq(schema.dailyEvents.companionId, companionId));
            const told = new Set(
              (
                await h.db
                  .select({ eventId: schema.dailyEventDisclosures.eventId })
                  .from(schema.dailyEventDisclosures)
                  .where(eq(schema.dailyEventDisclosures.userId, userId))
              ).map((r) => r.eventId),
            );
            return events.filter((e) => !told.has(e.id));
          },
          markEventsOffered: () => Promise.resolve(),
        } as never,
      );
      return { ...made, u, sap, dawn, id, news, eventId };
    }

    it('drops her news where the user has been writing, and the others answer, once', async () => {
      const {
        u,
        sap,
        dawn,
        id,
        news,
        service,
        pushes,
        drafts,
        prompts,
        eventId,
      } = await newsroom();
      news.roll = () => () => 0;

      expect(await news.sweep()).toBe(1);
      await service.settled(id);

      const view = await groups.view(u, id);
      const said = view!.messages
        .filter((m) => m.kind === 'text')
        .map((m) => [m.speaker?.name ?? null, m.content]);
      expect(said.slice(-2)).toEqual([
        ['Sap', 'guess what. got the job'],
        ['Dawn', 'no way!! congrats'],
      ]);
      expect(
        prompts.some((p) =>
          p.includes('you have news for the group -- got the job'),
        ),
      ).toBe(true);

      expect(drafts.slice(-2)).toEqual([`settle ${sap}`, `settle ${dawn}`]);

      const [row] = await h.db
        .select()
        .from(schema.companionInitiations)
        .where(eq(schema.companionInitiations.userId, u));
      expect(row).toMatchObject({
        companionId: sap,
        reason: 'daily_event',
        sourceEventId: eventId,
        dedupeKey: eventId,
        groupId: id,
      });
      const hers = view!.messages.find(
        (m) => m.kind === 'text' && m.speaker?.companionId === sap,
      )!;
      expect(row.groupMessageId).toBe(hers.id);
      expect(
        await h.db
          .select()
          .from(schema.dailyEventDisclosures)
          .where(eq(schema.dailyEventDisclosures.eventId, eventId)),
      ).toHaveLength(1);

      expect(pushes[pushes.length - 1].lines).toEqual([
        { name: 'Sap', content: 'guess what. got the job' },
        { name: 'Dawn', content: 'no way!! congrats' },
      ]);

      await age(id, 6 * HOUR);
      expect(await news.sweep()).toBe(0);
    });

    it('is never time she spent on her work: the room has nothing of it to talk from', async () => {
      const { id, news, eventId } = await newsroom();
      news.roll = () => () => 0;

      await h.db
        .update(schema.dailyEvents)
        .set({
          activity: 'You spent an hour on the set list.',
          craftId: 'margo-setlist',
        })
        .where(eq(schema.dailyEvents.id, eventId));
      await age(id, 6 * HOUR);
      expect(await news.sweep()).toBe(0);
    });

    it('stays out while the group is talking, and when the user is waiting there', async () => {
      const { u, id, news, service } = await newsroom();
      news.roll = () => () => 0;

      service.handleMessage(u, id, 'Dawn, more', 's', 'c-1');
      await service.settled(id);
      expect(await news.sweep()).toBe(0);

      await age(id, 6 * HOUR);
      await groups.insert(id, u, {
        companionId: null,
        kind: 'text',
        content: 'anyone?',
      });
      await age(id, 6 * HOUR);
      expect(await news.sweep()).toBe(0);
    });

    it('goes one-to-one instead when they talk to her more there', async () => {
      const { u, sap, id, news } = await newsroom();
      news.roll = () => () => 0;
      const [conv] = await h.db
        .select({ id: schema.conversations.id })
        .from(schema.conversations)
        .where(
          and(
            eq(schema.conversations.userId, u),
            eq(schema.conversations.companionId, sap),
          ),
        );

      await h.db.insert(schema.messages).values([
        {
          conversationId: conv.id,
          role: 'user',
          content: 'hey you',
          createdAt: new Date(Date.now() - 5 * HOUR),
        },
        {
          conversationId: conv.id,
          role: 'assistant',
          content: 'hey yourself',
          createdAt: new Date(Date.now() - 4 * HOUR),
        },
      ]);
      expect(await news.sweep()).toBe(0);
      expect(
        (await groups.view(u, id))!.messages.filter(
          (m) => m.speaker?.companionId === sap,
        ),
      ).toHaveLength(0);
    });

    it('keeps the ledger when the group is deleted', async () => {
      const { u, id, news, service, eventId } = await newsroom();
      news.roll = () => () => 0;
      expect(await news.sweep()).toBe(1);
      await service.settled(id);
      expect(await groups.remove(u, id)).toBe(true);
      const [row] = await h.db
        .select()
        .from(schema.companionInitiations)
        .where(eq(schema.companionInitiations.userId, u));
      expect(row.dedupeKey).toBe(eventId);
      expect(row.groupId).toBeNull();
      expect(row.groupMessageId).toBeNull();
    });

    it('spends her cooldown once, whichever path spends it first', async () => {
      const { u, sap, dawn, id, eventId } = await newsroom();
      const first = await groups.insertNews({
        groupId: id,
        userId: u,
        companionId: sap,
        texts: ['one', 'two'],
        reason: 'daily_event',
        eventId,
        dedupeKey: eventId,
      });
      expect(first?.lines.map((l) => l.content)).toEqual(['one', 'two']);

      const other = await groups.create(u, [sap, dawn], 'Other');
      expect(
        await groups.insertNews({
          groupId: other,
          userId: u,
          companionId: sap,
          texts: ['three'],
          reason: 'life_news',
          eventId: null,
          dedupeKey: 'life:x',
        }),
      ).toBeNull();

      expect(
        await groups.insertNews({
          groupId: id,
          userId: u,
          companionId: dawn,
          texts: ['me too'],
          reason: 'life_news',
          eventId: null,
          dedupeKey: 'life:d',
        }),
      ).toBeNull();

      await h.db.execute(
        sql`update companion_initiations set created_at = created_at - interval '25 hours' where user_id = ${u}`,
      );
      expect(
        await groups.insertNews({
          groupId: id,
          userId: u,
          companionId: sap,
          texts: ['again'],
          reason: 'daily_event',
          eventId,
          dedupeKey: eventId,
        }),
      ).toBeNull();
      expect(
        (
          await groups.insertNews({
            groupId: id,
            userId: u,
            companionId: sap,
            texts: ['three'],
            reason: 'life_news',
            eventId: null,
            dedupeKey: 'life:x',
          })
        )?.lines.map((l) => l.content),
      ).toEqual(['three']);
    });

    it('drops nothing over a line it has not seen, or past a gate that closed meanwhile', async () => {
      const { u, sap, id, service, eventId } = await newsroom();
      const decision = {
        reason: 'daily_event' as const,
        eventId,
        dedupeKey: eventId,
        because: 'got the job',
      };
      const lastSeq = (await groups.view(u, id))!.messages.at(-1)!.seq;
      const allowed = () => Promise.resolve(null);
      expect(
        await service.news({
          userId: u,
          groupId: id,
          companionId: sap,
          decision,
          expectedLastSeq: lastSeq - 1,
          stillAllowed: allowed,
        }),
      ).toBe(false);
      expect(
        await service.news({
          userId: u,
          groupId: id,
          companionId: sap,
          decision,
          expectedLastSeq: lastSeq,
          stillAllowed: () => Promise.resolve('the companion is resting'),
        }),
      ).toBe(false);
      expect(
        await h.db
          .select()
          .from(schema.companionInitiations)
          .where(eq(schema.companionInitiations.userId, u)),
      ).toEqual([]);

      expect(
        await service.news({
          userId: u,
          groupId: id,
          companionId: sap,
          decision,
          expectedLastSeq: lastSeq,
          stillAllowed: allowed,
        }),
      ).toBe(true);
      await service.settled(id);
    });

    it('lets the user’s turn read it when they get in while she writes', async () => {
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      let writing!: () => void;
      const started = new Promise<void>((resolve) => (writing = resolve));
      const { u, id, news, service, pushes } = await newsroom(
        async (system) => {
          if (system.includes('you have news for the group')) {
            writing();
            await held;
            return 'guess what. got the job';
          }
          return system.includes('You are Dawn')
            ? 'hey'
            : 'should not be asked';
        },
      );
      news.roll = () => () => 0;

      const sweeping = news.sweep();
      await started;
      service.handleMessage(u, id, 'Dawn you there?', 's', 'c-9');

      await landed(u, id, 'Dawn you there?');
      release();
      expect(await sweeping).toBe(1);
      await service.settled(id);

      const texts = (await groups.view(u, id))!.messages
        .filter((m) => m.kind === 'text')
        .map((m) => [m.speaker?.name ?? null, m.content]);

      expect(texts.slice(-3)).toEqual([
        [null, 'Dawn you there?'],
        ['Sap', 'guess what. got the job'],
        ['Dawn', 'hey'],
      ]);
      expect(
        pushes.find((p) =>
          p.lines.some((l) => l.content === 'guess what. got the job'),
        )!.lines,
      ).toEqual([{ name: 'Sap', content: 'guess what. got the job' }]);
    });
  });
});
