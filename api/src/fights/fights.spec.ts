import { HURT_RETENTION_MS } from '../emotion/remorse';
import {
  ARGUMENT_JOINS_MS,
  ARGUMENT_OPEN_MS,
  argumentChangeFrom,
  buildFightBlock,
  Fight,
  fromArgument,
  isExchange,
  joinableFor,
  repairable,
  soundsLikeContest,
  FIGHT_JOINS_MS,
  FIGHT_QUIET_MS,
  FIGHT_REMEMBERED_MS,
  FightMember,
  FightView,
  fromGrudge,
  fromHurt,
  hurtChangeFrom,
  joinableOf,
  joins,
  madeUpBy,
  relevantOf,
  stageOf,
  withTurn,
} from './fights';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = new Date('2026-10-17T12:00:00Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const GENDERED = /\b(she|her|hers|herself|he|him|his|himself)\b/i;

const insult = (over: Partial<FightMember> = {}): FightMember => ({
  id: 'g1',
  side: 'user',
  kind: 'grudge',
  cause: "you're pathetic",
  openedAt: ago(DAY + HOUR),
  lastAt: ago(DAY + HOUR),
  open: true,
  repaired: false,
  ...over,
});
const hurt = (over: Partial<FightMember> = {}): FightMember => ({
  id: 'h1',
  side: 'companion',
  kind: 'hurt',
  cause: 'what you said about my job really hurt',
  openedAt: ago(DAY),
  lastAt: ago(DAY),
  open: true,
  repaired: false,
  ...over,
});
const fight = (over: Partial<Fight> = {}): Fight => ({
  id: 'f1',
  openedAt: ago(DAY + HOUR),
  madeUpAt: null,
  shownAt: null,
  parts: 2,
  ...over,
});
const view = (
  members: FightMember[],
  over: Partial<Fight> = {},
): FightView => ({ fight: fight({ parts: members.length, ...over }), members });

describe('what a turn does to the record of a hurt', () => {
  const said = [{ seq: 7, content: 'what you said about my job really hurt' }];
  const read = {
    repair: 'hurt',
    repairEvidence: 'what you said about my job really hurt',
  };

  it('opens one with their words when the engine opens one', () => {
    expect(
      hurtChangeFrom(null, 0, read, said, { room: false, now: NOW }),
    ).toEqual({
      open: {
        cause: 'what you said about my job really hurt',
        sourceKey: 'message:7',
      },
    });
  });

  it('keeps no words that are not in what they sent, and none in a room', () => {
    expect(
      hurtChangeFrom(
        null,
        0,
        { repair: 'hurt', repairEvidence: 'something else entirely' },
        said,
        { room: false, now: NOW },
      )?.open?.cause,
    ).toBeNull();
    expect(
      hurtChangeFrom(null, 0, read, said, { room: true, now: NOW })?.open
        ?.cause,
    ).toBeNull();
  });

  it('is raised again when the engine restarts an open one', () => {
    expect(
      hurtChangeFrom(3 * HOUR, 0, read, said, { room: false, now: NOW }),
    ).toMatchObject({ refresh: { sourceKey: 'message:7' } });
  });

  it('closes when they accept her making it right, and only then', () => {
    expect(
      hurtChangeFrom(HOUR, null, { repair: 'accepted' }, said, {
        room: false,
        now: NOW,
      }),
    ).toEqual({ close: true });
    expect(
      hurtChangeFrom(HOUR, HOUR, { repair: 'none' }, said, {
        room: false,
        now: NOW,
      }),
    ).toBeNull();
  });

  it('is keyed on the turn when there is no message', () => {
    expect(
      hurtChangeFrom(null, 0, read, [], { room: true, now: NOW })?.open
        ?.sourceKey,
    ).toBe(`turn:${NOW.toISOString()}`);
  });
});

describe('where a fight stands', () => {
  it('is open, repairing, made up or faded', () => {
    expect(stageOf(fight(), [insult()], NOW)).toBe('open');
    expect(
      stageOf(fight(), [insult({ open: false, repaired: true }), hurt()], NOW),
    ).toBe('repairing');
    expect(stageOf(fight({ madeUpAt: ago(HOUR) }), [insult()], NOW)).toBe(
      'made_up',
    );
    expect(stageOf(fight(), [insult({ open: false })], NOW)).toBe('faded');
  });

  it('stays being repaired, not faded, when it is put right while she is still sore', () => {
    const putRight = [
      insult({ open: false, repaired: true }),
      hurt({ open: false, repaired: true }),
    ];
    expect(stageOf(fight(), putRight, NOW)).toBe('repairing');

    expect(
      stageOf(
        fight(),
        putRight.map((m) => ({
          ...m,
          lastAt: ago(FIGHT_REMEMBERED_MS + HOUR),
        })),
        NOW,
      ),
    ).toBe('faded');
  });

  it('takes a new incident only while open, recent, and not made up', () => {
    expect(joins(fight(), [insult()], NOW)).toBe(true);
    expect(joins(fight({ madeUpAt: ago(HOUR) }), [insult()], NOW)).toBe(false);
    expect(joins(fight(), [insult({ open: false })], NOW)).toBe(false);

    expect(
      joins(fight(), [insult({ lastAt: ago(FIGHT_JOINS_MS + HOUR) })], NOW),
    ).toBe(false);
  });

  it('is made up only when every part placed ended by repair and nothing is sore', () => {
    const settled = [
      insult({ open: false, repaired: true }),
      hurt({ open: false, repaired: true }),
    ];
    expect(madeUpBy(view(settled), 0)).toBe(true);

    expect(
      madeUpBy(view([settled[0], hurt({ open: false, repaired: false })]), 0),
    ).toBe(false);

    expect(madeUpBy(view(settled), 0.4)).toBe(false);

    expect(madeUpBy(view([settled[0]], { parts: 2 }), 0)).toBe(false);
    expect(madeUpBy(view([]), 0)).toBe(false);
    expect(madeUpBy(view(settled, { madeUpAt: ago(HOUR) }), 0)).toBe(false);
  });
});

describe('which fight', () => {
  it('tells a live fight before a newer one made up', () => {
    const older = view([hurt({ lastAt: ago(3 * DAY) })], {
      id: 'old',
      openedAt: ago(4 * DAY),
    });
    const newer = view(
      [
        insult({ open: false, repaired: true }),
        hurt({ open: false, repaired: true }),
      ],
      { id: 'new', madeUpAt: ago(HOUR) },
    );
    expect(relevantOf([newer, older], NOW)?.fight.id).toBe('old');
    expect(relevantOf([newer], NOW)?.fight.id).toBe('new');
    expect(
      relevantOf(
        [
          view([insult({ open: false }), hurt({ open: false })], {
            madeUpAt: ago(11 * DAY),
          }),
        ],
        NOW,
      ),
    ).toBeNull();
  });

  it('places a new incident in the most recently active open fight', () => {
    const a = view([insult({ lastAt: ago(30 * HOUR) })], { id: 'a' });
    const b = view([hurt({ lastAt: ago(2 * HOUR) })], { id: 'b' });
    expect(joinableOf([a, b], NOW)?.fight.id).toBe('b');
  });
});

describe('the turn, before it lands', () => {
  it('repairs what this turn settled', () => {
    const [v] = withTurn(
      [view([insult(), hurt()])],
      { grudgeSettle: 'g1', hurt: { close: true } },
      NOW,
    );
    expect(v.members.every((m) => !m.open && m.repaired)).toBe(true);
  });

  it('puts an insult or a hurt just opened in the fight it joins', () => {
    const [v] = withTurn(
      [view([insult({ lastAt: ago(HOUR) })])],
      {
        hurt: { open: { cause: 'that hurt', sourceKey: 'message:9' } },
      },
      NOW,
    );
    expect(v.members.map((m) => m.cause)).toEqual([
      "you're pathetic",
      'that hurt',
    ]);
  });

  it('begins a draft fight when there is nothing to join, before a made-up one', () => {
    const made = view([insult({ open: false, repaired: true })], {
      madeUpAt: ago(HOUR),
    });
    const views = withTurn(
      [made],
      {
        grudgeOpen: { sourceKey: 'message:9', cause: 'shut up' },
        hurt: { open: { cause: 'that hurt', sourceKey: 'message:9' } },
      },
      NOW,
    );
    const shown = relevantOf(views, NOW);
    expect(shown?.fight.id).toBe('draft:message:9');

    expect(
      buildFightBlock(shown, { now: NOW, distressed: false }).covers,
    ).toEqual(['draft:message:9']);
  });

  it('moves an open hurt on when it is raised again, keeping its first words', () => {
    const [v] = withTurn(
      [view([hurt({ cause: null })])],
      { hurt: { refresh: { cause: 'still hurts', sourceKey: 'message:9' } } },
      NOW,
    );
    expect(v.members[0]).toMatchObject({ cause: 'still hurts', lastAt: NOW });
  });
});

describe('incidents as members', () => {
  it('reads a grudge as still held for her grudge days, and an apology as repair', () => {
    const g = {
      id: 'g',
      cause: 'shut up',
      openedAt: ago(2 * DAY),
      settledAt: null,
      settledBy: null,
    };
    expect(fromGrudge(g, NOW, 3).open).toBe(true);
    expect(fromGrudge(g, NOW, 1).open).toBe(false);
    expect(
      fromGrudge({ ...g, settledAt: ago(HOUR), settledBy: 'apology' }, NOW, 3),
    ).toMatchObject({ open: false, repaired: true });
  });

  it('reads a hurt as open until accepted or aged out since last raised', () => {
    const h = {
      id: 'h',
      cause: null,
      sourceKey: 'message:1',
      openedAt: ago(10 * DAY),
      lastReproachedAt: ago(DAY),
      closedAt: null,
      closedBy: null,
      fightId: 'f1',
    };
    expect(fromHurt(h, NOW).open).toBe(true);
    expect(
      fromHurt({ ...h, lastReproachedAt: ago(HURT_RETENTION_MS + HOUR) }, NOW)
        .open,
    ).toBe(false);
    expect(
      fromHurt({ ...h, closedAt: ago(HOUR), closedBy: 'accepted' }, NOW),
    ).toMatchObject({ open: false, repaired: true });
  });
});

describe('the fight, as she is told it', () => {
  const opts = { now: NOW, distressed: false };

  it('says when it began and what happened, in their words, in order', () => {
    const { text, shown, covers } = buildFightBlock(
      view([hurt(), insult()]),
      opts,
    );
    expect(text).toContain('Things went wrong between you two yesterday');
    expect(text.indexOf('pathetic')).toBeLessThan(text.indexOf('my job'));
    expect(text).toContain(
      'They told you "what you said about my job really hurt": something you did hurt them. They have not said it is settled.',
    );
    expect(text).not.toMatch(GENDERED);
    expect(text).not.toContain('—');
    expect(shown).toBe(true);
    expect(covers).toEqual(['g1']);
  });

  it('says what has been repaired, and never that she has not apologised', () => {
    const { text } = buildFightBlock(
      view([insult({ open: false, repaired: true }), hurt()]),
      opts,
    );
    expect(text).toContain('They have apologised for it.');
    expect(text).not.toMatch(/you have not (?:apologised|said sorry)/i);
  });

  it('says so when it is put right and not yet made up', () => {
    const { text } = buildFightBlock(
      view([
        insult({ open: false, repaired: true }),
        hurt({ open: false, repaired: true }),
      ]),
      opts,
    );
    expect(text).toContain('It has been put right');
    expect(text).not.toContain('it is not settled');
  });

  it('goes quiet for a day once she has had it, and when she reaches out first', () => {
    const quiet = buildFightBlock(
      view([insult(), hurt()], { shownAt: ago(FIGHT_QUIET_MS - HOUR) }),
      opts,
    );
    expect(quiet.text).toContain('it is not settled');
    expect(quiet.text).not.toContain('pathetic');
    expect(quiet.shown).toBe(false);
    expect(
      buildFightBlock(view([insult(), hurt()]), { ...opts, quietOnly: true })
        .text,
    ).not.toContain('pathetic');
  });

  it('is one quiet line once made up, for ten days, then nothing', () => {
    const both = [
      insult({ open: false, repaired: true }),
      hurt({ open: false, repaired: true }),
    ];
    const made = buildFightBlock(view(both, { madeUpAt: ago(HOUR) }), opts);
    expect(made.text).toContain('made up');
    expect(made.text).toContain('only if they bring it up');
    expect(made.shown).toBe(false);
    expect(
      buildFightBlock(
        view(both, { madeUpAt: ago(FIGHT_REMEMBERED_MS + HOUR) }),
        opts,
      ).text,
    ).toBe('');
  });

  it('is nothing once faded, while they struggle, or with no fight', () => {
    expect(buildFightBlock(view([insult({ open: false })]), opts).text).toBe(
      '',
    );
    expect(
      buildFightBlock(view([insult()]), { ...opts, distressed: true }).text,
    ).toBe('');
    expect(buildFightBlock(null, opts).text).toBe('');
  });

  it('says a hurt with no words as one', () => {
    expect(buildFightBlock(view([hurt({ cause: null })]), opts).text).toContain(
      'They told you something you did hurt them.',
    );
  });
});

describe('what counts as a fight to tell', () => {
  it('leaves a lone insult to the grudge block, and tells a lone hurt', () => {
    const opts = { now: NOW, distressed: false };
    const lone = buildFightBlock(view([insult()]), opts);
    expect(lone.text).toBe('');
    expect(lone.covers).toEqual([]);
    expect(buildFightBlock(view([hurt()]), opts).text).toContain('my job');
  });

  it('reads as made up before it lands when nothing is sore', () => {
    const [v] = withTurn(
      [view([insult({ open: false, repaired: true }), hurt()])],
      { hurt: { close: true } },
      NOW,
      0,
    );
    expect(v.fight.madeUpAt).toEqual(NOW);
  });
});

describe("a reviewer's third pass", () => {
  it('tells an older exchange rather than a newer lone insult', () => {
    const older = view([hurt({ lastAt: ago(3 * DAY) })], { id: 'old' });
    const lone = view([insult({ lastAt: ago(HOUR) })], { id: 'lone' });
    expect(relevantOf([lone, older], NOW)?.fight.id).toBe('old');
  });

  it('places a hurt raised again where the record will: its own, unplaced', () => {
    const turn = {
      hurt: { refresh: { cause: 'still hurts', sourceKey: 'message:9' } },
    };

    const [placed] = withTurn(
      [],
      { ...turn, openHurt: { id: 'h9', sourceKey: 'turn:x', fightId: null } },
      NOW,
    );
    expect(placed.fight.id).toBe('draft:turn:x');

    expect(
      withTurn(
        [],
        { ...turn, openHurt: { id: 'h9', sourceKey: 'turn:x', fightId: 'f9' } },
        NOW,
      ),
    ).toEqual([]);

    expect(withTurn([], { ...turn, openHurt: null }, NOW)[0].fight.id).toBe(
      'draft:message:9',
    );
  });
});

describe('how many times, in a fight', () => {
  it('counts an insult in the fight against the month before it', () => {
    const { text } = buildFightBlock(view([insult(), hurt()]), {
      now: NOW,
      distressed: false,
      history: [
        { id: 'g1', kind: 'cruel', openedAt: ago(DAY + HOUR) },
        { id: 'old', kind: 'cruel', openedAt: ago(12 * DAY) },
      ],
    });
    expect(text).toContain(
      `They said "you're pathetic" to you. It is the second time in a month`,
    );
  });
});

describe('an argument between them', () => {
  const argument = (over: Partial<FightMember> = {}): FightMember => ({
    id: 'a1',
    side: null,
    kind: 'argument',
    cause: 'whether to take the Denver job',
    quote: 'you keep acting like you know better',
    openedAt: ago(DAY),
    lastAt: ago(DAY - HOUR),
    open: true,
    repaired: false,
    ...over,
  });
  const row = (over = {}) => ({
    id: 'a1',
    about: 'the job',
    quote: null,
    firstSource: 'message:1',
    lastSource: 'message:3',
    pushes: 2,
    openedAt: ago(2 * HOUR),
    lastAt: ago(HOUR),
    settledBy: null,
    settledAt: null,
    sources: ['message:1', 'message:3'],
    fightId: 'f1',
    ...over,
  });

  it('is read off the appraiser, their words kept only when they sent them', () => {
    const said = [
      { seq: 4, content: "no, you're not listening. it's my career" },
    ];
    expect(
      argumentChangeFrom(
        {
          contest: 'conflict',
          contestAbout: "whether the user should take Imogen's advice",
          contestEvidence: "you're not listening",
        },
        said,
        { room: false, companionName: 'Imogen' },
      ),
    ).toEqual({
      push: {
        sourceKey: 'message:4',
        about: 'whether they should take your advice',
        quote: "you're not listening",
      },
    });
    expect(
      argumentChangeFrom({ contest: 'peace' }, said, {
        room: false,
        companionName: 'Imogen',
      }),
    ).toEqual({ peace: { sourceKey: 'message:4' } });
    expect(
      argumentChangeFrom({ contest: 'conflict' }, said, {
        room: true,
        companionName: 'Imogen',
      }),
    ).toBeNull();
    expect(
      argumentChangeFrom({ contest: 'none' }, said, {
        room: false,
        companionName: 'Imogen',
      }),
    ).toBeNull();
  });

  it('is open once it is an argument, until put down or a day past its last push', () => {
    expect(fromArgument(row(), NOW)).toMatchObject({
      kind: 'argument',
      side: null,
      open: true,
    });

    expect(fromArgument(row({ pushes: 1 }), NOW).open).toBe(false);
    expect(
      fromArgument(row({ lastAt: ago(ARGUMENT_OPEN_MS + HOUR) }), NOW).open,
    ).toBe(false);
    expect(fromArgument(row({ settledBy: 'peace' }), NOW)).toMatchObject({
      open: false,
      repaired: true,
    });
  });

  it('is a fight worth telling on its own, said as a disagreement nobody owes for', () => {
    const v = view([argument()]);
    expect(isExchange(v)).toBe(true);
    const { text, covers } = buildFightBlock(v, {
      now: NOW,
      distressed: false,
    });
    expect(text).toContain(
      'You two disagreed yesterday, and it is not settled.',
    );
    expect(text).toContain(
      'You two argued about whether to take the Denver job; they said "you keep acting like you know better".',
    );
    expect(text).toContain('does not mean either of you owes an apology');
    expect(text).not.toContain('Things went wrong');
    expect(text).not.toMatch(GENDERED);
    expect(covers).toEqual([]);
  });

  it('is put down, then remembered as a disagreement, not a fight', () => {
    const v = view([argument({ open: false, repaired: true })], {
      madeUpAt: ago(HOUR),
    });
    const { text } = buildFightBlock(v, { now: NOW, distressed: false });
    expect(text).toContain('You disagreed yesterday and put it down today');
    expect(text).not.toContain('had a fight');
  });

  it('becomes an argument in the reply that makes it one, and is put down by peace', () => {
    const [made] = withTurn(
      [],
      {
        argument: {
          push: { sourceKey: 'message:5', about: null, quote: null },
          promotes: {
            firstSource: 'message:3',
            openedAt: ago(HOUR),
            about: 'the job',
            quote: null,
          },
        },
      },
      NOW,
    );
    expect(made.fight.id).toBe('draft:message:3');
    expect(made.members[0]).toMatchObject({ kind: 'argument', open: true });
    const [down] = withTurn(
      [view([argument()])],
      { argument: { peace: { sourceKey: 'message:6' } } },
      NOW,
    );
    expect(down.members[0]).toMatchObject({ open: false, repaired: true });
  });

  it('joins only a fight active since it began', () => {
    const quiet = view([hurt({ lastAt: ago(10 * HOUR) })]);
    const lively = view([hurt({ lastAt: ago(HOUR) })]);
    expect(joinableFor([quiet], NOW, ago(2 * HOUR))).toBeNull();
    expect(joinableFor([lively], NOW, ago(2 * HOUR))?.fight.id).toBe('f1');

    expect(joinableFor([quiet], NOW, null)?.fight.id).toBe('f1');
    expect(ARGUMENT_JOINS_MS).toBeLessThan(ARGUMENT_OPEN_MS);
  });

  it('buys the appraiser a look on friction or peace, and not on chat', () => {
    expect(soundsLikeContest("that's not fair, i never said that")).toBe(true);
    expect(soundsLikeContest('okay, truce')).toBe(true);
    expect(soundsLikeContest('fine, agree to disagree')).toBe(true);
    expect(soundsLikeContest('you never listen to me')).toBe(true);
    expect(soundsLikeContest('i had cereal for dinner')).toBe(false);
  });
});

describe('a fight to reach out about after an apology', () => {
  it('is one with an apology recorded in it, never an argument alone', () => {
    const apologised = view([
      insult({ open: false, repaired: true, endedAt: ago(HOUR) }),
      hurt(),
    ]);
    expect(repairable([apologised], NOW)).toEqual({
      id: 'f1',
      summary: `they said "you're pathetic" to you, and apologised for it; they told you "what you said about my job really hurt"`,
    });
    const argued = view([
      {
        id: 'a1',
        side: null,
        kind: 'argument',
        cause: 'the job',
        openedAt: ago(DAY),
        lastAt: ago(DAY),
        open: false,
        repaired: true,
      },
    ]);
    expect(repairable([argued], NOW)).toBeNull();
    expect(repairable([view([insult()])], NOW)).toBeNull();
    expect(
      repairable(
        [
          view([insult({ open: false, repaired: true, endedAt: ago(HOUR) })], {
            madeUpAt: ago(HOUR),
          }),
        ],
        NOW,
      ),
    ).toBeNull();
  });
});

describe('a review of arguments', () => {
  it('names no faded fight, and no fight for an apology made long ago', () => {
    const faded = view([
      insult({ open: false, repaired: true, endedAt: ago(HOUR) }),
      hurt({ open: false, repaired: false, lastAt: ago(20 * DAY) }),
    ]);
    expect(stageOf(faded.fight, faded.members, NOW)).toBe('faded');
    expect(repairable([faded], NOW)).toBeNull();
    const stale = view([
      insult({ open: false, repaired: true, endedAt: ago(5 * DAY) }),
      hurt(),
    ]);
    expect(repairable([stale], NOW)).toBeNull();
  });

  it('says when it was put down, not when they made up', () => {
    const v = view(
      [
        {
          id: 'a1',
          side: null,
          kind: 'argument',
          cause: 'the job',
          openedAt: ago(2 * DAY),
          lastAt: ago(2 * DAY),
          open: false,
          repaired: true,
          endedAt: ago(DAY),
        },
      ],
      { madeUpAt: ago(HOUR), openedAt: ago(2 * DAY) },
    );
    expect(buildFightBlock(v, { now: NOW, distressed: false }).text).toContain(
      'You disagreed 2 days ago and put it down yesterday',
    );
  });

  it('places an argument with an insult the way the record will', () => {
    const old = view([hurt({ lastAt: ago(10 * HOUR) })]);
    const [joined] = withTurn(
      [old],
      {
        grudgeOpen: { sourceKey: 'message:9', cause: 'shut up' },
        argument: {
          push: { sourceKey: 'message:9', about: null, quote: null },
          promotes: {
            firstSource: 'message:8',
            openedAt: ago(HOUR),
            about: null,
            quote: null,
          },
        },
      },
      NOW,
    );
    expect(joined.fight.id).toBe('f1');
    expect(joined.members.map((m) => m.kind).sort()).toEqual([
      'argument',
      'grudge',
      'hurt',
    ]);
  });
});
