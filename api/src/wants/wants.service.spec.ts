import { WantRow } from './wants.repository';
import { looksLikeAsking, WantsService } from './wants.service';

const HOUR = 60 * 60 * 1000;
const now = new Date('2026-10-10T18:00:00Z');

const forming: WantRow = {
  id: 'w1',
  userId: 'u1',
  companionId: 'c1',
  shape: 'attention',
  what: 'call you tonight instead of texting',
  because: 'I miss hearing a voice at the end of the day.',
  strength: 6,
  romantic: false,
  deadlineHint: null,
  status: 'forming',
  settledWhy: null,
  expectationId: null,
  voicedInMessageId: null,
  raisedAt: null,
  voicedAt: null,
  settledAt: null,
  expiresAt: new Date(now.getTime() + 2 * 24 * HOUR),
  createdAt: new Date(now.getTime() - HOUR),
};

function service(open: WantRow | null, settled: WantRow[] = []) {
  const repo = {
    open: jest.fn(() => Promise.resolve(open)),
    heeded: jest.fn(() =>
      Promise.resolve({ settled: 0, saidYes: 0, cameThrough: 0, agreed: 0 }),
    ),
    recentlySettled: jest.fn(() => Promise.resolve(settled)),
    markRaised: jest.fn(() => Promise.resolve(true)),
  };
  return { service: new WantsService(repo as never), repo };
}

describe('whether this reply asked for it', () => {
  it('needs most of the want, not one shared word', () => {
    expect(looksLikeAsking('call me tonight', 'I made pasta tonight')).toBe(
      false,
    );
    expect(
      looksLikeAsking('call me tonight', 'can you call me tonight instead?'),
    ).toBe(true);
    expect(
      looksLikeAsking(
        'send you a picture of the shelf once it is up',
        'send me a picture of that shelf when it is up, I want to see it',
      ),
    ).toBe(true);
    expect(
      looksLikeAsking('send you a picture of the shelf', 'what a day'),
    ).toBe(false);
  });

  it('marks the want raised only on a reply that looks like the ask', async () => {
    const { service: s, repo } = service(forming);
    await s.noticeRaised('u1', 'c1', 'long day, pasta tonight');
    expect(repo.markRaised).not.toHaveBeenCalled();
    await s.noticeRaised(
      'u1',
      'c1',
      'hey, call me tonight instead of texting?',
    );
    expect(repo.markRaised).toHaveBeenCalledWith('w1');
  });
});

describe('the stance', () => {
  const { service: s } = service(forming);

  it('waits, or asks now when steered', () => {
    expect(s.stanceFor(forming, { steered: false, now })).toBe('wait');
    expect(s.stanceFor(forming, { steered: true, now })).toBe('raise');
  });

  it('holds off for two hours after it was raised, then waits again', () => {
    const raised = { ...forming, raisedAt: new Date(now.getTime() - HOUR) };
    expect(s.stanceFor(raised, { steered: true, now })).toBe('asked');
    const earlier = {
      ...forming,
      raisedAt: new Date(now.getTime() - 3 * HOUR),
    };
    expect(s.stanceFor(earlier, { steered: false, now })).toBe('wait');
  });

  it('has nothing to say about a want that is not forming', () => {
    expect(
      s.stanceFor({ ...forming, status: 'voiced' }, { steered: true }),
    ).toBe('wait');
    expect(s.stanceFor(null, { steered: true })).toBe('wait');
  });
});

describe('what the prompt is given', () => {
  it('hides a romantic want once closeness has fallen under the gate', async () => {
    const romantic = { ...forming, romantic: true };
    const { service: s } = service(romantic);
    expect((await s.forPrompt('u1', 'c1', now, 20)).want).toBeNull();
    expect((await s.forPrompt('u1', 'c1', now, 45)).want).toBe(romantic);

    expect(
      (await service(forming).service.forPrompt('u1', 'c1', now, 0)).want,
    ).toBe(forming);
  });

  it('shows a settled want for two days, then nothing', async () => {
    const settled = {
      ...forming,
      status: 'refused' as const,
      settledWhy: 'declined',
      settledAt: new Date(now.getTime() - HOUR),
    };
    expect(
      (await service(null, [settled]).service.forPrompt('u1', 'c1', now)).want,
    ).toBe(settled);
    const old = {
      ...settled,
      settledAt: new Date(now.getTime() - 3 * 24 * HOUR),
    };
    expect(
      (await service(null, [old]).service.forPrompt('u1', 'c1', now)).want,
    ).toBeNull();
  });
});

describe('what initiation may ask for', () => {
  it('offers a forming want never raised, and nothing once it has been', async () => {
    expect(await service(forming).service.forInitiation('u1', 'c1')).toBe(
      forming,
    );
    const raised = {
      ...forming,
      raisedAt: new Date(now.getTime() - 30 * HOUR),
    };
    expect(await service(raised).service.forInitiation('u1', 'c1')).toBeNull();
    expect(
      await service({ ...forming, status: 'voiced' }).service.forInitiation(
        'u1',
        'c1',
      ),
    ).toBeNull();
  });
});
