import { couldPhotograph } from './plausible-photo';
import { Taken } from './taken';
import { PastSources, whereSheWas } from './taken-where';

const PAIR = { userId: 'u', companionId: 'c' };
const NOW = new Date('2026-10-15T17:30:00.000Z');

const YESTERDAY: Taken = {
  at: new Date('2026-10-14T13:00:00.000Z'),
  hour: 14,
  date: '2026-10-14',
  dayStart: new Date('2026-10-13T23:00:00.000Z'),
  dayEnd: new Date('2026-10-14T23:00:00.000Z'),
  daysAgo: 1,
  reach: 'day',
  said: 'yesterday',
};

const LAST_SUMMER: Taken = {
  at: new Date('2026-06-17T13:00:00.000Z'),
  hour: 14,
  date: '2026-06-17',
  dayStart: new Date('2026-06-16T23:00:00.000Z'),
  dayEnd: new Date('2026-06-17T23:00:00.000Z'),
  daysAgo: 120,
  reach: 'long',
  said: 'last summer',
};

function sources(over: Partial<PastSources> = {}) {
  const fake = {
    lifeAt: jest.fn(async () => ['lives in a flat in Hackney']),
    eventsAt: jest.fn(async () => [
      'spent the afternoon at the beach with Maya',
    ]),
    doingAt: jest.fn(async () => 'Shift at the cafe'),
    tripsTouching: jest.fn(async () => [] as { place: string }[]),
    ...over,
  };
  return fake;
}

describe('where she was, a day she can look up', () => {
  it('reads that day: her week at that hour, and what she did', async () => {
    const read = sources();

    const where = await whereSheWas(read, PAIR, YESTERDAY, NOW);

    expect(read.eventsAt).toHaveBeenCalledWith('u', 'c', YESTERDAY.at);
    expect(read.doingAt).toHaveBeenCalledWith('u', 'c', YESTERDAY.at);
    expect(where).toEqual({
      now: 'Shift at the cafe',
      doing: ['spent the afternoon at the beach with Maya'],
      life: ['lives in a flat in Hackney'],
    });
  });

  it("lets yesterday's beach through the gate", async () => {
    const where = await whereSheWas(sources(), PAIR, YESTERDAY, NOW);

    expect(couldPhotograph('a pic at the beach', where)).toMatchObject({
      kind: 'doing',
    });
  });

  it('still refuses somewhere she was not', async () => {
    const where = await whereSheWas(sources(), PAIR, YESTERDAY, NOW);

    expect(couldPhotograph('a pic at the Eiffel Tower', where)).toBeNull();
  });

  it('counts a trip she was on then', async () => {
    const read = sources({
      eventsAt: jest.fn(async () => []),
      tripsTouching: jest.fn(async () => [{ place: 'Lisbon' }]),
    });

    const where = await whereSheWas(read, PAIR, YESTERDAY, NOW);

    expect(couldPhotograph('a photo of Lisbon', where)).not.toBeNull();
  });
});

describe('where she was, long ago', () => {
  it('reads no week and no day, only what is hers and her trips', async () => {
    const tripsTouching = jest.fn(async () => [{ place: 'Lisbon' }]);
    const read = sources({ tripsTouching });

    const where = await whereSheWas(read, PAIR, LAST_SUMMER, NOW);

    expect(read.eventsAt).not.toHaveBeenCalled();
    expect(read.doingAt).not.toHaveBeenCalled();
    expect(where.now).toBeNull();
    expect(where.doing).toEqual(['a trip to Lisbon']);

    const [, , from, to] = tripsTouching.mock.calls[0] as unknown as [
      string,
      string,
      Date,
      Date,
    ];

    expect(NOW.getTime() - from.getTime()).toBe(365 * 86_400_000);
    expect(to).toEqual(NOW);
  });

  it('lets a plain selfie through whenever it was taken', async () => {
    const where = await whereSheWas(
      sources({ lifeAt: jest.fn(async () => []) }),
      PAIR,
      LAST_SUMMER,
      NOW,
    );

    expect(couldPhotograph('a selfie', where)).toMatchObject({ kind: 'self' });
  });
});

describe('a read that fails', () => {
  it('puts nothing there, and does not throw', async () => {
    const read = sources({
      eventsAt: jest.fn(async () => {
        throw new Error('db down');
      }),
      doingAt: jest.fn(async () => {
        throw new Error('db down');
      }),
    });

    const where = await whereSheWas(read, PAIR, YESTERDAY, NOW);

    expect(where.now).toBeNull();
    expect(where.doing).toEqual([]);
    expect(where.life).toEqual(['lives in a flat in Hackney']);
  });
});

describe('the trips a day can show', () => {
  it('are those touching that local day, and never after now', async () => {
    const tripsTouching = jest.fn(async () => [] as { place: string }[]);
    const today: Taken = {
      ...YESTERDAY,
      at: new Date('2026-10-15T15:00:00.000Z'),
      date: '2026-10-15',
      dayStart: new Date('2026-10-14T23:00:00.000Z'),
      dayEnd: new Date('2026-10-15T23:00:00.000Z'),
      daysAgo: 0,
    };

    await whereSheWas(sources({ tripsTouching }), PAIR, today, NOW);

    const [, , from, to] = tripsTouching.mock.calls[0] as unknown as [
      string,
      string,
      Date,
      Date,
    ];
    expect(from).toEqual(today.dayStart);
    expect(to).toEqual(NOW);
  });
});
