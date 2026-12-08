import { eq } from 'drizzle-orm';

import {
  conversations,
  groupChats,
  groupMessages,
  messages,
  pendingPhotos,
} from '../../db/schema';
import {
  MessageAttachment,
  MessageRepository,
} from '../../src/database/message.repository';
import { PendingPhotoRepository } from '../../src/images/pending-photo.repository';
import { PhotoPlan } from '../../src/images/photo.service';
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

const repo = () => new PendingPhotoRepository(h.db as never);
const other = () => new PendingPhotoRepository(h.other as never);

const plan = (what = 'my desk'): PhotoPlan => ({
  userId: 'u',
  companionId: 'c',
  conversationId: null,
  what,
  subject: 'self',
  fit: 'dressed',
  seed: 42,
  brief: 'a brief',
  fallback: 'a fallback',
  lora: { file: 'akiko_v1.safetensors', weight: 0.9 },
  stated: undefined,
  takenAt: '2026-10-09T12:00:00.000Z',
  outfit: null,
  urgency: 'waiting',
  chance: 'self',
  omitted: [],
});

const photo: MessageAttachment = {
  url: 'https://cdn.example/a.png',
  name: 'a.png',
  size: 9,
  isImage: true,
  isVideo: false,
};

async function pair() {
  const { userId, companionId } = await h.somebody();
  const [conversation] = await h.db
    .insert(conversations)
    .values({ userId, companionId })
    .returning({ id: conversations.id });
  return { userId, companionId, conversationId: conversation.id };
}

async function started(over: { what?: string; sendAt?: Date | null } = {}) {
  const p = await pair();
  const id = await repo().start({
    ...p,
    what: over.what ?? 'my desk',
    plan: plan(over.what),
    sendAt: over.sendAt ?? null,
  });
  return { ...p, id };
}

async function statusOf(id: string) {
  const [row] = await h.db
    .select({ status: pendingPhotos.status })
    .from(pendingPhotos)
    .where(eq(pendingPhotos.id, id));
  return row?.status;
}

describe('the plan, stored and read back', () => {
  it('round-trips through jsonb unchanged', async () => {
    const { id } = await started();

    const row = await repo().get(id);

    expect(row?.plan).toEqual(JSON.parse(JSON.stringify(plan())));
    expect(row?.status).toBe('developing');
  });
});

describe('claiming a photograph to make it', () => {
  it('is due for work by the clock it was started with', async () => {
    const p = await pair();
    const startedAt = new Date('2026-10-13T12:00:00.000Z');
    const id = await repo().start({
      ...p,
      what: 'my desk',
      plan: plan(),
      sendAt: null,
      now: startedAt,
    });
    expect((await repo().get(id))?.nextAttemptAt).toEqual(startedAt);
    expect(await repo().claimForWork(id, startedAt, 60_000, 4)).not.toBeNull();
  });

  it('lets only one of two claims win', async () => {
    const { id } = await started();
    const now = new Date();

    const [a, b] = await Promise.all([
      repo().claimForWork(id, now, 60_000, 4),
      other().claimForWork(id, now, 60_000, 4),
    ]);

    expect([a, b].filter(Boolean)).toHaveLength(1);
  });

  it('cannot be claimed again while the lease runs', async () => {
    const { id } = await started();
    const now = new Date();

    await repo().claimForWork(id, now, 60_000, 4);
    const again = await repo().claimForWork(id, now, 60_000, 4);

    expect(again).toBeNull();
  });

  it('comes due again once the lease has run out', async () => {
    const { id } = await started();
    const then = new Date();

    await repo().claimForWork(id, then, 60_000, 4);
    const later = new Date(then.getTime() + 61_000);

    expect(await repo().nextForWork(later, 4)).toMatchObject({ id });
    expect(await repo().claimForWork(id, later, 60_000, 4)).not.toBeNull();
  });

  it('hands an interrupted attempt back, due now', async () => {
    const { id } = await started();
    const now = new Date();

    await repo().claimForWork(id, now, 60_000, 4);
    await repo().interrupted(id, 1, now);

    expect(await repo().nextForWork(now, 4)).toMatchObject({ id });
    expect((await repo().claimForWork(id, now, 60_000, 4))?.attempts).toBe(1);
  });

  it('hands back nothing for an attempt it no longer holds', async () => {
    const { id } = await started();
    const then = new Date();

    await repo().claimForWork(id, then, 60_000, 4);
    const later = new Date(then.getTime() + 61_000);
    await repo().claimForWork(id, later, 60_000, 4);
    await repo().interrupted(id, 1, later);

    expect((await repo().get(id))?.attempts).toBe(2);
  });

  it('counts the attempt when it is claimed', async () => {
    const { id } = await started();

    const claimed = await repo().claimForWork(id, new Date(), 60_000, 4);

    expect(claimed?.attempts).toBe(1);
  });
});

