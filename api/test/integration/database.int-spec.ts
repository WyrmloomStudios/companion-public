import { and, eq, isNotNull, sql } from 'drizzle-orm';

import { conversations, messages } from '../../db/schema';
import {
  MESSAGE_ORDER_LOCK,
  MessageRepository,
} from '../../src/database/message.repository';
import {
  Harness,
  assertDisposable,
  harness,
  migrationFiles,
  testDatabaseUrl,
} from './harness';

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

describe('the guard that stops this running anywhere real', () => {
  it('derives a disposable name from the development one', () => {
    expect(testDatabaseUrl('postgresql://localhost:5432/companion')).toBe(
      'postgresql://localhost:5432/companion_test',
    );
  });

  it('is idempotent', () => {
    const once = testDatabaseUrl('postgresql://example.test:5432/companion');
    expect(testDatabaseUrl(once)).toBe(once);
  });

  it('refuses a name that is not disposable', () => {
    expect(() =>
      assertDisposable('postgresql://localhost:5432/companion'),
    ).toThrow(/must end in "_test"/);
  });

  it('accepts the one it derived', () => {
    expect(() => assertDisposable(testDatabaseUrl())).not.toThrow();
  });

  it('says so rather than guessing when there is nothing to derive from', () => {
    expect(() => testDatabaseUrl('')).toThrow(/DATABASE_URL is not set/);
    expect(() => testDatabaseUrl('   ')).toThrow(/DATABASE_URL is not set/);
  });

  it('uses the environment when called with no argument', () => {
    expect(testDatabaseUrl()).toMatch(/_test$/);
  });

  it('is connected to the disposable database', async () => {
    const [row] = (
      await h.db.execute<{ name: string }>(
        sql`select current_database() as name`,
      )
    ).rows;

    expect(row.name).toMatch(/_test$/);
  });
});

describe('the migrations', () => {
  it('have all been applied, so the schema is the committed one', async () => {
    const [{ n }] = (
      await h.db.execute<{ n: number }>(
        sql`select count(*)::int as n from drizzle.__drizzle_migrations`,
      )
    ).rows;

    expect(Number(n)).toBe(migrationFiles().length);
  });
});

describe('reset', () => {
  it('leaves no rows behind', async () => {
    const { userId, companionId } = await h.somebody();
    await h.db.insert(conversations).values({ userId, companionId });

    await h.reset();

    const [{ n }] = (
      await h.db.execute<{ n: number }>(
        sql`select count(*)::int as n from conversations`,
      )
    ).rows;
    expect(Number(n)).toBe(0);
  });

  it('keeps the migration journal', async () => {
    await h.reset();
    const [{ n }] = (
      await h.db.execute<{ n: number }>(
        sql`select count(*)::int as n from drizzle.__drizzle_migrations`,
      )
    ).rows;
    expect(Number(n)).toBe(migrationFiles().length);
  });
});

describe('message order is commit order', () => {
  async function pair() {
    const { userId, companionId } = await h.somebody();
    const [conversation] = await h.db
      .insert(conversations)
      .values({ userId, companionId })
      .returning({ id: conversations.id });
    return conversation.id;
  }

  const lock = (conversationId: string) =>
    sql`select pg_advisory_xact_lock(${MESSAGE_ORDER_LOCK}, hashtext(${conversationId}))`;

  it('lets a later sequence commit first when nobody takes the lock', async () => {
    const conversationId = await pair();
    const committed: string[] = [];

    const held = h.db.transaction(async (tx) => {
      const [hers] = await tx
        .insert(messages)
        .values({ conversationId, role: 'assistant', content: 'hers' })
        .returning({ seq: messages.seq });

      await new Promise((resolve) => setTimeout(resolve, 250));
      committed.push('hers');
      return hers.seq;
    });

    const theirs = await new Promise<number>((resolve) => {
      setTimeout(() => {
        void h.other
          .insert(messages)
          .values({ conversationId, role: 'user', content: 'theirs' })
          .returning({ seq: messages.seq })
          .then(([row]) => {
            committed.push('theirs');
            resolve(row.seq);
          });
      }, 50);
    });

    const hers = await held;

    expect(hers).toBeLessThan(theirs);

    expect(committed).toEqual(['theirs', 'hers']);
  });

  it('makes the second writer wait when both take it', async () => {
    const conversationId = await pair();
    const committed: string[] = [];

    const held = h.db.transaction(async (tx) => {
      await tx.execute(lock(conversationId));
      const [hers] = await tx
        .insert(messages)
        .values({ conversationId, role: 'assistant', content: 'hers' })
        .returning({ seq: messages.seq });

      await new Promise((resolve) => setTimeout(resolve, 250));
      committed.push('hers');
      return hers.seq;
    });

    const waiting = new Promise<number>((resolve) => {
      setTimeout(() => {
        void h.other
          .transaction(async (tx) => {
            await tx.execute(lock(conversationId));
            const [row] = await tx
              .insert(messages)
              .values({ conversationId, role: 'user', content: 'theirs' })
              .returning({ seq: messages.seq });
            return row.seq;
          })
          .then((seq) => {
            committed.push('theirs');
            resolve(seq);
          });
      }, 50);
    });

    const hers = await held;
    const theirs = await waiting;

    expect(hers).toBeLessThan(theirs);
    expect(committed).toEqual(['hers', 'theirs']);
  });

  it('does not serialise two different conversations', async () => {
    const [first, second] = [await pair(), await pair()];

    const started = Date.now();
    await Promise.all(
      [first, second].map((conversationId) =>
        h.db.transaction(async (tx) => {
          await tx.execute(lock(conversationId));
          await new Promise((resolve) => setTimeout(resolve, 200));
        }),
      ),
    );

    expect(Date.now() - started).toBeLessThan(380);
  });
});

