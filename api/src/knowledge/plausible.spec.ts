import { didNotSeeIt, howSheWouldKnow } from './plausible';

const ANDREA = {
  interests: ['boxing', 'muay thai', 'weight training', 'red wine'],
  life: [
    'You coach clients at a private studio in Santa Monica.',
    'Born and raised in LA. The city still fuels your fire.',
  ],
  lately: [
    'Spent Thursday evening reworking a client programme.',
    'Drove out to Malibu on Sunday and swam.',
  ],
};

describe('whether they could plausibly know', () => {
  it('says no to the football they never watched', () => {
    expect(howSheWouldKnow('did you see the football last night', ANDREA)).toBe(
      null,
    );
  });

  it('says no to a stranger topic entirely', () => {
    for (const asked of [
      'what did you think of the election result',
      'have you seen the new Dune',
      'did the Dodgers win',
    ]) {
      expect(howSheWouldKnow(asked, ANDREA)).toBeNull();
    }
  });

  it('says yes when they follow it', () => {
    const route = howSheWouldKnow(
      'did you watch the boxing on saturday',
      ANDREA,
    );

    expect(route?.kind).toBe('interest');
    expect(route?.because).toBe('boxing');
  });

  it('says yes when it is their city or their work', () => {
    const route = howSheWouldKnow('how are things in santa monica', ANDREA);

    expect(route?.kind).toBe('life');
    expect(route?.because).toContain('Santa Monica');
  });

  it('says yes when they were actually there', () => {
    const route = howSheWouldKnow('was malibu busy', ANDREA);

    expect(route?.kind).toBe('lately');
    expect(route?.because).toContain('Malibu');
  });

  it('prefers having been there to having read about it', () => {
    const route = howSheWouldKnow('how was malibu', {
      interests: ['malibu'],
      lately: ['Drove out to Malibu on Sunday and swam.'],
    });

    expect(route?.kind).toBe('lately');
  });

  it('does not match an irregular verb to its own past tense', () => {
    expect(
      howSheWouldKnow('how was the swim', {
        lately: ['Drove out to Malibu on Sunday and swam.'],
      }),
    ).toBeNull();
  });

  it('is not fooled by the small words a question is made of', () => {
    expect(
      howSheWouldKnow('did you see the thing that was on the other day', {
        interests: ['boxing'],
        life: ['You coach clients at a private studio in Santa Monica.'],
      }),
    ).toBeNull();
  });

  it('matches across inflections, because people do not quote', () => {
    const route = howSheWouldKnow('how is the training going', {
      interests: ['weight training'],
    });

    expect(route?.kind).toBe('interest');
  });

  it('knows nothing when they have nothing around their', () => {
    expect(howSheWouldKnow('did you see the boxing', {})).toBeNull();
    expect(
      howSheWouldKnow('did you see the boxing', {
        interests: [],
        life: [],
        lately: [],
      }),
    ).toBeNull();
  });

  it('refuses a question with no subject in it at all', () => {
    for (const empty of ['', '   ', 'did you?', 'so?']) {
      expect(howSheWouldKnow(empty, ANDREA)).toBeNull();
    }
  });
});

describe('when somebody already told them', () => {
  const AND_WAS_TOLD = { ...ANDREA, known: ['football'] };

  it('lets them engage with a subject they were told about', () => {
    const route = howSheWouldKnow(
      'did you see the football last night',
      AND_WAS_TOLD,
    );

    expect(route?.kind).toBe('known');
  });

  it('outranks the routes that were already there', () => {
    expect(
      howSheWouldKnow('who won the boxing', { ...ANDREA, known: ['boxing'] })
        ?.kind,
    ).toBe('known');
  });

  it('still says no to what nobody mentioned', () => {
    expect(howSheWouldKnow('did the Dodgers win', AND_WAS_TOLD)).toBeNull();
  });

  it('lets them engage with what was said in the room', () => {
    const route = howSheWouldKnow('did the Dodgers win', {
      ...ANDREA,
      heard: ['ugh the Dodgers got smoked last night'],
    });

    expect(route?.kind).toBe('heard');
    expect(route?.because).toBe('ugh the Dodgers got smoked last night');
  });

  it('ranks what they were told above what they overheard, and both above what they follow', () => {
    expect(
      howSheWouldKnow('who won the boxing', {
        ...ANDREA,
        known: ['boxing'],
        heard: ['the boxing was wild'],
      })?.kind,
    ).toBe('known');
    expect(
      howSheWouldKnow('who won the boxing', {
        ...ANDREA,
        heard: ['the boxing was wild'],
      })?.kind,
    ).toBe('heard');
  });

  it('still says no to what the room never mentioned', () => {
    expect(
      howSheWouldKnow('did the Dodgers win', {
        ...ANDREA,
        heard: ['anyone up for pho tonight'],
      }),
    ).toBeNull();
  });

  it('does not pair up two questions that merely rhyme', () => {
    expect(
      howSheWouldKnow('did chelsea beat liverpool last night', {
        known: ['football'],
      }),
    ).toBeNull();
  });

  it('does not answer the question it was asked', () => {
    const route = howSheWouldKnow('is the elm street bridge open today', {
      known: ['the Elm Street bridge'],
    });

    expect(route?.kind).toBe('known');

    expect(route?.because).toBe('the Elm Street bridge');
  });

  it('does not let them deny being told', () => {
    expect(didNotSeeIt('x')).toContain('nobody has told you');
    expect(howSheWouldKnow('the football', AND_WAS_TOLD)?.kind).toBe('known');
  });
});

describe('what they say when they could not have known', () => {
  it('gives them the line, not an apology', () => {
    const told = didNotSeeIt('did you see the football last night');

    expect(told).toContain('did not see it');
    expect(told).toContain('ask them');

    expect(told).toContain('do not apologise');
  });

  it('carries the question, so they answer the right one', () => {
    expect(didNotSeeIt('did the Dodgers win')).toContain('did the Dodgers win');
  });
});