describe('what the table refuses', () => {
  it('will not hold a ready row with nothing to send', async () => {
    const { id } = await started();

    const refused = await h.db
      .update(pendingPhotos)
      .set({ status: 'ready' })
      .where(eq(pendingPhotos.id, id))
      .then(
        () => null,
        (err: { cause?: { constraint?: string } }) => err.cause?.constraint,
      );

    expect(refused).toBe('pending_photos_ready_has_path');
  });
});

describe('when it may be sent', () => {
  async function readyAndAnnounced(
    over: { sendAt?: Date | null; announced?: boolean } = {},
  ) {
    const s = await started({ sendAt: over.sendAt ?? null });
    await repo().claimForWork(s.id, new Date(), 60_000, 4);
    await repo().ready(s.id, 1, { path: 'a.png', bytes: 9 }, new Date());
    if (over.announced !== false) await repo().announce([s.id], new Date());
    return s;
  }

  it('is due once ready and announced', async () => {
    const { id } = await readyAndAnnounced();

    const due = await repo().dueForDelivery(new Date(), 10);

    expect(due.map((row) => row.id)).toEqual([id]);
  });

  it('is not due before the reply announcing it was sent', async () => {
    await readyAndAnnounced({ announced: false });

    expect(await repo().dueForDelivery(new Date(), 10)).toEqual([]);
  });

  it('is not due before the time she chose', async () => {
    const later = new Date(Date.now() + 5 * 60_000);
    await readyAndAnnounced({ sendAt: later });

    expect(await repo().dueForDelivery(new Date(), 10)).toEqual([]);
    expect(
      await repo().dueForDelivery(new Date(later.getTime() + 1000), 10),
    ).toHaveLength(1);
  });
});

describe('sending it', () => {
  async function claimed() {
    const s = await started();
    await repo().claimForWork(s.id, new Date(), 60_000, 4);
    await repo().ready(s.id, 1, { path: 'a.png', bytes: 9 }, new Date());
    await repo().announce([s.id], new Date());
    await repo().claimForDelivery(s.id, new Date(), 60_000);
    return s;
  }

  it('writes the message and marks it sent together', async () => {
    const { id, conversationId } = await claimed();

    const sent = await repo().deliver(id, photo, new Date());

    const [message] = await h.db
      .select()
      .from(messages)
      .where(eq(messages.conversationId, conversationId));
    expect(sent?.seq).toBe(message.seq);
    expect(message.role).toBe('assistant');
    expect(message.attachments).toEqual([photo]);
    expect(await statusOf(id)).toBe('sent');
  });

  it('writes nothing once she has withheld it', async () => {
    const { id, userId, companionId, conversationId } = await claimed();
    expect(await repo().withhold(userId, companionId, new Date())).toBe(
      'my desk',
    );

    const sent = await repo().deliver(id, photo, new Date());

    expect(sent).toBeNull();
    expect(
      await h.db
        .select()
        .from(messages)
        .where(eq(messages.conversationId, conversationId)),
    ).toEqual([]);
  });

  it('cannot be claimed for sending twice', async () => {
    const s = await started();
    await repo().claimForWork(s.id, new Date(), 60_000, 4);
    await repo().ready(s.id, 1, { path: 'a.png', bytes: 9 }, new Date());
    await repo().announce([s.id], new Date());
    const now = new Date();

    const [a, b] = await Promise.all([
      repo().claimForDelivery(s.id, now, 60_000),
      other().claimForDelivery(s.id, now, 60_000),
    ]);

    expect([a, b].filter(Boolean)).toHaveLength(1);
  });

  it('goes back to ready when a delivery is released', async () => {
    const { id } = await claimed();

    await repo().releaseDelivery(id);

    expect(await statusOf(id)).toBe('ready');
  });

  it('recovers a delivery whose holder died', async () => {
    const { id } = await claimed();

    expect(await repo().recoverSending(new Date())).toBe(0);
    expect(await repo().recoverSending(new Date(Date.now() + 61_000))).toBe(1);
    expect(await statusOf(id)).toBe('ready');
  });
});

