import { randomUUID } from 'node:crypto';

import { and, eq } from 'drizzle-orm';

import { companionFound, conversations, messages } from '../../db/schema';
import { MessageRepository } from '../../src/database/message.repository';
import {
  FoundRepository,
  FoundSeed,
  linkAttachment,
} from '../../src/found/found.repository';
import { Harness, harness } from './harness';

let h: Harness;
let repo: FoundRepository;
let userId: string;
let companionId: string;

const HOUR = 60 * 60 * 1000;

beforeAll(async () => {
  h = await harness();
  repo = new FoundRepository(h.db);
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  await h.reset();
  ({ userId, companionId } = await h.somebody());
});

const seed: FoundSeed = {
  link: {
    url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    provider: 'youtube',
    embedId: 'dQw4w9WgXcQ',
    host: 'youtube.com',
  },
  title: 'Lighthouse (Live)',
  thumbnail: 'https://i.ytimg.com/x.jpg',
  why: 'I keep hearing it and it sounds like their week.',
};

describe('keeping something to send', () => {
  it('keeps one, and only one, per pair', async () => {
    const kept = await repo.keep(userId, companionId, seed);
    expect(kept).toMatchObject({ status: 'kept', provider: 'youtube' });
    expect(
      await repo.keep(userId, companionId, {
        ...seed,
        link: { ...seed.link, url: 'https://example.com/other' },
      }),
    ).toBeNull();
  });

  it('never keeps the same URL twice for a pair, even after it was sent', async () => {
    const kept = await repo.keep(userId, companionId, seed);
    const [conversation] = await h.db
      .insert(conversations)
      .values({ userId, companionId })
      .returning({ id: conversations.id });
    const [message] = await h.db
      .insert(messages)
      .values({
        conversationId: conversation.id,
        role: 'assistant',
        content: 'this',
      })
      .returning({ id: messages.id });
    expect(await repo.markShared(kept!.id, message.id, new Date())).toBe(true);
    expect(await repo.keep(userId, companionId, seed)).toBeNull();
    expect(await repo.knownUrls(userId, companionId)).toEqual(
      new Set([seed.link.url]),
    );
  });

  it('is sent once', async () => {
    const kept = await repo.keep(userId, companionId, seed);
    const [conversation] = await h.db
      .insert(conversations)
      .values({ userId, companionId })
      .returning({ id: conversations.id });
    const [message] = await h.db
      .insert(messages)
      .values({
        conversationId: conversation.id,
        role: 'assistant',
        content: 'this',
      })
      .returning({ id: messages.id });
    expect(await repo.markShared(kept!.id, message.id, new Date())).toBe(true);
    expect(await repo.markShared(kept!.id, message.id, new Date())).toBe(false);
    const [row] = await h.db
      .select()
      .from(companionFound)
      .where(eq(companionFound.id, kept!.id));
    expect(row).toMatchObject({
      status: 'shared',
      sharedInMessageId: message.id,
    });
    expect(await repo.kept(userId, companionId)).toBeNull();
  });

  it('drops what went stale, and frees the slot', async () => {
    await repo.keep(
      userId,
      companionId,
      seed,
      new Date(Date.now() - 8 * 24 * HOUR),
    );
    expect(await repo.dropStale()).toBe(1);
    expect(await repo.kept(userId, companionId)).toBeNull();
    expect((await repo.recent(userId, companionId))[0]).toMatchObject({
      status: 'dropped',
    });
  });

  it('becomes a link attachment the client can play', async () => {
    const kept = await repo.keep(userId, companionId, seed);
    expect(linkAttachment(kept!)).toEqual({
      kind: 'link',
      url: seed.link.url,
      name: 'Lighthouse (Live)',
      size: 0,
      isImage: false,
      isVideo: false,
      title: 'Lighthouse (Live)',
      thumbnail: 'https://i.ytimg.com/x.jpg',
      provider: 'youtube',
      embedId: 'dQw4w9WgXcQ',
    });
  });
});

describe('a find past its time', () => {
  it('is not kept, not sendable, and does not block a new one', async () => {
    const stale = await repo.keep(
      userId,
      companionId,
      seed,
      new Date(Date.now() - 8 * 24 * HOUR),
    );

    expect(await repo.kept(userId, companionId)).toBeNull();
    const [conversation] = await h.db
      .insert(conversations)
      .values({ userId, companionId })
      .returning({ id: conversations.id });
    const [message] = await h.db
      .insert(messages)
      .values({
        conversationId: conversation.id,
        role: 'assistant',
        content: 'this',
      })
      .returning({ id: messages.id });
    expect(await repo.markShared(stale!.id, message.id, new Date())).toBe(
      false,
    );

    expect(
      await repo.keep(userId, companionId, {
        ...seed,
        link: { ...seed.link, url: 'https://example.com/fresh' },
      }),
    ).not.toBeNull();
  });
});