describe('somebody', () => {
  it('makes a user and a companion that can hold a conversation', async () => {
    const { userId, companionId } = await h.somebody();

    const [conversation] = await h.db
      .insert(conversations)
      .values({ userId, companionId })
      .returning({ id: conversations.id });

    const [row] = await h.db
      .select({ userId: conversations.userId })
      .from(conversations)
      .where(eq(conversations.id, conversation.id));

    expect(row.userId).toBe(userId);
  });

  it('makes a different one each time, so tests cannot collide', async () => {
    const one = await h.somebody();
    const other = await h.somebody();
    expect(one.companionId).not.toBe(other.companionId);
  });
});

describe('a claim attached to an insert', () => {
  async function conversation() {
    const { userId, companionId } = await h.somebody();
    const [row] = await h.db
      .insert(conversations)
      .values({ userId, companionId })
      .returning({ id: conversations.id });
    return row.id;
  }

  const repo = () => new MessageRepository(h.db);

  const saved = async (conversationId: string) =>
    (
      await h.db
        .select({ content: messages.content })
        .from(messages)
        .where(eq(messages.conversationId, conversationId))
    ).map((row) => row.content);

  it('runs the record when the claim holds', async () => {
    const conversationId = await conversation();
    const recorded: string[] = [];

    const seqs = await repo().insertMany(
      [{ conversationId, role: 'assistant', content: 'did you ever?' }],
      {
        claim: () => Promise.resolve(true),
        record: (_tx, inserted) => {
          recorded.push(inserted[0].id);
          return Promise.resolve();
        },
      },
    );

    expect(seqs).toHaveLength(1);
    expect(recorded).toHaveLength(1);
    expect(await saved(conversationId)).toEqual(['did you ever?']);
  });

  it('still inserts the message when the claim is lost', async () => {
    const conversationId = await conversation();
    const recorded: string[] = [];

    const seqs = await repo().insertMany(
      [{ conversationId, role: 'assistant', content: 'did you ever?' }],
      {
        claim: () => Promise.resolve(false),
        record: (_tx, inserted) => {
          recorded.push(inserted[0].id);
          return Promise.resolve();
        },
      },
    );

    expect(seqs).toHaveLength(1);
    expect(await saved(conversationId)).toEqual(['did you ever?']);

    expect(recorded).toEqual([]);
  });

  it('rolls the message back if the record fails', async () => {
    const conversationId = await conversation();

    await expect(
      repo().insertMany(
        [{ conversationId, role: 'assistant', content: 'did you ever?' }],
        {
          claim: () => Promise.resolve(true),
          record: () => Promise.reject(new Error('no')),
        },
      ),
    ).rejects.toThrow('no');

    expect(await saved(conversationId)).toEqual([]);
  });
});