describe('changing her mind', () => {
  it('stops the latest one still on its way', async () => {
    const s = await started({ what: 'my desk' });

    const stopped = await repo().withhold(s.userId, s.companionId, new Date());

    expect(stopped).toBe('my desk');
    expect(await statusOf(s.id)).toBe('withheld');
  });

  it('has nothing to stop once it is sent', async () => {
    const s = await started();
    await repo().claimForWork(s.id, new Date(), 60_000, 4);
    await repo().ready(s.id, 1, { path: 'a.png', bytes: 9 }, new Date());
    await repo().announce([s.id], new Date());
    await repo().claimForDelivery(s.id, new Date(), 60_000);
    await repo().deliver(s.id, photo, new Date());

    expect(
      await repo().withhold(s.userId, s.companionId, new Date()),
    ).toBeNull();
    expect(await statusOf(s.id)).toBe('sent');
  });
});

describe('a turn nobody saw', () => {
  it('abandons an unannounced photograph once it is stale', async () => {
    const { id } = await started();
    const later = new Date(Date.now() + 11 * 60_000);

    const abandoned = await repo().abandonUnannounced(
      new Date(later.getTime() - 10 * 60_000),
      later,
    );

    expect(abandoned).toBe(1);
    expect(await statusOf(id)).toBe('abandoned');
  });

  it('leaves an announced one alone', async () => {
    const { id } = await started();
    await repo().announce([id], new Date());
    const later = new Date(Date.now() + 11 * 60_000);

    await repo().abandonUnannounced(
      new Date(later.getTime() - 10 * 60_000),
      later,
    );

    expect(await statusOf(id)).toBe('developing');
  });
});

describe('what she is shown', () => {
  it('shows what is on its way and recent failures, not what nobody saw', async () => {
    const shown = await started({ what: 'my desk' });
    await repo().announce([shown.id], new Date());

    const failed = await repo().start({
      userId: shown.userId,
      companionId: shown.companionId,
      conversationId: shown.conversationId,
      what: 'the cat',
      plan: plan('the cat'),
      sendAt: null,
    });
    await repo().announce([failed], new Date());
    await repo().claimForWork(failed, new Date(), 60_000, 4);
    await repo().fail(failed, 1, 'broken', new Date());

    await repo().start({
      userId: shown.userId,
      companionId: shown.companionId,
      conversationId: shown.conversationId,
      what: 'never announced',
      plan: plan('never announced'),
      sendAt: null,
    });

    const rows = await repo().forPrompt(
      shown.userId,
      shown.companionId,
      new Date(Date.now() - 60 * 60_000),
    );

    expect(rows.map((row) => row.what).sort()).toEqual(['my desk', 'the cat']);
  });

  it('stops showing a failure once it is old', async () => {
    const s = await started();
    await repo().announce([s.id], new Date());
    await repo().claimForWork(s.id, new Date(), 60_000, 4);
    await repo().fail(s.id, 1, 'broken', new Date());

    const rows = await repo().forPrompt(
      s.userId,
      s.companionId,
      new Date(Date.now() + 60_000),
    );

    expect(rows).toEqual([]);
  });
});

