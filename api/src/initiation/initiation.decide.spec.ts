import {
  InitiationInput,
  RaisableEpisode,
  UntoldEvent,
  UntoldLifeChange,
  Found,
  Wanted,
  amendsUrge,
  askingUrge,
  blockedBy,
  checkInUrge,
  decideInitiation,
  lifeNewsUrge,
  repairUrge,
  sharingUrge,
  urge,
} from './initiation.decide';
import { seededRandom } from '../chat/texting';
import { TEMPERAMENTS } from '../emotion/temperament';

const bigNews: UntoldEvent = {
  id: 'event-1',
  activity: 'her boss finally signed off on the transfer',
  emotionalWeight: 8,
};

const base: InitiationInput = {
  companionIsResting: false,
  companionHour: 14,
  hourForThem: 14,
  sinceLastMessageMs: 9 * 60 * 60 * 1000,
  sinceLastInitiationMs: null,
  askedForSpaceMs: null,
  todayForCompanion: '2026-09-20',
  theyApologised: false,
  theirMessageUnanswered: false,
  estrangement: 0,
  untold: [bigNews],
  temperament: TEMPERAMENTS.Sap,
  state: { energy: 70, warmth: 70, guard: 30, inhibition: 30 },
};

const alwaysWilling = () => 0;

const input = (over: Partial<InitiationInput>): InitiationInput => ({
  ...base,
  ...over,
});

describe('when she must not reach out', () => {
  it('not while she is asleep', () => {
    expect(
      decideInitiation(input({ companionIsResting: true }), alwaysWilling),
    ).toBeNull();
  });

  it('not in the middle of her own night either', () => {
    for (const companionHour of [0, 3, 5, 7, 23]) {
      expect(
        decideInitiation(
          input({ companionHour, companionIsResting: false }),
          alwaysWilling,
        ),
      ).toBeNull();
    }
  });

  it('not in the small hours for them', () => {
    for (const hourForThem of [0, 3, 6, 8, 22, 23]) {
      expect(
        decideInitiation(input({ hourForThem }), alwaysWilling),
      ).toBeNull();
    }
  });

  it('but does in the middle of their day', () => {
    for (const hourForThem of [9, 13, 19, 21]) {
      expect(
        decideInitiation(input({ hourForThem }), alwaysWilling),
      ).not.toBeNull();
    }
  });

  it('not on top of a conversation that just happened', () => {
    expect(
      decideInitiation(
        input({ sinceLastMessageMs: 20 * 60 * 1000 }),
        alwaysWilling,
      ),
    ).toBeNull();
  });

  it('not twice in a day', () => {
    expect(
      decideInitiation(
        input({ sinceLastInitiationMs: 2 * 60 * 60 * 1000 }),
        alwaysWilling,
      ),
    ).toBeNull();
  });

  it('and never because time has passed', () => {
    const forever = input({
      untold: [],
      sinceLastMessageMs: 30 * 24 * 60 * 60 * 1000,
      sinceLastInitiationMs: 30 * 24 * 60 * 60 * 1000,
    });

    expect(decideInitiation(forever, alwaysWilling)).toBeNull();
  });

  it('nor to tell them something that does not matter', () => {
    const small: UntoldEvent = {
      id: 'event-2',
      activity: 'had a sandwich',
      emotionalWeight: 2,
    };

    expect(
      decideInitiation(input({ untold: [small] }), alwaysWilling),
    ).toBeNull();
  });
});

describe('what she picks', () => {
  it('the biggest thing, not the most recent', () => {
    const small: UntoldEvent = {
      id: 'a',
      activity: 'queue',
      emotionalWeight: 6,
    };
    const huge: UntoldEvent = {
      id: 'b',
      activity: 'the call',
      emotionalWeight: 9,
    };

    const decision = decideInitiation(
      input({ untold: [small, huge] }),
      alwaysWilling,
    );

    expect(decision?.eventId).toBe('b');
  });

  it('says what it was about', () => {
    const decision = decideInitiation(base, alwaysWilling);
    expect(decision?.because).toBe(bigNews.activity);
    expect(decision?.reason).toBe('daily_event');
  });
});

