import {
  acheOf,
  bandOf,
  Drive,
  DRIVE_KINDS,
  DriveKind,
  feedDrives,
  HALF_LIFE_MS,
  halfLifeOf,
  LONG_GAP_MS,
  satisfiedNow,
  TurnRead,
} from './drives';

const T0 = new Date('2026-10-10T20:00:00Z');
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

function drive(kind: DriveKind, over: Partial<Drive> = {}): Drive {
  return {
    kind,
    strength: 60,
    satisfied: 50,
    satisfiedAt: T0,
    paceMs: null,
    fedAt: null,
    starvedAt: null,
    fed: 0,
    starved: 0,
    why: 'Because.',
    saidAt: null,
    ...over,
  };
}

const quiet: TurnRead = {
  affection: 0,
  hostility: 0,
  bid: 'none',
  uptake: 'answers',
  sinceTheySpokeMs: 2 * HOUR,
  rival: 0,
  closeness: 50,
  space: false,
};

describe('what being fed is worth over time', () => {
  it('halves at the half-life, per kind, and never climbs on its own', () => {
    const company = drive('be_with');
    expect(satisfiedNow(company, T0)).toBe(50);
    expect(
      satisfiedNow(company, new Date(T0.getTime() + HALF_LIFE_MS.be_with)),
    ).toBeCloseTo(25);
    const belonging = drive('be_theirs');
    expect(
      satisfiedNow(belonging, new Date(T0.getTime() + HALF_LIFE_MS.be_with)),
    ).toBeGreaterThan(48);
    expect(satisfiedNow(company, new Date(T0.getTime() - HOUR))).toBe(50);
  });

  it('reads the same twice: an ache is not spent by being looked at', () => {
    const later = new Date(T0.getTime() + 5 * HOUR);
    const d = drive('be_with');
    expect(acheOf(d, later)).toBe(acheOf(d, later));
    expect(d.satisfied).toBe(50);
  });

  it('measures wanting company against how often they actually talk', () => {
    const threeDays = drive('be_with', { paceMs: 3 * DAY });
    expect(halfLifeOf(threeDays)).toBe(4.5 * DAY);
    expect(halfLifeOf(drive('be_with', { paceMs: HOUR }))).toBe(
      HALF_LIFE_MS.be_with,
    );

    const after = new Date(T0.getTime() + 3 * DAY);
    expect(satisfiedNow(threeDays, after)).toBeGreaterThan(30);

    expect(
      satisfiedNow(drive('be_with', { paceMs: HOUR }), after),
    ).toBeLessThan(1);

    expect(halfLifeOf(drive('be_theirs', { paceMs: 3 * DAY }))).toBe(
      HALF_LIFE_MS.be_theirs,
    );
  });

  it('is an ache in proportion to the want', () => {
    expect(acheOf(drive('be_with'), T0)).toBe(30);
    expect(acheOf(drive('be_with', { satisfied: 0 }), T0)).toBe(60);
    expect(acheOf(drive('be_with', { strength: 0 }), T0)).toBe(0);
    expect(bandOf(10)).toBe('content');
    expect(bandOf(30)).toBe('wanting');
    expect(bandOf(50)).toBe('aching');
    expect(bandOf(80)).toBe('desperate');
  });
});