describe('a worker that outlived its claim', () => {
  async function reclaimed() {
    const s = await started();
    const first = new Date();
    const a = await repo().claimForWork(s.id, first, 60_000, 4);
    const later = new Date(first.getTime() + 61_000);
    const b = await repo().claimForWork(s.id, later, 60_000, 4);
    return { ...s, a: a!.attempts, b: b!.attempts };
  }

  it('is a different claim from the one that replaced it', async () => {
    const { a, b } = await reclaimed();

    expect(a).toBe(1);
    expect(b).toBe(2);
  });

  it('cannot mark it ready', async () => {
    const { id, a } = await reclaimed();

    const moved = await repo().ready(
      id,
      a,
      { path: 'stale.png', bytes: 1 },
      new Date(),
    );

    expect(moved).toBe(false);
    expect(await statusOf(id)).toBe('developing');
  });

  it('cannot fail it', async () => {
    const { id, a } = await reclaimed();

    await repo().fail(id, a, 'the old worker gave up', new Date());

    expect(await statusOf(id)).toBe('developing');
  });

  it('cannot move its lease', async () => {
    const { id, a } = await reclaimed();
    const [before] = await h.db
      .select({ at: pendingPhotos.nextAttemptAt })
      .from(pendingPhotos)
      .where(eq(pendingPhotos.id, id));

    await repo().retryLater(id, a, 'old worker', new Date(0));

    const [after] = await h.db
      .select({ at: pendingPhotos.nextAttemptAt })
      .from(pendingPhotos)
      .where(eq(pendingPhotos.id, id));
    expect(after.at.getTime()).toBe(before.at.getTime());
  });

  it('leaves the current worker able to finish', async () => {
    const { id, b } = await reclaimed();

    const moved = await repo().ready(
      id,
      b,
      { path: 'fresh.png', bytes: 2 },
      new Date(),
    );

    expect(moved).toBe(true);
  });
});

describe('a photograph that keeps crashing whatever runs it', () => {
  async function crashedOut() {
    const s = await started();
    let at = Date.now();
    for (let i = 0; i < 4; i++) {
      expect(
        await repo().claimForWork(s.id, new Date(at), 60_000, 4),
      ).not.toBeNull();
      at += 61_000;
    }
    return { ...s, at: new Date(at) };
  }

  it('cannot be claimed a fifth time', async () => {
    const { id, at } = await crashedOut();

    expect(await repo().claimForWork(id, at, 60_000, 4)).toBeNull();
    expect(await repo().nextForWork(at, 4)).toBeNull();
  });

  it('is failed by the sweep once its last lease is out', async () => {
    const { id, at } = await crashedOut();

    expect(await repo().failExhausted(at, 4)).toBe(1);
    expect(await statusOf(id)).toBe('failed');
  });

  it('is not failed while its last attempt may still be running', async () => {
    const s = await started();
    const now = new Date();
    for (let i = 0; i < 4; i++) {
      await h.db
        .update(pendingPhotos)
        .set({ attempts: i, nextAttemptAt: now })
        .where(eq(pendingPhotos.id, s.id));
    }
    await repo().claimForWork(s.id, now, 60_000, 4);

    expect(await repo().failExhausted(now, 4)).toBe(0);
  });
});

describe('changing her mind while it is being sent', () => {
  it('stops a photograph already claimed for sending', async () => {
    const s = await started();
    await repo().claimForWork(s.id, new Date(), 60_000, 4);
    await repo().ready(s.id, 1, { path: 'a.png', bytes: 9 }, new Date());
    await repo().announce([s.id], new Date());
    await repo().claimForDelivery(s.id, new Date(), 60_000);

    expect(await repo().withhold(s.userId, s.companionId, new Date())).toBe(
      'my desk',
    );
    expect(await statusOf(s.id)).toBe('withheld');
  });

  it('lets exactly one of a withhold and a send win', async () => {
    const s = await started();
    await repo().claimForWork(s.id, new Date(), 60_000, 4);
    await repo().ready(s.id, 1, { path: 'a.png', bytes: 9 }, new Date());
    await repo().announce([s.id], new Date());
    await repo().claimForDelivery(s.id, new Date(), 60_000);

    const [withheld, sent] = await Promise.all([
      other().withhold(s.userId, s.companionId, new Date()),
      repo().deliver(s.id, photo, new Date()),
    ]);

    expect([withheld !== null, sent !== null].filter(Boolean)).toHaveLength(1);
    const messageCount = (
      await h.db
        .select()
        .from(messages)
        .where(eq(messages.conversationId, s.conversationId))
    ).length;
    expect(messageCount).toBe(sent ? 1 : 0);
  });
});