describe('who reaches out', () => {
  const rate = (over: Partial<InitiationInput>) =>
    Array.from({ length: 400 }, (_unused, i) =>
      decideInitiation(input(over), seededRandom(`i${i}`)),
    ).filter(Boolean).length / 400;

  it('some people always text first and some never do', () => {
    expect(rate({ temperament: TEMPERAMENTS.Maze })).toBeGreaterThan(
      rate({ temperament: TEMPERAMENTS.Andrea }) * 2,
    );
  });

  it('and she reaches out less when she is holding something back', () => {
    expect(
      rate({ state: { ...base.state, guard: 90, inhibition: 90 } }),
    ).toBeLessThan(
      rate({ state: { ...base.state, guard: 10, inhibition: 10 } }),
    );
  });

  it('and less when she is flat', () => {
    expect(rate({ state: { ...base.state, energy: 10 } })).toBeLessThan(
      rate({ state: { ...base.state, energy: 95 } }),
    );
  });

  it('anything that clears the gate can actually be sent', () => {
    const borderline: UntoldEvent = {
      id: 'c',
      activity: 'the thing at work',
      emotionalWeight: 5,
    };

    expect(urge(borderline, base)).toBeGreaterThan(0);
  });

  it('bigger news gets told sooner', () => {
    const mild = { ...bigNews, emotionalWeight: 6 };
    expect(urge(mild, base)).toBeLessThan(urge(bigNews, base));
  });
});

describe('determinism', () => {
  it('decides the same way twice from the same seed', () => {
    expect(decideInitiation(base, seededRandom('s'))).toEqual(
      decideInitiation(base, seededRandom('s')),
    );
  });
});

describe('revalidating before she actually sends', () => {
  it('says nothing is in the way when nothing is', () => {
    expect(blockedBy(base)).toBeNull();
  });

  it('names what changed, so the log says why she went quiet', () => {
    expect(blockedBy(input({ muted: true }))).toBe(
      'the companion has them muted',
    );
    expect(blockedBy(input({ companionIsResting: true }))).toBe(
      'the companion is resting',
    );
    expect(blockedBy(input({ hourForThem: 3 }))).toBe(
      'the middle of their night',
    );
    expect(blockedBy(input({ sinceLastMessageMs: 60_000 }))).toBe(
      'they spoke recently',
    );

    expect(blockedBy(input({ untold: [] }))).toBeNull();
    expect(decideInitiation(input({ untold: [] }), () => 0)).toBeNull();
  });

  it('catches the user having started talking while she queued', () => {
    expect(
      blockedBy(input({ sinceLastMessageMs: 5 * 60 * 1000 })),
    ).not.toBeNull();
  });

  it('does not re-roll the dice', () => {
    const reluctant = input({ temperament: TEMPERAMENTS.Andrea });

    expect(blockedBy(reluctant)).toBeNull();
  });
});

describe('they asked for space', () => {
  const DAY = 24 * 60 * 60 * 1000;

  it('does not stop her when nobody has asked', () => {
    expect(blockedBy({ ...base, askedForSpaceMs: null })).not.toBe(
      'they asked for space',
    );
  });

  it('stops her the same day', () => {
    expect(blockedBy({ ...base, askedForSpaceMs: 60_000 })).toBe(
      'they asked for space',
    );
  });

  it('still stops her the next morning', () => {
    expect(blockedBy({ ...base, askedForSpaceMs: DAY })).toBe(
      'they asked for space',
    );
  });

  it('lets go after a few days', () => {
    expect(blockedBy({ ...base, askedForSpaceMs: 4 * DAY })).not.toBe(
      'they asked for space',
    );
  });

  it('outranks anything that would otherwise have her reach out', () => {
    const eager = {
      ...base,
      askedForSpaceMs: DAY,
      sinceLastInitiationMs: 30 * DAY,
      untold: base.untold.length ? base.untold : [],
    };
    expect(blockedBy(eager)).toBe('they asked for space');
  });
});

describe('their last message is unanswered', () => {
  it('does not stop her when they are not waiting on anything', () => {
    expect(blockedBy({ ...base, theirMessageUnanswered: false })).not.toBe(
      'their last message is unanswered',
    );
  });

  it('stops her opening a new subject over the top of it', () => {
    expect(blockedBy({ ...base, theirMessageUnanswered: true })).toBe(
      'their last message is unanswered',
    );
  });

  it('does not care why it went unanswered', () => {
    const hours = 6 * 60 * 60 * 1000;
    expect(
      blockedBy({
        ...base,
        theirMessageUnanswered: true,
        sinceLastMessageMs: hours,
      }),
    ).toBe('their last message is unanswered');
  });

  it('is not covered by the settle gate', () => {
    const stale = { ...base, sinceLastMessageMs: 6 * 60 * 60 * 1000 };
    expect(blockedBy(stale)).not.toBe('they spoke recently');
    expect(blockedBy({ ...stale, theirMessageUnanswered: true })).toBe(
      'their last message is unanswered',
    );
  });
});

