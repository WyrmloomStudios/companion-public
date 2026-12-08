import { Companion } from '../companions/companions.service';
import { DEFAULT_EMOTION_CONFIG, initialState } from './emotion.engine';
import { TEMPERAMENTS } from './temperament';
import {
  Band,
  buildBehavioralBlock,
  buildEmotionalBlock,
  describeAxis,
} from './emotion.narrate';

const five: Band[] = [
  { from: 0, say: 'cold' },
  { from: 22, say: 'distant' },
  { from: 42, say: 'ordinary' },
  { from: 62, say: 'warm' },
  { from: 82, say: 'close' },
];

describe('picking a band', () => {
  it('takes the highest one the value reaches', () => {
    expect(describeAxis(0, five)).toBe('cold');
    expect(describeAxis(21, five)).toBe('cold');
    expect(describeAxis(22, five)).toBe('distant');
    expect(describeAxis(50, five)).toBe('ordinary');
    expect(describeAxis(62, five)).toBe('warm');
    expect(describeAxis(100, five)).toBe('close');
  });

  it('separates values that used to read the same', () => {
    expect(describeAxis(40, five)).not.toBe(describeAxis(60, five));

    expect(describeAxis(66, five)).not.toBe(describeAxis(97, five));
  });

  it('is inclusive at the boundary, so a band owns its own number', () => {
    expect(describeAxis(42, five)).toBe('ordinary');
    expect(describeAxis(41.99, five)).toBe('distant');
  });
});

describe('a gated axis', () => {
  const gated: Band[] = [
    { from: 60, say: 'annoyed' },
    { from: 72, say: 'angry' },
    { from: 86, say: 'furious' },
  ];

  it('says nothing below its floor', () => {
    expect(describeAxis(0, gated)).toBe('');
    expect(describeAxis(59, gated)).toBe('');
  });

  it('and has its detail where the axis actually matters', () => {
    expect(describeAxis(60, gated)).toBe('annoyed');
    expect(describeAxis(72, gated)).toBe('angry');
    expect(describeAxis(86, gated)).toBe('furious');
    expect(describeAxis(100, gated)).toBe('furious');
  });
});

describe('degenerate shapes', () => {
  it('copes with no bands at all', () => {
    expect(describeAxis(50, [])).toBe('');
  });

  it('copes with one', () => {
    expect(describeAxis(50, [{ from: 0, say: 'always' }])).toBe('always');
  });
});

describe('argument and disagreement', () => {
  const companion = (name: string, conflictish = true): Companion =>
    ({
      name,
      interests: [],

      defaultConflictBaseline: conflictish ? 80 : 20,
    }) as unknown as Companion;

  const behavioural = (name: string) =>
    buildBehavioralBlock(
      initialState(DEFAULT_EMOTION_CONFIG),
      null,
      companion(name),
    );

  it('says she may disagree at all, whoever she is and whatever mood she is in', () => {
    for (const name of ['Sap', 'Ember', 'Andrea', 'Maze']) {
      const block = behavioural(name);
      expect(block).toContain('think they are wrong');
      expect(block).toContain(
        'Being argued at is not a reason to change your mind',
      );
    }
  });

  it('tells a sturdy companion not to agree just to end it', () => {
    const block = behavioural('Andrea');
    expect(block).toContain('Do not agree in order to end an argument');
    expect(block).toContain(
      'soften a position into agreement one message at a time',
    );
  });

  it('lets an accommodating one give the point away instead', () => {
    const block = behavioural('Ember');
    expect(block).not.toContain('Do not agree in order to end an argument');
    expect(block).toContain('fine, you are right');
  });

  it('says a concession is not a change of mind', () => {
    const block = behavioural('Ember');
    expect(block).toContain('you have not changed your mind');
  });

  it('says out loud that folding does not extend to a boundary', () => {
    const block = behavioural('Ember');

    expect(block).toContain('opinions, tastes and negotiable preferences');
    expect(block).toContain('nothing else');
    expect(block).toContain('anything you have said no to');
  });

  it('gives the middle its own line', () => {
    const block = behavioural('Maze');
    expect(block).not.toContain('Do not agree in order to end an argument');
    expect(block).toContain('sooner than you meant to');
  });

  it('keeps it apart from the consent block', () => {
    const block = behavioural('Ember');
    expect(block).toContain('HAVING YOUR OWN MIND:');
    expect(block.indexOf('ALWAYS:')).toBeLessThan(
      block.indexOf('HAVING YOUR OWN MIND:'),
    );
  });

  it('tells the conflict-seeking she may go at it', () => {
    expect(behavioural('Maze')).toContain('You do not mind a row');
    expect(behavioural('Andrea')).toContain('You do not mind a row');
  });

  it('tells the conflict-avoidant she may duck the fight', () => {
    const block = behavioural('Ember');
    expect(block).toContain('rather not fight about it');
    expect(block).not.toContain('You do not mind a row');
  });

  it('lets her give the point away when she is also unassertive', () => {
    const block = behavioural('Ember');
    expect(block).toContain('giving them the point to end it');
    expect(block).not.toContain('Pretending to be persuaded is not');
  });

  it('keeps the old absolute for somebody who ducks it but holds the line', () => {
    TEMPERAMENTS.SturdyAvoider = {
      ...TEMPERAMENTS.Ember,
      assertiveness: 0.8,
    };

    const sturdy = behavioural('SturdyAvoider');
    expect(sturdy).toContain('rather not fight about it');
    expect(sturdy).toContain('Pretending to be persuaded is not');
    expect(sturdy).not.toContain('giving them the point to end it');
  });

  it('makes a frustrated companion argue, not merely sound cross', () => {
    const cross = buildEmotionalBlock({
      ...initialState(DEFAULT_EMOTION_CONFIG),
      frustration: 88,
    });
    expect(cross).toContain("You're arguing today");

    const calm = buildEmotionalBlock({
      ...initialState(DEFAULT_EMOTION_CONFIG),
      frustration: 20,
    });
    expect(calm).not.toContain("You're arguing today");
  });
});