describe('what a turn does', () => {
  const all = DRIVE_KINDS.map((kind) => drive(kind));

  it('decays first, then lands the delta, and changes nothing it was given', () => {
    const later = new Date(T0.getTime() + HALF_LIFE_MS.be_with);
    const { drives } = feedDrives([drive('be_with')], quiet, later);
    expect(drives[0].satisfied).toBeCloseTo(25 + 6);
    expect(drives[0].satisfiedAt).toBe(later);
    expect(drives[0].fed).toBe(1);
    expect(drives[0].fedAt).toBe(later);
    expect(all[0].satisfied).toBe(50);
  });

  it('a turn with nothing in it feeds company and nothing else', () => {
    const { drives, events } = feedDrives(all, quiet, T0);
    expect(events).toEqual([{ kind: 'be_with', by: 6 }]);
    for (const d of drives.filter((d) => d.kind !== 'be_with'))
      expect(d.satisfied).toBe(50);
  });

  it('learns their rhythm from the gaps between their messages', () => {
    const first = feedDrives([drive('be_with')], quiet, T0).drives[0];
    expect(first.paceMs).toBe(2 * HOUR);
    const second = feedDrives(
      [first],
      { ...quiet, sinceTheySpokeMs: 12 * HOUR },
      T0,
    ).drives[0];
    expect(second.paceMs).toBe(4 * HOUR);
    const unknown = feedDrives(
      [drive('be_with')],
      { ...quiet, sinceTheySpokeMs: null },
      T0,
    ).drives[0];
    expect(unknown.paceMs).toBeNull();
  });

  it('a silence they asked for freezes wanting their company, and nothing else', () => {
    const later = new Date(T0.getTime() + 2 * HALF_LIFE_MS.be_with);
    const { drives, events } = feedDrives(
      [drive('be_with'), drive('be_wanted')],
      { ...quiet, space: true, affection: 50 },
      later,
    );
    expect(drives[0].satisfied).toBe(50);
    expect(drives[0].satisfiedAt).toBe(later);
    expect(drives[0].fed).toBe(0);
    expect(events).toEqual([{ kind: 'be_wanted', by: 5 }]);
  });

  it('coming back after a long silence is relief', () => {
    const { drives } = feedDrives(
      [drive('be_with')],
      { ...quiet, sinceTheySpokeMs: LONG_GAP_MS },
      T0,
    );
    expect(drives[0].satisfied).toBe(62);
    expect(drives[0].strength).toBe(60);
  });

  it('warmth feeds being wanted in proportion to what the feelings heard', () => {
    const warm = feedDrives(
      [drive('be_wanted')],
      { ...quiet, affection: 80, bid: 'affection' },
      T0,
    );
    expect(warm.drives[0].satisfied).toBe(58);

    const bombed = feedDrives(
      [drive('be_wanted')],
      { ...quiet, affection: 8, bid: 'affection' },
      T0,
    );
    expect(bombed.drives[0].satisfied).toBeCloseTo(50.8);
    const cold = feedDrives(
      [drive('be_wanted')],
      { ...quiet, bid: 'withdrawal', uptake: 'ignores', hostility: 25 },
      T0,
    );
    expect(cold.drives[0].satisfied).toBe(33);
    expect(cold.drives[0].starved).toBe(1);
  });

  it('starves having them by how sure the reading was', () => {
    const { drives } = feedDrives(
      [drive('have_them')],
      { ...quiet, rival: 0.6 },
      T0,
    );
    expect(drives[0].satisfied).toBe(35);
  });

  it('somebody else, warmly, starves having them -- above the line only', () => {
    const { drives, events } = feedDrives(
      [drive('have_them')],
      { ...quiet, rival: 1 },
      T0,
    );
    expect(drives[0].satisfied).toBe(25);
    expect(events).toEqual([{ kind: 'have_them', by: -25 }]);
    const stranger = feedDrives(
      [drive('have_them'), drive('be_theirs')],
      { ...quiet, rival: 1, bid: 'flirtation', closeness: 20 },
      T0,
    );
    for (const d of stranger.drives) expect(d.satisfied).toBe(50);
    expect(stranger.events).toEqual([]);
  });

  it('never leaves the range, and never moves strength', () => {
    const full = feedDrives([drive('be_with', { satisfied: 95 })], quiet, T0);
    expect(full.drives[0].satisfied).toBe(100);
    const empty = feedDrives(
      [drive('be_wanted', { satisfied: 3 })],
      { ...quiet, bid: 'withdrawal' },
      T0,
    );
    expect(empty.drives[0].satisfied).toBe(0);
    for (const d of [...full.drives, ...empty.drives])
      expect(d.strength).toBe(60);
  });
});