describe('the companion is finished with them', () => {
  it('does not reach out to somebody she is done with', () => {
    expect(blockedBy({ ...base, estrangement: 1 })).toBe(
      'the companion is finished with them',
    );
  });

  it('still reaches out to somebody she has merely fallen out with', () => {
    expect(blockedBy({ ...base, estrangement: 0.4 })).not.toBe(
      'the companion is finished with them',
    );
  });
});

describe('checking in', () => {
  const HOUR = 60 * 60 * 1000;
  const quiet = { ...base, sinceLastMessageMs: 40 * HOUR, untold: [] };

  it('is not something a companion who does not lead does', () => {
    expect(checkInUrge({ ...quiet, temperament: TEMPERAMENTS.Sap })).toBe(0);
    expect(
      checkInUrge({ ...quiet, temperament: TEMPERAMENTS.Andrea }),
    ).toBeGreaterThan(0);
  });

  it('wants it to have actually been a while', () => {
    const recent = {
      ...quiet,
      temperament: TEMPERAMENTS.Andrea,
      sinceLastMessageMs: 2 * HOUR,
    };
    expect(checkInUrge(recent)).toBe(0);
  });

  it('gets likelier the longer the silence', () => {
    const t = TEMPERAMENTS.Andrea;
    const aDay = checkInUrge({
      ...quiet,
      temperament: t,
      sinceLastMessageMs: 30 * HOUR,
    });
    const aWeek = checkInUrge({
      ...quiet,
      temperament: t,
      sinceLastMessageMs: 7 * 24 * HOUR,
    });
    expect(aWeek).toBeGreaterThan(aDay);
  });

  it('never outranks her own news', () => {
    const hasNews = { ...quiet, temperament: TEMPERAMENTS.Andrea };
    const decision = decideInitiation(hasNews, () => 0);
    expect(decision?.reason).toBe('check_in');

    const withEvent = { ...hasNews, untold: base.untold };
    expect(decideInitiation(withEvent, () => 0)?.reason).toBe('daily_event');
  });

  it('is keyed on the day, so she does it at most once', () => {
    const decision = decideInitiation(
      {
        ...quiet,
        temperament: TEMPERAMENTS.Andrea,
        todayForCompanion: '2026-09-20',
      },
      () => 0,
    );
    expect(decision?.dedupeKey).toBe('check_in:2026-09-20');
    expect(decision?.eventId).toBeNull();
  });

  it('obeys every prohibition the other reason obeys', () => {
    const t = TEMPERAMENTS.Andrea;
    for (const over of [
      { askedForSpaceMs: 60_000 },
      { theirMessageUnanswered: true },
      { estrangement: 1 },
      { companionIsResting: true },
    ]) {
      expect(
        decideInitiation({ ...quiet, temperament: t, ...over }, () => 0),
      ).toBeNull();
    }
  });
});

describe('repair', () => {
  const HOUR = 60 * 60 * 1000;
  const bruised = {
    ...base,
    untold: [],
    sinceLastMessageMs: 30 * HOUR,
    estrangement: 0.4,
    theyApologised: true,
    temperament: TEMPERAMENTS.Ember,
  };

  it('never goes first', () => {
    expect(repairUrge({ ...bruised, theyApologised: false })).toBe(0);
  });

  it('needs something still to mend', () => {
    expect(repairUrge({ ...bruised, estrangement: 0 })).toBe(0);
    expect(repairUrge({ ...bruised, estrangement: 0.05 })).toBe(0);
    expect(repairUrge(bruised)).toBeGreaterThan(0);
  });

  it('does not fire once she is finished, because the prohibition catches her', () => {
    expect(
      decideInitiation({ ...bruised, estrangement: 1 }, () => 0),
    ).toBeNull();
  });

  it('is likelier for somebody who wants a fight over than somebody who enjoys one', () => {
    const wantsPeace = repairUrge({
      ...bruised,
      temperament: TEMPERAMENTS.Ember,
    });
    const enjoysIt = repairUrge({ ...bruised, temperament: TEMPERAMENTS.Maze });

    expect(wantsPeace).toBeGreaterThan(enjoysIt);
  });

  it('outranks her own news', () => {
    const alsoHasNews = { ...bruised, untold: base.untold };
    expect(decideInitiation(alsoHasNews, () => 0)?.reason).toBe('repair');
  });

  it('is keyed on the day, so she raises it once', () => {
    const decision = decideInitiation(bruised, () => 0);
    expect(decision?.reason).toBe('repair');
    expect(decision?.dedupeKey).toBe('repair:2026-09-20');
    expect(decision?.eventId).toBeNull();
  });

  it('still obeys being asked for space', () => {
    expect(
      decideInitiation({ ...bruised, askedForSpaceMs: 60_000 }, () => 0),
    ).toBeNull();
  });
});