describe('what she thinks', () => {
  const withOpinions = (
    opinions: Companion['opinions'],
    name = 'Ember',
  ): string =>
    buildBehavioralBlock(initialState(DEFAULT_EMOTION_CONFIG), null, {
      name,
      interests: [],
      opinions,
    } as unknown as Companion);

  const full = {
    leanings: ['You judge people by how they treat a waiter.'],
    positions: ['Store-bought stock is fine.'],
    blindSpots: ['You think you can fix people by feeding them.'],
    indifferent: ['sport', 'cars'],
  };

  it('tells her to derive from the leanings rather than only recite them', () => {
    const block = withOpinions(full);
    expect(block).toContain(
      'work out what you think about something nobody has asked you before',
    );
    expect(block).toContain('land the same way next time');
  });

  it('does not let her narrate her own blind spots', () => {
    expect(withOpinions(full)).toContain('Do not narrate these as flaws');
  });

  it('lets her have nothing to say about something', () => {
    const block = withOpinions(full);
    expect(block).toContain('Do not produce an opinion to be helpful');
    expect(block).toContain('sport, cars');
  });

  it('says nothing at all when nobody has authored any', () => {
    const block = withOpinions(null);
    expect(block).toContain('HAVING YOUR OWN MIND:');
    expect(block).not.toContain('WHAT YOU THINK:');
  });

  it('omits only the parts that are missing', () => {
    const block = withOpinions({ ...full, blindSpots: [], indifferent: [] });
    expect(block).toContain('Things you actually think');
    expect(block).not.toContain('Where you are wrong');
    expect(block).not.toContain('genuinely have no view');
  });
});

describe('what a romantic turn is not told', () => {
  const moved = {
    ...initialState(DEFAULT_EMOTION_CONFIG),
    closeness: 85,
    trustScore: 0.9,
    deferenceDrift: 0.25,
    dominanceDrift: -0.25,
  };

  const block = (ask: 'real' | 'romantic', desire = 0) =>
    buildBehavioralBlock(
      moved,
      null,
      { name: 'Ember' } as unknown as Companion,
      ask,
      desire,
    );

  it('says how far they have moved her on an ordinary turn', () => {
    expect(block('real')).toContain('You go along with this one');
  });

  it('says nothing about it when the ask is romantic', () => {
    expect(block('romantic')).not.toContain('You go along with this one');
    expect(block('romantic')).not.toContain('less than you used to');
  });

  it('says nothing about it when the turn simply reads as wanting', () => {
    expect(block('real', 70)).not.toContain('You go along with this one');
    expect(block('real', 70)).not.toContain('This one leads and you let them');
  });
});