describe('describing an attachment after looking at it', () => {
  const repo = () => new MessageRepository(h.db);

  const picture = (over: Record<string, unknown> = {}) => ({
    url: 'http://localhost:3000/dev/files/a.jpg',
    name: 'a.jpg',
    size: 1024,
    isImage: true,
    isVideo: false,
    ...over,
  });

  async function withPicture(attachments: ReturnType<typeof picture>[]) {
    const { userId, companionId } = await h.somebody();
    const [conversation] = await h.db
      .insert(conversations)
      .values({ userId, companionId })
      .returning({ id: conversations.id });

    const [message] = await h.db
      .insert(messages)
      .values({
        conversationId: conversation.id,
        role: 'user',
        content: 'look at this',
        attachments,
      })
      .returning({ id: messages.id });

    return message.id;
  }

  const attachmentsOf = async (id: string) => {
    const [row] = await h.db
      .select({ attachments: messages.attachments })
      .from(messages)
      .where(eq(messages.id, id));
    return row.attachments ?? [];
  };

  it('writes the description onto the picture it looked at', async () => {
    const id = await withPicture([picture()]);

    await repo().describeAttachment(
      id,
      'http://localhost:3000/dev/files/a.jpg',
      'a woman in a yellow top in front of red curtains',
    );

    expect((await attachmentsOf(id))[0].description).toBe(
      'a woman in a yellow top in front of red curtains',
    );
  });

  it('describes only the one it was asked about', async () => {
    const id = await withPicture([
      picture({ url: 'http://x/dev/files/one.jpg', name: 'one.jpg' }),
      picture({ url: 'http://x/dev/files/two.jpg', name: 'two.jpg' }),
    ]);

    await repo().describeAttachment(
      id,
      'http://x/dev/files/two.jpg',
      'the second one',
    );

    const held = await attachmentsOf(id);
    expect(held[0].description).toBeUndefined();
    expect(held[1].description).toBe('the second one');
  });

  it('leaves a description that is already there', async () => {
    const id = await withPicture([
      picture({ description: 'the first answer' }),
    ]);

    await repo().describeAttachment(
      id,
      'http://localhost:3000/dev/files/a.jpg',
      'a different answer',
    );

    expect((await attachmentsOf(id))[0].description).toBe('the first answer');
  });

  it('does nothing for a url the row does not hold', async () => {
    const id = await withPicture([picture()]);

    await repo().describeAttachment(
      id,
      'http://x/dev/files/nope.jpg',
      'nothing',
    );

    expect((await attachmentsOf(id))[0].description).toBeUndefined();
  });

  it('does nothing when there is nothing to describe', async () => {
    const { userId, companionId } = await h.somebody();
    const [conversation] = await h.db
      .insert(conversations)
      .values({ userId, companionId })
      .returning({ id: conversations.id });
    const [bare] = await h.db
      .insert(messages)
      .values({ conversationId: conversation.id, role: 'user', content: 'hey' })
      .returning({ id: messages.id });

    await expect(
      repo().describeAttachment(bare.id, 'http://x/dev/files/a.jpg', 'x'),
    ).resolves.toBeUndefined();
  });

  it('does nothing for a message that does not exist', async () => {
    await expect(
      repo().describeAttachment(
        '00000000-0000-4000-8000-000000000000',
        'http://x/dev/files/a.jpg',
        'x',
      ),
    ).resolves.toBeUndefined();
  });

  it('does not lose a description to a concurrent write on the same row', async () => {
    const one = 'http://x/dev/files/one.jpg';
    const two = 'http://x/dev/files/two.jpg';
    const id = await withPicture([
      picture({ url: one, name: 'one.jpg' }),
      picture({ url: two, name: 'two.jpg' }),
    ]);

    let locked = (): void => undefined;
    const holdsTheRow = new Promise<void>((resolve) => {
      locked = resolve;
    });
    let release = (): void => undefined;
    const letGo = new Promise<void>((resolve) => {
      release = resolve;
    });

    const holding = h.other.transaction(async (tx) => {
      await tx
        .update(messages)
        .set({
          attachments: [
            picture({ url: one, name: 'one.jpg' }),
            picture({ url: two, name: 'two.jpg', description: 'second' }),
          ],
        })
        .where(eq(messages.id, id));
      locked();
      await letGo;
    });

    await holdsTheRow;
    const describing = repo().describeAttachment(id, one, 'first');

    await new Promise((resolve) => setTimeout(resolve, 150));
    release();
    await holding;
    await describing;

    const held = await attachmentsOf(id);
    expect(held.find((each) => each.url === one)?.description).toBe('first');
    expect(held.find((each) => each.url === two)?.description).toBe('second');
  });
});

