import { ChannelLinksRepository } from '../../src/channels/channel-links.repository';
import { Harness, harness } from './harness';

let h: Harness;
let repo: ChannelLinksRepository;

beforeAll(async () => {
  h = await harness();
  repo = new ChannelLinksRepository(h.db);
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  await h.reset();
});

describe('channel links', () => {
  it('ties a chat to a user, with the timezone the turn needs', async () => {
    const { userId, companionId } = await h.somebody();
    expect(await repo.link(userId, 'telegram', '42')).toBe('linked');
    const link = await repo.linkFor('telegram', '42');
    expect(link).toMatchObject({
      userId,
      platform: 'telegram',
      platformId: '42',
      companionId: null,
      timezone: expect.any(String) as string,
    });
    await repo.setCompanion('telegram', '42', companionId);
    expect((await repo.linkFor('telegram', '42'))?.companionId).toBe(
      companionId,
    );
    expect(await repo.linksOf(userId)).toHaveLength(1);
  });

  it("replaces the same user's earlier chat, and refuses another user's chat", async () => {
    const a = await h.somebody();
    const b = await h.somebody();
    await repo.link(a.userId, 'telegram', '1');
    await repo.link(a.userId, 'telegram', '2');
    expect((await repo.linksOf(a.userId)).map((l) => l.platformId)).toEqual([
      '2',
    ]);
    expect(await repo.link(b.userId, 'telegram', '2')).toBe('taken');
    expect((await repo.linkFor('telegram', '2'))?.userId).toBe(a.userId);

    expect(await repo.link(a.userId, 'telegram', '2')).toBe('linked');
  });

  it("unlinks only the owner's own chat", async () => {
    const a = await h.somebody();
    const b = await h.somebody();
    await repo.link(a.userId, 'telegram', '7');
    expect(await repo.unlinkOwn(b.userId, 'telegram', '7')).toBe(false);
    expect(await repo.linkFor('telegram', '7')).not.toBeNull();
    expect(await repo.unlinkOwn(a.userId, 'telegram', '7')).toBe(true);
    expect(await repo.linkFor('telegram', '7')).toBeNull();
    expect(await repo.unlink('telegram', '7')).toBe(false);
  });
});