describe('a conversation being cleared', () => {
  it('stops photographs developing, ready and sending', async () => {
    const developing = await started({ what: 'developing' });

    const ready = await repo().start({
      userId: developing.userId,
      companionId: developing.companionId,
      conversationId: developing.conversationId,
      what: 'ready',
      plan: plan('ready'),
      sendAt: null,
    });
    await repo().claimForWork(ready, new Date(), 60_000, 4);
    await repo().ready(ready, 1, { path: 'r.png', bytes: 9 }, new Date());
    await repo().announce([ready], new Date());

    const stopped = await repo().abandonFor(
      developing.userId,
      developing.companionId,
      new Date(),
    );

    expect(stopped).toBe(2);
    expect(await statusOf(developing.id)).toBe('abandoned');
    expect(await statusOf(ready)).toBe('abandoned');
    expect(await repo().dueForDelivery(new Date(), 10)).toEqual([]);
  });

  it('leaves a photograph already sent alone', async () => {
    const s = await started();
    await repo().claimForWork(s.id, new Date(), 60_000, 4);
    await repo().ready(s.id, 1, { path: 'a.png', bytes: 9 }, new Date());
    await repo().announce([s.id], new Date());
    await repo().claimForDelivery(s.id, new Date(), 60_000);
    await repo().deliver(s.id, photo, new Date());

    await repo().abandonFor(s.userId, s.companionId, new Date());

    expect(await statusOf(s.id)).toBe('sent');
  });
});

describe('which photograph is made next', () => {
  let T0: Date;
  const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);
  let later: Date;
  beforeEach(() => {
    T0 = new Date();
    later = at(3600);
  });

  async function createdAt(id: string, when: Date) {
    await h.db
      .update(pendingPhotos)
      .set({ createdAt: when, nextAttemptAt: when })
      .where(eq(pendingPhotos.id, id));
  }

  async function another(
    p: { userId: string; companionId: string; conversationId: string },
    sendAt: Date | null = null,
  ) {
    return repo().start({ ...p, what: 'another', plan: plan(), sendAt });
  }

  it('makes the one wanted now before one she means to send later', async () => {
    const soon = await started({ sendAt: at(20 * 60) });
    await createdAt(soon.id, at(0));
    const now = await started();
    await createdAt(now.id, at(1));

    expect(await repo().nextForWork(later, 4)).toMatchObject({ id: now.id });
  });

  it('takes one photograph per user, and the busy ones do not hide the rest', async () => {
    const first = await started();
    const second = await another(first);
    const other = await started();
    await createdAt(first.id, at(0));
    await createdAt(second, at(1));
    await createdAt(other.id, at(2));

    expect(await repo().nextForWork(later, 4)).toMatchObject({
      id: first.id,
      userId: first.userId,
    });
    expect(await repo().nextForWork(later, 4, [first.userId])).toMatchObject({
      id: other.id,
    });

    expect(
      await repo().claimForWork(first.id, later, 60_000, 4),
    ).not.toBeNull();
    expect(await repo().nextForWork(later, 4)).toMatchObject({ id: second });
  });

  it('orders across users by need, not by who they are', async () => {
    const a = await started();
    const b = await started();
    const [low, high] = a.userId < b.userId ? [a, b] : [b, a];
    await createdAt(high.id, at(0));
    await createdAt(low.id, at(5));

    expect(await repo().nextForWork(later, 4)).toMatchObject({ id: high.id });
  });

  it('keeps a retry near the front, by when it was first wanted', async () => {
    const retried = await started();
    const fresh = await started();
    await createdAt(retried.id, at(0));
    await createdAt(fresh.id, at(10));

    expect(
      await repo().claimForWork(retried.id, at(20), 60_000, 4),
    ).not.toBeNull();
    await repo().retryLater(retried.id, 1, 'cold start', at(50));

    expect(await repo().nextForWork(at(40), 4)).toMatchObject({
      id: fresh.id,
    });

    expect(await repo().nextForWork(at(60), 4)).toMatchObject({
      id: retried.id,
    });
  });

  it('skips rows already passed over this round', async () => {
    const first = await started();
    const next = await started();
    await createdAt(first.id, at(0));
    await createdAt(next.id, at(1));

    expect(await repo().nextForWork(later, 4, [], [first.id])).toMatchObject({
      id: next.id,
    });
  });

  it('offers nothing that is not developing', async () => {
    const withheld = await started();
    await repo().withhold(withheld.userId, withheld.companionId, later);

    expect(await repo().nextForWork(later, 4)).toBeNull();
  });
});