describe('reading a message that carries a picture', () => {
  const repo = () => new MessageRepository(h.db);

  const picture = (over: Record<string, unknown> = {}) => ({
    url: 'http://localhost:3000/dev/files/a.jpg',
    name: 'a.jpg',
    size: 1024,
    isImage: true,
    isVideo: false,
    ...over,
  });

  async function thread(attachments: ReturnType<typeof picture>[]) {
    const { userId, companionId } = await h.somebody();
    const [conversation] = await h.db
      .insert(conversations)
      .values({ userId, companionId })
      .returning({ id: conversations.id });
    const [text] = await h.db
      .insert(messages)
      .values({ conversationId: conversation.id, role: 'user', content: 'hey' })
      .returning({ seq: messages.seq });
    const [photo] = await h.db
      .insert(messages)
      .values({
        conversationId: conversation.id,
        role: 'user',
        content: 'look',
        attachments,
      })
      .returning({ id: messages.id, seq: messages.seq });
    return {
      conversationId: conversation.id,
      text: text.seq,
      photo: photo.seq,
      photoId: photo.id,
    };
  }

  const hers = async (conversationId: string) => {
    const [row] = await h.db
      .insert(messages)
      .values({ conversationId, role: 'assistant', content: 'hi' })
      .returning({ seq: messages.seq });
    return row.seq;
  };

  const readSeqs = async (conversationId: string) => {
    const rows = await h.db
      .select({ seq: messages.seq })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          isNotNull(messages.readAt),
        ),
      );
    return rows.map((r) => r.seq).sort((a, b) => a - b);
  };

  const ONE = 'http://x/dev/files/one.jpg';
  const TWO = 'http://x/dev/files/two.jpg';
  const glance = { by: 'glance' as const };
  const lookAt = (url: string) => ({ by: 'look' as const, url });

  it('reads the text and leaves a picture nobody has looked at on sent', async () => {
    const t = await thread([picture()]);

    expect(await repo().markRead(t.conversationId)).toEqual([t.text]);
    expect(await readSeqs(t.conversationId)).toEqual([t.text]);
  });

  it('reads the picture with the rest once it has been described', async () => {
    const t = await thread([picture({ description: 'a dog on a sofa' })]);

    expect((await repo().markRead(t.conversationId)).sort()).toEqual(
      [t.text, t.photo].sort(),
    );
  });

  it('is seen by the glance only once every picture on it is described', async () => {
    const t = await thread([
      picture({ url: ONE, name: 'one.jpg' }),
      picture({ url: TWO, name: 'two.jpg' }),
    ]);

    expect(await repo().markSeen(t.conversationId, t.photo, glance)).toBe(
      false,
    );
    await repo().describeAttachment(t.photoId, ONE, 'one');
    expect(await repo().markSeen(t.conversationId, t.photo, glance)).toBe(
      false,
    );
    await repo().describeAttachment(t.photoId, TWO, 'two');
    expect(await repo().markSeen(t.conversationId, t.photo, glance)).toBe(true);

    expect(await repo().markSeen(t.conversationId, t.photo, glance)).toBe(
      false,
    );
    expect(await readSeqs(t.conversationId)).toEqual([t.photo]);
  });

  it('is seen by a deliberate look at its one picture, whatever has been written about it', async () => {
    const t = await thread([picture()]);
    const look = lookAt('http://localhost:3000/dev/files/a.jpg');

    expect(await repo().markSeen(t.conversationId, t.photo, look)).toBe(true);
    expect(await repo().markSeen(t.conversationId, t.photo, look)).toBe(false);
    expect(await readSeqs(t.conversationId)).toEqual([t.photo]);
  });

  it('is not seen by a look at one of its pictures while another is unseen', async () => {
    const t = await thread([
      picture({ url: ONE, name: 'one.jpg' }),
      picture({ url: TWO, name: 'two.jpg' }),
    ]);

    expect(await repo().markSeen(t.conversationId, t.photo, lookAt(TWO))).toBe(
      false,
    );
    await repo().describeAttachment(t.photoId, ONE, 'one');
    expect(await repo().markSeen(t.conversationId, t.photo, lookAt(TWO))).toBe(
      true,
    );
  });

  it('reads only their messages: hers are read by nobody', async () => {
    const t = await thread([]);
    const her = await hers(t.conversationId);

    expect(await repo().markSeen(t.conversationId, her, lookAt('x'))).toBe(
      false,
    );
  });

  it('knows whether she has read the thread to a point, by any message of theirs at or past it', async () => {
    const t = await thread([picture()]);

    expect(await repo().caughtUpTo(t.conversationId, t.photo)).toBe(false);

    await repo().markRead(t.conversationId);
    expect(await repo().caughtUpTo(t.conversationId, t.photo)).toBe(false);
    const [later] = await h.db
      .insert(messages)
      .values({
        conversationId: t.conversationId,
        role: 'user',
        content: 'and?',
      })
      .returning({ seq: messages.seq });
    await repo().markRead(t.conversationId);
    expect(await repo().caughtUpTo(t.conversationId, t.photo)).toBe(true);
    expect(await repo().caughtUpTo(t.conversationId, later.seq + 1)).toBe(
      false,
    );
  });

  it('answers a reconnect about the bubbles it still shows on sent', async () => {
    const t = await thread([picture({ description: 'seen' })]);
    const her = await hers(t.conversationId);

    expect(await repo().readAmong(t.conversationId, [t.text, t.photo])).toEqual(
      [],
    );
    await repo().markRead(t.conversationId);
    expect(
      (
        await repo().readAmong(t.conversationId, [t.text, t.photo, her, 999])
      ).sort(),
    ).toEqual([t.text, t.photo].sort());
    expect(await repo().readAmong(t.conversationId, [])).toEqual([]);
  });
});