describe('whether her news arrives with a picture of it', () => {
  it('never sends one with a check-in', () => {
    const decision = decideInitiation(
      {
        ...base,
        untold: [],
        sinceLastMessageMs: 40 * 60 * 60 * 1000,

        temperament: TEMPERAMENTS.Andrea,
      },
      alwaysWilling,
    );

    expect(decision?.reason).toBe('check_in');
    expect(decision?.photo).toBeNull();
  });

  it('never sends one while mending something', () => {
    const decision = decideInitiation(
      { ...base, theyApologised: true, estrangement: 0.4 },
      alwaysWilling,
    );

    expect(decision?.reason).toBe('repair');
    expect(decision?.photo).toBeNull();
  });

  it('photographs the thing the news is about, not something else', () => {
    const decision = decideInitiation(base, alwaysWilling);

    expect(decision?.reason).toBe('daily_event');
    expect(decision?.photo).toBe(bigNews.activity);
  });

  it('sends words alone when she is not close enough to them', () => {
    const decision = decideInitiation(
      { ...base, state: { ...base.state, warmth: 20 } },
      alwaysWilling,
    );

    expect(decision?.reason).toBe('daily_event');
    expect(decision?.photo).toBeNull();
  });

  it('still tells them when she decides against a picture', () => {
    const decision = decideInitiation(base, () => 0.99);

    expect(decision).toBeNull();

    let call = 0;
    const onlyPhotoFails = () => (call++ === 2 ? 0.99 : 0);
    const told = decideInitiation(base, onlyPhotoFails);

    expect(told?.reason).toBe('daily_event');
    expect(told?.photo).toBeNull();
  });

  it('is rare even when everything else is in its favour', () => {
    let withPhoto = 0;
    const runs = 400;

    for (let i = 0; i < runs; i++) {
      const decision = decideInitiation(base, seededRandom(`photo:${i}`));
      if (decision?.photo) withPhoto++;
    }

    expect(withPhoto).toBeGreaterThan(0);
    expect(withPhoto / runs).toBeLessThan(0.2);
  });
});

