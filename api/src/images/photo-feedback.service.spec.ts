import { PhotoFeedbackService } from './photo-feedback.service';

const AT = new Date('2026-10-15T20:00:00Z');
const PHOTO = { id: 'img-1', description: 'a selfie', seq: 40 };

function build(
  over: {
    photo?: typeof PHOTO | null;
    since?: number;
    reply?: string | Error;
  } = {},
) {
  const repo = {
    latestDelivered: jest
      .fn()
      .mockResolvedValue(over.photo === undefined ? PHOTO : over.photo),
    userMessagesBetween: jest.fn().mockResolvedValue(over.since ?? 1),
    record: jest.fn().mockResolvedValue(undefined),
  };
  const reply =
    over.reply ??
    JSON.stringify({
      about_photo: true,
      kind: 'face_hidden',
      words: 'cant see ur face',
    });
  const llm = {
    chat:
      reply instanceof Error
        ? jest.fn().mockRejectedValue(reply)
        : jest.fn().mockResolvedValue(reply),
  };
  return {
    service: new PhotoFeedbackService(repo as never, llm as never),
    repo,
    llm,
  };
}

const message = (content: string) => ({
  userId: 'u1',
  companionId: 'c1',
  conversationId: 'conv-1',
  content,
  seq: 42,
  at: AT,
});

describe('reading a message for a remark about a photograph', () => {
  it('records what they said about the photograph she sent', async () => {
    const { service, repo } = build();

    await service.noticeIn(message('lol i cant see ur face'));

    expect(repo.record).toHaveBeenCalledWith({
      userId: 'u1',
      companionId: 'c1',
      imageId: 'img-1',
      messageSeq: 42,
      kind: 'face_hidden',
      said: 'cant see ur face',
    });
  });

  it('looks only at photographs sent in the last half hour, before it', async () => {
    const { service, repo } = build();

    await service.noticeIn(message('cute pic'));

    const [, before, since] = repo.latestDelivered.mock.calls[0] as [
      unknown,
      number,
      Date,
    ];
    expect(before).toBe(42);
    expect(AT.getTime() - since.getTime()).toBe(30 * 60_000);
  });

  it('counts how far they moved on up to this message, by seq', async () => {
    const { service, repo } = build();

    await service.noticeIn(message('cute pic'));

    expect(repo.userMessagesBetween).toHaveBeenCalledWith('conv-1', 40, 42);
  });

  it('never queues ahead of a reply', async () => {
    const { service, llm } = build();

    await service.noticeIn(message('cute pic'));

    expect(llm.chat.mock.calls[0][2]).toMatchObject({ background: true });
  });

  it('judges any words soon after a photograph, not a list of them', async () => {
    const { service, repo } = build({
      reply: JSON.stringify({
        about_photo: true,
        kind: 'looks_fake',
        words: 'is that photoshopped?',
      }),
    });

    await service.noticeIn(message('is that photoshopped?'));

    expect(repo.record).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'looks_fake' }),
    );
  });

  it('asks nothing when no photograph was sent lately', async () => {
    const { service, llm } = build({ photo: null });

    await service.noticeIn(message('cute pic'));

    expect(llm.chat).not.toHaveBeenCalled();
  });

  it('asks nothing once they have moved on', async () => {
    const { service, llm } = build({ since: 4 });

    await service.noticeIn(message('cute'));

    expect(llm.chat).not.toHaveBeenCalled();
  });

  it('records nothing the judge says is not about it', async () => {
    const { service, repo } = build({
      reply: JSON.stringify({ about_photo: false }),
    });

    await service.noticeIn(message('your cat is cute'));

    expect(repo.record).not.toHaveBeenCalled();
  });

  it('never throws, whatever fails', async () => {
    const { service } = build({ reply: new Error('provider down') });

    await expect(
      service.noticeIn(message('cute pic')),
    ).resolves.toBeUndefined();
  });
});