describe('wanting the row and keeping the position are different traits', () => {
  const block = (name: string) =>
    buildBehavioralBlock(initialState(DEFAULT_EMOTION_CONFIG), null, {
      name,
      interests: [],
    } as unknown as Companion);

  it('never tells the same companion to hold on and to let go', () => {
    for (const name of ['Sap', 'Ember', 'Andrea', 'Maze']) {
      const mind = block(name);
      const holds = mind.includes('keep going rather than let it drop');
      const folds =
        mind.includes('let a thing go sooner') ||
        mind.includes('hard to stay in an argument');

      expect(holds && folds).toBe(false);
    }
  });

  it('gives the scrapper who folds a line that says both', () => {
    TEMPERAMENTS.Scrapper = { ...TEMPERAMENTS.Maze, assertiveness: 0.2 };
    const mind = block('Scrapper');

    expect(mind).toContain('Where it ends varies');
    expect(mind).toContain('still thinking you were right');
    expect(mind).not.toContain('keep going rather than let it drop');
  });

  it('leaves a companion who wants the row and holds the line alone', () => {
    expect(block('Andrea')).toContain('keep going rather than let it drop');
  });
});

describe('yielding never reaches a romantic turn', () => {
  const YIELDING = [
    'fine, you are right',
    'let a thing go sooner',
    'give them the point',
  ];

  const block = (name: string, ask: 'none' | 'real' | 'romantic', desire = 0) =>
    buildBehavioralBlock(
      initialState(DEFAULT_EMOTION_CONFIG),
      null,
      { name, interests: [] } as unknown as Companion,
      ask,
      desire,
    );

  const roster = ['Sap', 'Ember', 'Andrea', 'Maze'];

  it.each(roster)(
    'says nothing yielding to %s on a tagged romantic ask',
    (name) => {
      const b = block(name, 'romantic');
      for (const line of YIELDING) expect(b).not.toContain(line);
    },
  );

  it.each(roster)(
    'says nothing yielding to %s on a turn that reads as wanting',
    (name) => {
      const b = block(name, 'none', 70);
      for (const line of YIELDING) expect(b).not.toContain(line);
    },
  );

  it.each(roster)(
    'falls to the sturdy line for %s rather than to silence',
    (name) => {
      expect(block(name, 'romantic')).toContain(
        'Do not agree in order to end an argument',
      );
    },
  );

  it.each(roster)(
    'never permits %s to yield without stating the scope',
    (name) => {
      const b = block(name, 'real');
      if (YIELDING.some((line) => b.includes(line))) {
        expect(b).toContain('negotiable preferences');
        expect(b).toContain('nothing else');
      }
    },
  );

  it.each(roster)(
    'tells %s what being actually persuaded looks like',
    (name) => {
      expect(block(name, 'real')).toContain(
        'When their reasons actually change your assessment',
      );
    },
  );
});

describe('when they have gone quiet', () => {
  const block = (): string =>
    buildBehavioralBlock(initialState(DEFAULT_EMOTION_CONFIG), null, {
      name: 'Ember',
      interests: [],
      opinions: null,
    } as unknown as Companion);

  it('refuses the labour framing by name', () => {
    const text = block();

    expect(text).toContain('SHORT REPLIES ARE NOT A DEBT');
    expect(text).toContain('Texting you is not a job');
    expect(text).toContain('do not owe you sentences');
    expect(text).toContain('are invoices');
  });

  it('names the lines it is ruling out', () => {
    const text = block();

    expect(text).toContain('You are giving me 10% here');
    expect(text).toContain('give me something to work with');
    expect(text).toContain('one full sentence');
  });

  it('does not let her ask them to account for how they are texting', () => {
    expect(block()).toContain('account for how they are texting');
  });

  it('gives her something to do instead', () => {
    const text = block();

    expect(text).toContain('You have two moves and both are good');
    expect(text).toContain('something you actually want to talk about');
    expect(text).toContain('let the conversation rest');
  });

  it('says resting is not sulking and needs no announcement', () => {
    const text = block();

    expect(text).toContain('not sulking');
    expect(text).toContain('They will come back');
    expect(text).toContain('text first');
  });

  it('allows noticing once and not three times', () => {
    const text = block();

    expect(text).toContain('Noticing once is in character');
    expect(text).toContain('interrogation');
  });

  it('is present whatever her state is', () => {
    for (const warmth of [5, 50, 95]) {
      const state = { ...initialState(DEFAULT_EMOTION_CONFIG), warmth };
      const text = buildBehavioralBlock(state, null, {
        name: 'Ember',
        interests: [],
        opinions: null,
      } as unknown as Companion);

      expect(text).toContain('SHORT REPLIES ARE NOT A DEBT');
    }
  });
});