describe('her life having changed', () => {
  const fired: UntoldLifeChange = {
    id: 'change-1',
    what: 'You handed your notice in at the gym.',

    agoMs: 2 * 60 * 60 * 1000,
  };

  const withNews = (over: Partial<InitiationInput> = {}) =>
    input({ untold: [], untoldLife: [fired], ...over });

  it('is a reason to reach out', () => {
    const decision = decideInitiation(withNews(), alwaysWilling);

    expect(decision?.reason).toBe('life_news');
    expect(decision?.because).toBe(fired.what);
  });

  it('keys the dedupe on the change', () => {
    expect(decideInitiation(withNews(), alwaysWilling)?.dedupeKey).toBe(
      'life:change-1',
    );
  });

  it('outranks her day', () => {
    const decision = decideInitiation(
      input({ untold: [bigNews], untoldLife: [fired] }),
      alwaysWilling,
    );

    expect(decision?.reason).toBe('life_news');
  });

  it('does not outrank mending something', () => {
    const decision = decideInitiation(
      withNews({ estrangement: 0.4, theyApologised: true }),
      alwaysWilling,
    );

    expect(decision?.reason).toBe('repair');
  });

  it('says nothing about a change from last week', () => {
    const decision = decideInitiation(
      withNews({ untoldLife: [{ ...fired, agoMs: 8 * 24 * 60 * 60 * 1000 }] }),
      alwaysWilling,
    );

    expect(decision).toBeNull();
  });

  it('still says it when they spoke a minute ago about something else', () => {
    const decision = decideInitiation(
      withNews({
        sinceLastMessageMs: 4 * 60 * 60 * 1000,
        untoldLife: [{ ...fired, agoMs: 20 * 60 * 60 * 1000 }],
      }),
      alwaysWilling,
    );

    expect(decision?.reason).toBe('life_news');
  });

  it('offers a second unheard change after telling them the first', () => {
    const other: UntoldLifeChange = {
      id: 'change-2',
      what: 'The course you were doing finished.',
      agoMs: 30 * 60 * 60 * 1000,
    };

    const decision = decideInitiation(
      withNews({
        sinceLastMessageMs: 60 * 60 * 1000 * 4,
        untoldLife: [other],
      }),
      alwaysWilling,
    );

    expect(decision?.dedupeKey).toBe('life:change-2');
  });

  it('takes the newest change that is still unheard', () => {
    const older: UntoldLifeChange = {
      id: 'change-0',
      what: 'The course you were doing finished.',
      agoMs: 20 * 60 * 60 * 1000,
    };

    const decision = decideInitiation(
      withNews({ untoldLife: [fired, older] }),
      alwaysWilling,
    );

    expect(decision?.dedupeKey).toBe('life:change-1');
  });

  it('falls through to her day when the news is stale', () => {
    const decision = decideInitiation(
      input({
        untold: [bigNews],
        untoldLife: [{ ...fired, agoMs: 8 * 24 * 60 * 60 * 1000 }],
      }),
      alwaysWilling,
    );

    expect(decision?.reason).toBe('daily_event');
  });

  it.each([
    ['an hour', 60 * 60 * 1000, 'life_news'],
    ['two days', 2 * 24 * 60 * 60 * 1000, 'life_news'],
    ['four days', 4 * 24 * 60 * 60 * 1000, undefined],
  ])('treats a change from %s correctly', (_why, agoMs, expected) => {
    const decision = decideInitiation(
      withNews({ untoldLife: [{ ...fired, agoMs }] }),
      alwaysWilling,
    );

    expect(decision?.reason).toBe(expected);
  });

  it('never sends a picture of it', () => {
    expect(decideInitiation(withNews(), alwaysWilling)?.photo).toBeNull();
  });

  it('is still stopped by every absolute gate', () => {
    for (const over of [
      { companionIsResting: true },
      { companionHour: 3 },
      { hourForThem: 4 },
      { muted: true },
      { askedForSpaceMs: 60 * 60 * 1000 },
      { theirMessageUnanswered: true },
      { estrangement: 0.8 },
    ] as Partial<InitiationInput>[]) {
      expect(decideInitiation(withNews(over), alwaysWilling)).toBeNull();
    }
  });

  it('says nothing when there is no news', () => {
    expect(
      decideInitiation(input({ untold: [], untoldLife: [] }), alwaysWilling)
        ?.reason,
    ).not.toBe('life_news');
  });

  it('treats a missing field as no news', () => {
    const without: Record<string, unknown> = { ...withNews() };
    delete without.untoldLife;

    expect(
      decideInitiation(without as unknown as InitiationInput, alwaysWilling)
        ?.reason,
    ).not.toBe('life_news');
  });
});

describe('how soon she gets round to telling them', () => {
  it('is higher for somebody with reach than somebody holding back', () => {
    const open = lifeNewsUrge(
      input({ state: { energy: 80, warmth: 80, guard: 20, inhibition: 20 } }),
    );
    const closed = lifeNewsUrge(
      input({ state: { energy: 20, warmth: 20, guard: 80, inhibition: 80 } }),
    );

    expect(open).toBeGreaterThan(closed);
  });

  it('scales with initiative', () => {
    const keen = Object.values(TEMPERAMENTS).reduce((a, b) =>
      a.initiative >= b.initiative ? a : b,
    );
    const quiet = Object.values(TEMPERAMENTS).reduce((a, b) =>
      a.initiative <= b.initiative ? a : b,
    );

    if (keen.initiative !== quiet.initiative) {
      expect(lifeNewsUrge(input({ temperament: keen }))).toBeGreaterThan(
        lifeNewsUrge(input({ temperament: quiet })),
      );
    }
  });

  it('matches the urge of her biggest possible day', () => {
    const atBest = input({});
    expect(lifeNewsUrge(atBest)).toBeCloseTo(
      urge({ ...bigNews, emotionalWeight: 10 }, atBest),
      5,
    );
  });

  it('is a rate, not a certainty', () => {
    expect(lifeNewsUrge(input({}))).toBeLessThan(1);
    expect(lifeNewsUrge(input({}))).toBeGreaterThan(0);
  });
});