describe('which pairs a sweep looks at', () => {
  it('goes by the messages, not by a conversation timestamp nothing refreshes', async () => {
    const messagesRepo = new MessageRepository(h.db);
    const DAY = 24 * HOUR;
    const [old] = await h.db
      .insert(conversations)
      .values({
        userId,
        companionId,
        createdAt: new Date(Date.now() - 40 * DAY),
        updatedAt: new Date(Date.now() - 40 * DAY),
      })
      .returning({ id: conversations.id });
    await h.db.insert(messages).values({
      conversationId: old.id,
      role: 'user',
      content: 'still here',
    });
    const quiet = await h.somebody();
    await h.db.insert(conversations).values({
      userId: quiet.userId,
      companionId: quiet.companionId,
    });
    expect(await messagesRepo.activePairs(7 * DAY)).toEqual([
      { userId, companionId },
    ]);
  });

  it('counts what they said, not what she sent to somebody who stopped answering', async () => {
    const messagesRepo = new MessageRepository(h.db);
    const DAY = 24 * HOUR;
    const [gone] = await h.db
      .insert(conversations)
      .values({ userId, companionId })
      .returning({ id: conversations.id });

    await h.db.insert(messages).values([
      {
        conversationId: gone.id,
        role: 'user',
        content: 'talk soon',
        createdAt: new Date(Date.now() - 30 * DAY),
      },
      { conversationId: gone.id, role: 'assistant', content: 'you around?' },
    ]);
    expect(await messagesRepo.activePairs(7 * DAY)).toEqual([]);
  });
});

describe('a link sent from inside a reply', () => {
  async function aMessage(): Promise<string> {
    const existing = await h.db
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(
          eq(conversations.userId, userId),
          eq(conversations.companionId, companionId),
        ),
      );
    const conversationId =
      existing[0]?.id ??
      (
        await h.db
          .insert(conversations)
          .values({ userId, companionId })
          .returning({ id: conversations.id })
      )[0].id;
    const [message] = await h.db
      .insert(messages)
      .values({ conversationId, role: 'assistant', content: 'this one' })
      .returning({ id: messages.id });
    return message.id;
  }

  it('is recorded as already shared, citing the message, inside its transaction', async () => {
    const messageId = await aMessage();
    const recorded = await h.db.transaction((tx) =>
      tx.transaction((savepoint) =>
        repo.record(savepoint, { userId, companionId }, seed, messageId),
      ),
    );
    expect(recorded).toBe(true);
    const [row] = await h.db
      .select()
      .from(companionFound)
      .where(eq(companionFound.url, seed.link.url));
    expect(row).toMatchObject({
      status: 'shared',
      sharedInMessageId: messageId,
      why: seed.why,
    });
    expect(await repo.kept(userId, companionId)).toBeNull();
    expect((await repo.recent(userId, companionId))[0].id).toBe(row.id);
  });

  it('is not recorded twice, and the first citation stands', async () => {
    const first = await aMessage();
    const second = await aMessage();
    expect(await repo.record(h.db, { userId, companionId }, seed, first)).toBe(
      true,
    );
    expect(await repo.record(h.db, { userId, companionId }, seed, second)).toBe(
      false,
    );
    const [row] = await h.db
      .select()
      .from(companionFound)
      .where(eq(companionFound.url, seed.link.url));
    expect(row.sharedInMessageId).toBe(first);
  });

  it('turns a find the finder kept meanwhile into a shared one, so initiation does not send it again', async () => {
    const kept = await repo.keep(userId, companionId, seed);
    const messageId = await aMessage();
    expect(
      await repo.record(
        h.db,
        { userId, companionId },

        { ...seed, why: 'Said in the moment.' },
        messageId,
      ),
    ).toBe(true);
    const [row] = await h.db
      .select()
      .from(companionFound)
      .where(eq(companionFound.id, kept!.id));
    expect(row).toMatchObject({
      status: 'shared',
      sharedInMessageId: messageId,
      why: 'Said in the moment.',
    });
    expect(await repo.kept(userId, companionId)).toBeNull();

    expect(
      await repo.keep(userId, companionId, {
        ...seed,
        link: { ...seed.link, url: 'https://example.com/next' },
      }),
    ).not.toBeNull();
  });

  it('loses the record and never the message when the record cannot be written', async () => {
    const messagesRepo = new MessageRepository(h.db);
    const [conversation] = await h.db
      .insert(conversations)
      .values({ userId, companionId })
      .returning({ id: conversations.id });
    const [seq] = await messagesRepo.insertMany(
      [{ conversationId: conversation.id, role: 'assistant', content: 'this' }],
      undefined,

      async (tx, inserted) => {
        expect(inserted).toHaveLength(1);
        try {
          await tx.transaction((savepoint) =>
            repo.record(savepoint, { userId, companionId }, seed, randomUUID()),
          );
        } catch {
          void 0;
        }
      },
    );
    expect(seq).toBeGreaterThan(0);
    const saved = await h.db
      .select({ id: messages.id })
      .from(messages)
      .where(eq(messages.conversationId, conversation.id));
    expect(saved).toHaveLength(1);
    expect(await h.db.select().from(companionFound)).toHaveLength(0);
  });
});
