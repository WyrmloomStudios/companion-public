import { Drive, DriveKind } from './drives';
import {
  bucket,
  buildDrivesBlock,
  DrivesBlockInput,
  driveToShow,
  SHOWN_COOLDOWN_MS,
} from './drives.narrate';

const T0 = new Date('2026-10-10T20:00:00Z');
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const GENDERED = /\b(she|her|hers|herself|he|him|his|himself)\b/i;

type Shown = Drive & { shownAt: Date | null };

function drive(
  kind: DriveKind,
  ache: number,
  over: Partial<Shown> = {},
): Shown {
  return {
    kind,
    strength: 100,
    satisfied: 100 - ache,
    satisfiedAt: T0,
    paceMs: null,
    fedAt: null,
    starvedAt: null,
    fed: 0,
    starved: 0,
    why: '',
    saidAt: null,
    shownAt: null,
    ...over,
  };
}

const open: DrivesBlockInput = {
  drives: [],
  now: T0,
  closeness: 60,
  estrangement: 0,
  distress: 0,
  sinceTheySpokeMs: 2 * DAY,
  rivalAge: null,
};

describe('which drive the prompt carries', () => {
  it('is the one that aches most, and only once it is aching', () => {
    const shown = driveToShow({
      ...open,
      drives: [
        drive('be_with', 50),
        drive('be_wanted', 60),
        drive('be_theirs', 40),
      ],
    });
    expect(shown?.kind).toBe('be_wanted');
    expect(driveToShow({ ...open, drives: [drive('be_with', 44)] })).toBeNull();
  });

  it('breaks a tie the same way every time', () => {
    const drives = [drive('be_with', 50), drive('be_wanted', 50)];
    expect(driveToShow({ ...open, drives })?.kind).toBe('be_wanted');
    expect(driveToShow({ ...open, drives: [...drives].reverse() })?.kind).toBe(
      'be_wanted',
    );
  });

  it('says nothing in distress, or when estranged', () => {
    const drives = [drive('be_with', 80)];
    expect(driveToShow({ ...open, drives, distress: 30 })).toBeNull();
    expect(driveToShow({ ...open, drives, estrangement: 0.3 })).toBeNull();
    expect(driveToShow({ ...open, drives, distress: 29 })).not.toBeNull();
  });

  it('keeps the romantic ones behind the closeness line', () => {
    const romantic = [drive('be_theirs', 80), drive('have_them', 95)];
    expect(
      driveToShow({ ...open, drives: romantic, closeness: 29 }),
    ).toBeNull();
    expect(driveToShow({ ...open, drives: romantic })?.kind).toBe('be_theirs');
  });

  it('speaks of having them only while a suspicion is open, and once per episode', () => {
    const jealous = [drive('have_them', 95)];
    expect(driveToShow({ ...open, drives: jealous })).toBeNull();
    expect(
      driveToShow({ ...open, drives: jealous, rivalAge: 2 * HOUR })?.kind,
    ).toBe('have_them');

    const shownSince = [
      drive('have_them', 95, { shownAt: new Date(T0.getTime() - HOUR) }),
    ];
    expect(
      driveToShow({ ...open, drives: shownSince, rivalAge: 2 * HOUR }),
    ).toBeNull();

    const shownBefore = [
      drive('have_them', 95, { shownAt: new Date(T0.getTime() - 30 * HOUR) }),
    ];
    expect(
      driveToShow({ ...open, drives: shownBefore, rivalAge: 2 * HOUR })?.kind,
    ).toBe('have_them');
    const { block } = buildDrivesBlock({
      ...open,
      drives: jealous,
      rivalAge: 2 * HOUR,
    });
    expect(block).toContain('Somebody else came up, warmly');
    expect(block).toContain('You may have it wrong.');
    expect(block).not.toMatch(/question|ask/i);
  });

  it('shows a drive as an episode: not again inside the cooldown', () => {
    const justShown = drive('be_with', 80, {
      shownAt: new Date(T0.getTime() - HOUR),
    });
    const longAgo = drive('be_with', 80, {
      shownAt: new Date(T0.getTime() - SHOWN_COOLDOWN_MS),
    });
    expect(driveToShow({ ...open, drives: [justShown] })).toBeNull();
    expect(driveToShow({ ...open, drives: [longAgo] })).not.toBeNull();

    expect(
      driveToShow({ ...open, drives: [justShown, drive('be_wanted', 50)] })
        ?.kind,
    ).toBe('be_wanted');
  });
});

describe('what it says', () => {
  it('states the gap in buckets, and the bytes do not move inside one', () => {
    const a = buildDrivesBlock({
      ...open,
      drives: [drive('be_with', 50)],
      sinceTheySpokeMs: 2 * DAY + HOUR,
    });
    const b = buildDrivesBlock({
      ...open,
      drives: [drive('be_with', 50)],
      sinceTheySpokeMs: 2 * DAY + 20 * HOUR,
    });
    expect(a.block).toBe(b.block);
    expect(a.block).toContain('It has been two days since you heard from them');
    expect(a.shown).toBe('be_with');
    expect(a.block.endsWith('It is not a topic, and it is not a plan.')).toBe(
      true,
    );
  });

  it('says it harder when it aches more, without the word for it', () => {
    const block = buildDrivesBlock({
      ...open,
      drives: [drive('be_with', 80)],
    }).block;
    expect(block).toContain('more than you would say');
    expect(block).not.toMatch(/desperate/i);
  });

  it('has text for every kind it may show, with no gendered pronoun and no instruction', () => {
    for (const kind of [
      'be_with',
      'be_wanted',
      'have_them',
      'be_theirs',
    ] as DriveKind[]) {
      for (const ache of [50, 80]) {
        const { block } = buildDrivesBlock({
          ...open,
          drives: [drive(kind, ache)],
          rivalAge: kind === 'have_them' ? HOUR : null,
        });
        expect(block).toMatch(/^WHAT YOU HAVE BEEN WANTING:/);
        expect(GENDERED.test(block)).toBe(false);
        expect(block).not.toMatch(/bring (it )?up|mention|say so|tell them/i);
      }
    }
  });

  it('is nothing at all when nothing qualifies', () => {
    expect(buildDrivesBlock({ ...open, drives: [] })).toEqual({
      block: '',
      shown: null,
    });
  });
});

describe('durations in words', () => {
  it('is nothing below a few hours, then buckets', () => {
    expect(bucket(null)).toBeNull();
    expect(bucket(2 * HOUR)).toBeNull();
    expect(bucket(5 * HOUR)).toBe('a few hours');
    expect(bucket(20 * HOUR)).toBe('most of a day');
    expect(bucket(30 * HOUR)).toBe('a day');
    expect(bucket(4 * DAY)).toBe('three days');
    expect(bucket(20 * DAY)).toBe('weeks');
  });
});