describe('asking about something they agreed', () => {
  const OVERDUE: RaisableEpisode = {
    expectationId: 'e1',
    conditionId: 'dinner',
    episode: 'dinner@2026-06-16T18:30:00.000Z',
    action: 'cook dinner and send a picture',
    what: 'dinner is cooked',
    mine: false,
    because: 'window_elapsed',
    said: 'tonight at 7:30',
    agoMs: 6 * 60 * 60 * 1000,
  };

  const asking = (over: Partial<RaisableEpisode> = {}) =>
    input({ raisable: { ...OVERDUE, ...over } });

  it('asks about it', () => {
    const decision = decideInitiation(asking(), alwaysWilling);

    expect(decision?.reason).toBe('follow_up');
    expect(decision?.because).toBe('dinner is cooked');

    expect(decision?.photo).toBeNull();
  });

  it('keys the message to the episode', () => {
    const decision = decideInitiation(asking(), alwaysWilling);
    expect(decision?.dedupeKey).toBe(
      `expect:${OVERDUE.expectationId}:${OVERDUE.episode}`,
    );
  });

  it('does not collide when two expectations use the same local condition and deadline', () => {
    const first = decideInitiation(asking(), alwaysWilling);
    const second = decideInitiation(
      { ...asking(), raisable: { ...OVERDUE, expectationId: 'e2' } },
      alwaysWilling,
    );
    expect(second?.dedupeKey).not.toBe(first?.dedupeKey);
  });

  it('carries the episode for the sender to record', () => {
    const decision = decideInitiation(asking(), alwaysWilling);
    expect(decision?.raising).toEqual(OVERDUE);
  });

  it('lets a deadline settle first', () => {
    const decision = decideInitiation(
      asking({ agoMs: 20 * 60 * 1000 }),
      alwaysWilling,
    );

    expect(decision?.reason).not.toBe('follow_up');
  });

  it('asks straight away when the time itself was unreadable', () => {
    const decision = decideInitiation(
      asking({ because: 'needs_clarification', agoMs: null }),
      alwaysWilling,
    );

    expect(decision?.reason).toBe('follow_up');
  });

  it('says nothing when there is nothing outstanding', () => {
    const decision = decideInitiation(
      input({ raisable: undefined }),
      alwaysWilling,
    );
    expect(decision?.reason).not.toBe('follow_up');
  });

  describe('where it ranks', () => {
    it('comes second to her life changing', () => {
      const decision = decideInitiation(
        input({
          raisable: OVERDUE,
          untoldLife: [
            { id: 'change-1', what: 'You were let go.', agoMs: 60 * 60 * 1000 },
          ],
        }),
        alwaysWilling,
      );

      expect(decision?.reason).toBe('life_news');
    });

    it('comes before her own day', () => {
      const decision = decideInitiation(
        input({
          raisable: OVERDUE,
          untold: [
            {
              id: 'event-1',
              activity: 'the gallery said yes',
              emotionalWeight: 7,
            },
          ],
        }),
        alwaysWilling,
      );

      expect(decision?.reason).toBe('follow_up');
    });

    it('comes after mending something', () => {
      const decision = decideInitiation(
        input({
          raisable: OVERDUE,
          theyApologised: true,
          estrangement: 0.4,
          temperament: TEMPERAMENTS.Ember,
        }),
        alwaysWilling,
      );

      expect(decision?.reason).toBe('repair');
    });
  });

  it.each([
    ['she has them muted', { muted: true }],
    ['they asked for space', { askedForSpaceMs: 60 * 60 * 1000 }],
    ['their message is unanswered', { theirMessageUnanswered: true }],
    ['it is their night', { hourForThem: 3 }],
  ])('does not ask when %s', (_why, over) => {
    const decision = decideInitiation(
      input({ raisable: OVERDUE, ...over }),
      alwaysWilling,
    );

    expect(decision).toBeNull();
  });
});

