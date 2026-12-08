import { eq } from 'drizzle-orm';

import {
  companionImages,
  conversations,
  messages,
  photoFeedback,
} from '../../db/schema';
import { ImagesRepository } from '../../src/images/images.repository';
import { PhotoFeedbackRepository } from '../../src/images/photo-feedback.repository';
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

const repo = () => new PhotoFeedbackRepository(h.db as never);

const T = (minutes: number) =>
  new Date(Date.parse('2026-10-15T20:00:00.000Z') + minutes * 60_000);

async function pair() {
  const { userId, companionId } = await h.somebody();
  const [conversation] = await h.db
    .insert(conversations)
    .values({ userId, companionId })
    .returning();
  return { userId, companionId, conversationId: conversation.id };
}

type Pair = Awaited<ReturnType<typeof pair>>;

async function made(
  at: Pair,
  createdAt: Date,
  description = 'a selfie',
  inConversation = true,
): Promise<{ id: string; path: string }> {
  const path = `generated/2026/10/${createdAt.getTime()}-${Math.random()}.png`;
  const [row] = await h.db
    .insert(companionImages)
    .values({
      userId: at.userId,
      companionId: at.companionId,
      conversationId: inConversation ? at.conversationId : null,
      path,
      prompt: 'p',
      description,
      seed: '1',
      createdAt,
    })
    .returning();
  return { id: row.id, path };
}

async function sent(at: Pair, path: string, createdAt: Date) {
  const [row] = await h.db
    .insert(messages)
    .values({
      conversationId: at.conversationId,
      role: 'assistant',
      content: '',
      createdAt,
      attachments: [
        {
          url: `https://pub-test.r2.dev/${path}`,
          name: 'photo.png',
          size: 3,
          isImage: true,
          isVideo: false,
        },
      ],
    })
    .returning({ seq: messages.seq });
  return row.seq;
}

async function said(at: Pair, createdAt: Date, content = 'hey') {
  const [row] = await h.db
    .insert(messages)
    .values({
      conversationId: at.conversationId,
      role: 'user',
      content,
      createdAt,
    })
    .returning({ seq: messages.seq });
  return row.seq;
}

describe('which photograph a remark can be about', () => {
  it('is the last one the chat carried before the remark', async () => {
    const at = await pair();
    const older = await made(at, T(0), 'an older selfie');
    const newer = await made(at, T(5), 'a mirror pic');
    await sent(at, older.path, T(1));
    await sent(at, newer.path, T(6));
    const remark = await said(at, T(7), 'cute');

    expect(await repo().latestDelivered(at, remark, T(-30))).toMatchObject({
      id: newer.id,
      description: 'a mirror pic',
    });
  });

  it('is not hidden by a newer one that was made and not sent', async () => {
    const at = await pair();
    const seen = await made(at, T(0));
    await sent(at, seen.path, T(1));
    await made(at, T(2), 'still developing');
    const remark = await said(at, T(3));

    expect((await repo().latestDelivered(at, remark, T(-30)))?.id).toBe(
      seen.id,
    );
  });

  it('finds an unprompted one, which has no conversation of its own', async () => {
    const at = await pair();
    const unprompted = await made(at, T(0), 'a pic from my walk', false);
    await sent(at, unprompted.path, T(1));
    const remark = await said(at, T(2));

    expect((await repo().latestDelivered(at, remark, T(-30)))?.id).toBe(
      unprompted.id,
    );
  });

  it('is never one carried after the remark', async () => {
    const at = await pair();
    const photo = await made(at, T(0));
    const remark = await said(at, T(1));
    await sent(at, photo.path, T(2));

    expect(await repo().latestDelivered(at, remark, T(-30))).toBeNull();
  });

  it('is none once the window has passed its delivery', async () => {
    const at = await pair();
    const photo = await made(at, T(0));
    await sent(at, photo.path, T(1));
    const remark = await said(at, T(40));

    expect(await repo().latestDelivered(at, remark, T(10))).toBeNull();
  });

  it('is never one from another conversation', async () => {
    const at = await pair();
    const elsewhere = await pair();
    const photo = await made(elsewhere, T(0));
    await sent(elsewhere, photo.path, T(1));
    const remark = await said(at, T(2));

    expect(await repo().latestDelivered(at, remark, T(-30))).toBeNull();
  });
});

describe('how far they have moved on since', () => {
  it('counts their messages after the photograph and up to the remark', async () => {
    const at = await pair();
    const photo = await made(at, T(0));
    await said(at, T(0.5), 'before it');
    const carried = await sent(at, photo.path, T(1));
    await said(at, T(2));
    const remark = await said(at, T(3), 'cute');

    await said(at, T(4), 'anyway');

    expect(
      await repo().userMessagesBetween(at.conversationId, carried, remark),
    ).toBe(2);
  });
});

describe('a remark, recorded', () => {
  it('is counted once however many times its message is read', async () => {
    const at = await pair();
    const photo = await made(at, T(0));
    const remark = {
      userId: at.userId,
      companionId: at.companionId,
      imageId: photo.id,
      messageSeq: 7,
      kind: 'face_hidden' as const,
      said: 'cant see ur face',
    };

    await repo().record(remark);
    await repo().record(remark);

    expect(await h.db.select().from(photoFeedback)).toHaveLength(1);
  });

  it('goes when its photograph does', async () => {
    const at = await pair();
    const photo = await made(at, T(0));
    await repo().record({
      userId: at.userId,
      companionId: at.companionId,
      imageId: photo.id,
      messageSeq: 7,
      kind: 'likes_it',
      said: 'so cute',
    });

    await h.db.delete(companionImages).where(eq(companionImages.id, photo.id));

    expect(await h.db.select().from(photoFeedback)).toHaveLength(0);
  });
});

describe('what the check saw, kept on the photograph', () => {
  it('lands on the row by path', async () => {
    const at = await pair();
    const photo = await made(at, T(0));

    await new ImagesRepository(h.db as never).noteLooked(photo.path, {
      seen: { faceWhole: false },
      problems: [],
      ms: 1200,
    });

    const [after] = await h.db
      .select({ looked: companionImages.looked })
      .from(companionImages)
      .where(eq(companionImages.id, photo.id));
    expect(after.looked).toEqual({
      seen: { faceWhole: false },
      problems: [],
      ms: 1200,
    });
  });
});