describe('a promise and its announcement commit together', () => {
  const messageRepo = () => new MessageRepository(h.db as never);

  async function announced(id: string) {
    const [row] = await h.db
      .select({ announcedAt: pendingPhotos.announcedAt })
      .from(pendingPhotos)
      .where(eq(pendingPhotos.id, id));
    return row?.announcedAt ?? null;
  }

  async function assistantMessages(conversationId: string) {
    return h.db
      .select({ content: messages.content })
      .from(messages)
      .where(eq(messages.conversationId, conversationId));
  }

  it('announces with the message that promises it', async () => {
    const s = await started();
    const now = new Date();

    await messageRepo().insertMany(
      [
        {
          conversationId: s.conversationId,
          role: 'assistant',
          content: 'hang on, taking one',
        },
      ],
      undefined,
      (tx) => repo().announce([s.id], now, tx),
    );

    expect(await announced(s.id)).not.toBeNull();
    expect(await assistantMessages(s.conversationId)).toEqual([
      { content: 'hang on, taking one' },
    ]);
  });

  it('writes neither when the announcement fails', async () => {
    const s = await started();

    await expect(
      messageRepo().insertMany(
        [
          {
            conversationId: s.conversationId,
            role: 'assistant',
            content: 'hang on, taking one',
          },
        ],
        undefined,
        async (tx) => {
          await repo().announce([s.id], new Date(), tx);
          throw new Error('the connection dropped mid-commit');
        },
      ),
    ).rejects.toThrow('the connection dropped');

    expect(await announced(s.id)).toBeNull();
    expect(await assistantMessages(s.conversationId)).toEqual([]);
  });

  it('creates one promised already when her words are on screen', async () => {
    const p = await pair();
    const now = new Date();
    const id = await repo().start({
      ...p,
      what: 'my desk',
      plan: plan(),
      sendAt: null,
      announcedAt: now,
    });

    expect((await announced(id))?.getTime()).toBe(now.getTime());

    const later = new Date(now.getTime() + 11 * 60_000);
    await repo().abandonUnannounced(
      new Date(later.getTime() - 10 * 60_000),
      later,
    );
    expect(await statusOf(id)).toBe('developing');
  });
});

describe('delivering only what was promised', () => {
  it('will not claim a ready photograph nobody announced', async () => {
    const { id } = await started();
    const now = new Date();
    await repo().claimForWork(id, now, 60_000, 4);
    await repo().ready(id, 1, { path: 'a.png', bytes: 9 }, now);

    expect(await repo().claimForDelivery(id, now, 60_000)).toBeNull();

    await repo().announce([id], now);
    expect(await repo().claimForDelivery(id, now, 60_000)).not.toBeNull();
  });
});