describe('making amends', () => {
  const HOUR = 60 * 60 * 1000;

  const hurt = input({
    hurtMs: 5 * HOUR,
    sinceTheySpokeMs: 5 * HOUR,
    sinceLastMessageMs: 5 * HOUR - 60 * 1000,
    amendsSent: false,
    theySaidSinceHurt: 0,
  });

  it('reaches out to make it right', () => {
    const sent = decideInitiation(hurt, alwaysWilling);
    expect(sent?.reason).toBe('amends');
    expect(sent?.photo).toBeNull();
    expect(sent?.dedupeKey).toBe('amends:2026-09-20');
  });

  it('comes ahead of her news, and holds her news when she does not go yet', () => {
    expect(hurt.untold.length).toBeGreaterThan(0);
    expect(decideInitiation(hurt, () => 0.99)).toBeNull();
  });

  it('only once, and still holds everything else after', () => {
    expect(
      decideInitiation({ ...hurt, amendsSent: true }, alwaysWilling),
    ).toBeNull();
  });

  it('not when they carried on talking after it', () => {
    const movedOn = { ...hurt, sinceTheySpokeMs: 3.5 * HOUR };
    expect(decideInitiation(movedOn, alwaysWilling)?.reason).toBe(
      'daily_event',
    );
  });

  it('still counts "ok" after her apology as going quiet', () => {
    const okThenNothing = {
      ...hurt,
      theySaidSinceHurt: 1,
      sinceTheySpokeMs: 4.9 * HOUR,
    };
    expect(decideInitiation(okThenNothing, alwaysWilling)?.reason).toBe(
      'amends',
    );
  });

  it('not when the conversation carried on, however soon it ended', () => {
    const carriedOn = {
      ...hurt,
      theySaidSinceHurt: 3,
      sinceTheySpokeMs: 4.7 * HOUR,
    };
    expect(decideInitiation(carriedOn, alwaysWilling)?.reason).toBe(
      'daily_event',
    );
  });

  it('lets repair through once she is done with them', () => {
    const mutual = { ...hurt, estrangement: 0.4, theyApologised: true };
    expect(decideInitiation(mutual, alwaysWilling)?.reason).toBe('repair');
  });

  it('lifts after two days if she never made amends', () => {
    const letItGo = {
      ...hurt,
      hurtMs: 3 * 24 * HOUR,
      sinceTheySpokeMs: 3 * 24 * HOUR,
    };
    expect(decideInitiation(letItGo, alwaysWilling)?.reason).toBe(
      'daily_event',
    );
  });

  it('keeps holding after she made amends, while they stay quiet', () => {
    const waiting = {
      ...hurt,
      hurtMs: 3 * 24 * HOUR,
      sinceTheySpokeMs: 3 * 24 * HOUR,
      amendsSent: true,
    };
    expect(decideInitiation(waiting, alwaysWilling)).toBeNull();
  });

  it('not past two days, though the hold stays while it is open', () => {
    const old = {
      ...hurt,
      hurtMs: 3 * 24 * HOUR,
      sinceTheySpokeMs: 3 * 24 * HOUR,
      amendsSent: true,
    };
    expect(amendsUrge(old)).toBe(0);
    expect(decideInitiation(old, alwaysWilling)).toBeNull();
  });

  it('not once she is done with them', () => {
    const done = { ...hurt, estrangement: 0.4 };
    expect(amendsUrge(done)).toBe(0);
  });

  it('lifts entirely once the hurt is closed', () => {
    expect(
      decideInitiation({ ...hurt, hurtMs: null }, alwaysWilling)?.reason,
    ).toBe('daily_event');
  });

  it('never past the absolute gates', () => {
    for (const over of [
      { askedForSpaceMs: HOUR },
      { hourForThem: 3 },
      { muted: true },

      { sinceLastMessageMs: 60 * 1000 },
    ])
      expect(decideInitiation({ ...hurt, ...over }, alwaysWilling)).toBeNull();
  });

  it('comes sooner from somebody who cares and is not too proud', () => {
    const ember = amendsUrge({ ...hurt, temperament: TEMPERAMENTS.Ember });
    const andrea = amendsUrge({ ...hurt, temperament: TEMPERAMENTS.Andrea });
    expect(ember).toBeGreaterThan(andrea);
    expect(andrea).toBeGreaterThan(0);
  });
});

describe('asking for the thing she wants', () => {
  const wanted: Wanted = {
    id: 'want-1',
    shape: 'favour',
    what: 'send you a picture of the shelf once it is up',
    because: 'I talked them through it for an hour.',
    romantic: false,
    deadlineHint: 'by the weekend',
  };
  const wanting = input({ wanted, closeness: 20, untold: [bigNews] });

  it('texts first to ask, and carries the want', () => {
    const sent = decideInitiation(wanting, alwaysWilling);
    expect(sent?.reason).toBe('asking');
    expect(sent?.dedupeKey).toBe('want:want-1');
    expect(sent?.wanting).toEqual(wanted);
    expect(sent?.photo).toBeNull();
  });

  it('comes before her day and holds it when she does not go yet', () => {
    expect(decideInitiation(wanting, () => 0.99)).toBeNull();
  });

  it('comes after a question already on the table', () => {
    const raisable: RaisableEpisode = {
      expectationId: 'e1',
      conditionId: 'dinner',
      episode: 'dinner@x',
      action: 'cook dinner',
      what: 'dinner is cooked',
      mine: false,
      because: 'window_elapsed',
      said: 'tonight',
      agoMs: 6 * 60 * 60 * 1000,
    };
    expect(
      decideInitiation({ ...wanting, raisable }, alwaysWilling)?.reason,
    ).toBe('follow_up');
  });

  it('does not ask for something romantic once the gate has closed, nor hold her day for it', () => {
    const closed = { ...wanting, wanted: { ...wanted, romantic: true } };
    expect(askingUrge(closed)).toBe(0);

    expect(decideInitiation(closed, alwaysWilling)?.reason).toBe('daily_event');
    expect(askingUrge({ ...closed, closeness: 45 })).toBeGreaterThan(0);
  });

  it('sets a task sooner from somebody who tells than from somebody who asks', () => {
    const task = { ...wanted, shape: 'task' };
    const andrea = askingUrge({
      ...wanting,
      wanted: task,
      temperament: TEMPERAMENTS.Andrea,
    });
    const ember = askingUrge({
      ...wanting,
      wanted: task,
      temperament: { ...TEMPERAMENTS.Andrea, dominance: 0.2 },
    });
    expect(andrea).toBeGreaterThan(ember);
  });

  it('never past the absolute gates', () => {
    for (const over of [
      { askedForSpaceMs: 60 * 60 * 1000 },
      { hourForThem: 3 },
      { muted: true },
      { theirMessageUnanswered: true },
    ])
      expect(
        decideInitiation({ ...wanting, ...over }, alwaysWilling),
      ).toBeNull();
  });
});

describe('sending the thing she found', () => {
  const found: Found = {
    id: 'found-1',
    url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    title: 'Lighthouse (Live)',
    host: 'youtube.com',
    provider: 'youtube',
    why: 'It sounds like the week they described.',
  };
  const finding = input({ found, untold: [] });

  it('texts first to send it, and carries it', () => {
    const sent = decideInitiation(finding, alwaysWilling);
    expect(sent?.reason).toBe('sharing');
    expect(sent?.dedupeKey).toBe('found:found-1');
    expect(sent?.sharing).toEqual(found);
    expect(sent?.because).toBe('Lighthouse (Live) (youtube.com)');
    expect(sent?.photo).toBeNull();
  });

  it('comes after her day and before a check-in', () => {
    expect(
      decideInitiation({ ...finding, untold: [bigNews] }, alwaysWilling)
        ?.reason,
    ).toBe('daily_event');
    expect(
      decideInitiation(
        { ...finding, temperament: TEMPERAMENTS.Ember },
        alwaysWilling,
      )?.reason,
    ).toBe('sharing');
  });

  it('holds the check-in when she does not send it yet', () => {
    expect(decideInitiation(finding, () => 0.99)).toBeNull();
  });

  it('wants to send it more the warmer she is', () => {
    const warm = sharingUrge({
      ...finding,
      state: { ...finding.state, warmth: 90 },
    });
    const cool = sharingUrge({
      ...finding,
      state: { ...finding.state, warmth: 20 },
    });
    expect(warm).toBeGreaterThan(cool);
    expect(sharingUrge(input({}))).toBe(0);
  });

  it('never past the absolute gates', () => {
    for (const over of [
      { askedForSpaceMs: 60 * 60 * 1000 },
      { hourForThem: 3 },
      { muted: true },
      { theirMessageUnanswered: true },
    ])
      expect(
        decideInitiation({ ...finding, ...over }, alwaysWilling),
      ).toBeNull();
  });
});

describe('naming what it is about', () => {
  const HOUR = 60 * 60 * 1000;
  it('carries the hurt it is about, to name it and check it', () => {
    const sent = decideInitiation(
      input({
        hurtMs: 5 * HOUR,
        sinceTheySpokeMs: 5 * HOUR,
        sinceLastMessageMs: 5 * HOUR - 60 * 1000,
        amendsSent: false,
        theySaidSinceHurt: 0,
        openHurt: { id: 'h1', cause: 'that hurt' },
      }),
      alwaysWilling,
    );
    expect(sent?.reason).toBe('amends');
    expect(sent?.naming).toEqual({ hurtId: 'h1', cause: 'that hurt' });
  });

  it('carries the fight they apologised in, and nothing without one', () => {
    const fight = { id: 'f1', summary: 'they said "shut up" to you' };
    const named = decideInitiation(
      input({
        theyApologised: true,
        estrangement: 0.4,
        temperament: TEMPERAMENTS.Ember,
        repairFight: fight,
      }),
      alwaysWilling,
    );
    expect(named?.reason).toBe('repair');
    expect(named?.naming).toEqual({
      fightId: 'f1',
      summary: fight.summary,
      grudgeDays: TEMPERAMENTS.Ember.grudgeDays,
    });
    const plain = decideInitiation(
      input({
        theyApologised: true,
        estrangement: 0.4,
        temperament: TEMPERAMENTS.Ember,
      }),
      alwaysWilling,
    );
    expect(plain?.naming).toBeUndefined();
  });
});