describe('a photograph for a group', () => {
  async function room(p: { userId: string }): Promise<string> {
    const [g] = await h.db
      .insert(groupChats)
      .values({ userId: p.userId })
      .returning({ id: groupChats.id });
    return g.id;
  }

  async function forRoom(p: {
    userId: string;
    companionId: string;
    conversationId: string;
  }) {
    const groupId = await room(p);
    const id = await repo().start({
      userId: p.userId,
      companionId: p.companionId,
      conversationId: null,
      groupId,
      what: 'the view',
      plan: plan('the view'),
      sendAt: null,
    });
    return { groupId, id };
  }

  it('lands in exactly one place', async () => {
    const p = await pair();
    const { groupId, id } = await forRoom(p);

    const row = await repo().get(id);
    expect(row?.groupId).toBe(groupId);
    expect(row?.conversationId).toBeNull();

    await expect(
      repo().start({ ...p, groupId, what: 'x', plan: plan(), sendAt: null }),
    ).rejects.toThrow();
    await expect(
      repo().start({
        userId: p.userId,
        companionId: p.companionId,
        conversationId: null,
        what: 'x',
        plan: plan(),
        sendAt: null,
      }),
    ).rejects.toThrow();
    expect(
      await h.db
        .select({ id: pendingPhotos.id })
        .from(pendingPhotos)
        .where(eq(pendingPhotos.userId, p.userId)),
    ).toHaveLength(1);
  });

  it('is stopped only from where she is taking it', async () => {
    const p = await pair();
    const theirs = await repo().start({
      ...p,
      what: 'my desk',
      plan: plan(),
      sendAt: null,
    });
    const { groupId, id } = await forRoom(p);
    const now = new Date();

    expect(await repo().withhold(p.userId, p.companionId, now)).toBe('my desk');
    expect(await statusOf(theirs)).toBe('withheld');
    expect(await statusOf(id)).toBe('developing');

    expect(await repo().withhold(p.userId, p.companionId, now, groupId)).toBe(
      'the view',
    );
    expect(await statusOf(id)).toBe('withheld');
  });

  it('is listed only in its own prompt', async () => {
    const p = await pair();
    const theirs = await repo().start({
      ...p,
      what: 'my desk',
      plan: plan(),
      sendAt: null,
    });
    const { groupId, id } = await forRoom(p);
    await repo().announce([theirs, id], new Date());
    const since = new Date(0);

    expect(
      (await repo().forPrompt(p.userId, p.companionId, since)).map((r) => r.id),
    ).toEqual([theirs]);
    expect(
      (await repo().forPrompt(p.userId, p.companionId, since, groupId)).map(
        (r) => r.id,
      ),
    ).toEqual([id]);
  });

  it('survives the conversation being cleared', async () => {
    const p = await pair();
    const theirs = await repo().start({
      ...p,
      what: 'my desk',
      plan: plan(),
      sendAt: null,
    });
    const { id } = await forRoom(p);

    expect(await repo().abandonFor(p.userId, p.companionId, new Date())).toBe(
      1,
    );
    expect(await statusOf(theirs)).toBe('abandoned');
    expect(await statusOf(id)).toBe('developing');
  });

  it("is claimed and settled inside the line's transaction", async () => {
    const p = await pair();
    const { groupId, id } = await forRoom(p);
    const now = new Date();
    expect(await repo().claimForWork(id, now, 60_000, 4)).not.toBeNull();
    expect(await repo().ready(id, 1, { path: 'a.png', bytes: 9 }, now)).toBe(
      true,
    );
    await repo().announce([id], now);
    expect(await repo().claimForDelivery(id, now, 60_000)).not.toBeNull();

    const lineId = await h.db.transaction(async (tx) => {
      const row = await repo().claimSending(tx, id);
      expect(row?.id).toBe(id);
      const [line] = await tx
        .insert(groupMessages)
        .values({
          groupId,
          userId: p.userId,
          companionId: p.companionId,
          kind: 'text',
          content: '',
          attachments: [photo],
        })
        .returning({ id: groupMessages.id });
      await repo().sentInGroup(tx, id, line.id, now);
      return line.id;
    });

    const row = await repo().get(id);
    expect(row?.status).toBe('sent');
    expect(row?.sentInGroupMessageId).toBe(lineId);

    await h.db.transaction(async (tx) => {
      expect(await repo().claimSending(tx, id)).toBeNull();
    });
  });

  it("is not claimed as a room's when it is a conversation's, nor sent by the one-to-one path when it is a room's", async () => {
    const p = await pair();
    const theirs = await repo().start({
      ...p,
      what: 'my desk',
      plan: plan(),
      sendAt: null,
    });
    const { id } = await forRoom(p);
    const now = new Date();
    for (const which of [theirs, id]) {
      expect(await repo().claimForWork(which, now, 60_000, 4)).not.toBeNull();
      expect(
        await repo().ready(which, 1, { path: 'a.png', bytes: 9 }, now),
      ).toBe(true);
      await repo().announce([which], now);
      expect(await repo().claimForDelivery(which, now, 60_000)).not.toBeNull();
    }

    await h.db.transaction(async (tx) => {
      expect(await repo().claimSending(tx, theirs)).toBeNull();
    });
    expect(await repo().deliver(id, photo, now)).toBeNull();
    expect(await h.db.select().from(messages)).toHaveLength(0);
    expect(await statusOf(id)).toBe('sending');
  });

  it('is abandoned alone, unless already settled', async () => {
    const p = await pair();
    const { id } = await forRoom(p);
    const now = new Date();

    expect(await repo().abandon(id, now)).toBe(true);
    expect(await statusOf(id)).toBe('abandoned');
    expect(await repo().abandon(id, now)).toBe(false);
  });
});
