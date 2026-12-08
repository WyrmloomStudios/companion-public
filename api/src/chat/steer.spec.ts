import {
  alreadyRaised,
  buildSteerBlock,
  Candidate,
  fellFlat,
  pickSteer,
  steerFor,
  stillOpen,
} from './steer';

const concern = (over: Partial<Candidate> = {}): Candidate => ({
  description: 'the shift lead thing at work',
  disclosure: 'volunteer',
  unmentioned: true,
  ...over,
});

describe('when there is no room', () => {
  it('picks nothing while the conversation is going', () => {
    expect(
      pickSteer({ stale: false, wondering: true, concerns: [concern()] }),
    ).toBeNull();
  });
});

describe('what it picks', () => {
  it('prefers the thing she has been meaning to look into', () => {
    const steer = pickSteer({
      stale: true,
      wondering: true,
      concerns: [concern()],
    });

    expect(steer).toEqual({ toward: 'wondering' });
  });

  it('falls back to a concern when there is no question pending', () => {
    const steer = pickSteer({
      stale: true,
      wondering: false,
      concerns: [concern()],
    });

    expect(steer).toEqual({
      toward: 'concern',
      what: 'the shift lead thing at work',
    });
  });

  it('picks nothing when there is nothing worth moving toward', () => {
    expect(
      pickSteer({ stale: true, wondering: false, concerns: [] }),
    ).toBeNull();
  });
});

describe('what a concern says about itself is not advice', () => {
  it.each(['when_relevant', 'only_if_asked'])(
    'will not volunteer a %s concern',
    (disclosure) => {
      expect(
        pickSteer({
          stale: true,
          wondering: false,
          concerns: [concern({ disclosure })],
        }),
      ).toBeNull();
    },
  );

  it('will not move toward something she has already told them', () => {
    expect(
      pickSteer({
        stale: true,
        wondering: false,
        concerns: [concern({ unmentioned: false })],
      }),
    ).toBeNull();
  });

  it('takes the first one that qualifies and leaves the rest', () => {
    const steer = pickSteer({
      stale: true,
      wondering: false,
      concerns: [
        concern({ disclosure: 'only_if_asked', description: 'the hospital' }),
        concern({ description: 'the course' }),
        concern({ description: 'the car' }),
      ],
    });

    expect(steer).toEqual({ toward: 'concern', what: 'the course' });
  });
});

describe('the block', () => {
  it('is absent when there is nothing to say', () => {
    expect(buildSteerBlock(null)).toBe('');
  });

  it('is absent when the thing to move toward is the wondering', () => {
    expect(buildSteerBlock({ toward: 'wondering' })).toBe('');
  });

  it('names the concern and permits the move', () => {
    const block = buildSteerBlock({ toward: 'concern', what: 'the course' });

    expect(block).toContain('the course');
    expect(block).toContain('if you want to');
    expect(block).toContain('Letting it stay quiet is also fine.');
  });

  it('forbids announcing the lull or asking them to pick a subject', () => {
    const block = buildSteerBlock({ toward: 'concern', what: 'the course' });

    expect(block).toContain('Do not say the conversation has gone quiet');
    expect(block).toContain('do not ask what they want to talk about');
  });
});

describe('a nudge that fell flat', () => {
  const question = 'whether the pier reopened after the storm';

  const said = (...lines: [string, string][]) =>
    lines.map(([role, content]) => ({ role, content }));

  it('is read when she raised it and they said nothing about it', () => {
    expect(
      fellFlat({
        question,
        said: said(
          ['user', 'anyway'],
          ['assistant', 'did the pier ever reopen after that storm'],
          ['user', 'no idea'],
        ),
      }),
    ).toBe(true);
  });

  it('is not read when they answered at length in their own words', () => {
    expect(
      fellFlat({
        question,
        said: said(
          ['user', 'anyway'],
          ['assistant', 'did the pier ever reopen after that storm'],
          [
            'user',
            'they were still rebuilding the far end last time I walked down there, honestly it looked like months of work',
          ],
        ),
      }),
    ).toBe(false);
  });

  it('is not read when they took the subject up', () => {
    expect(
      fellFlat({
        question,
        said: said(
          ['user', 'anyway'],
          ['assistant', 'did the pier ever reopen after that storm'],
          ['user', 'the pier? no'],
        ),
      }),
    ).toBe(false);
  });

  it('is not read when she never raised it', () => {
    expect(
      fellFlat({
        question,
        said: said(
          ['user', 'anyway'],
          ['assistant', 'yeah fair enough'],
          ['user', 'no idea'],
        ),
      }),
    ).toBe(false);
  });

  it('is not read when the last word was hers', () => {
    expect(
      fellFlat({
        question,
        said: said(
          ['user', 'anyway'],
          ['assistant', 'did the pier ever reopen after that storm'],
        ),
      }),
    ).toBe(false);
  });

  it('is not read on a question with nothing in it to match', () => {
    expect(
      fellFlat({
        question: 'is it so',
        said: said(
          ['user', 'anyway'],
          ['assistant', 'is it so'],
          ['user', 'dunno'],
        ),
      }),
    ).toBe(false);
  });

  it('is not read when the short reply was also hers', () => {
    expect(
      fellFlat({
        question,
        said: said(
          ['assistant', 'did the pier ever reopen after that storm'],
          ['assistant', 'anyway how was work'],
        ),
      }),
    ).toBe(false);
  });

  it('is not read from two of her messages with their reply pending', () => {
    expect(
      fellFlat({
        question,
        said: said(
          ['user', 'mm'],
          ['assistant', 'did the pier ever reopen after that storm'],
          ['assistant', 'sorry random'],
        ),
      }),
    ).toBe(false);
  });

  it('needs more than two messages to say anything', () => {
    expect(fellFlat({ question, said: said(['user', 'no idea']) })).toBe(false);
  });

  it('is not read when they answered it outright', () => {
    expect(
      fellFlat({
        question,
        said: said(
          ['user', 'anyway'],
          ['assistant', 'did the pier ever reopen after that storm?'],
          ['user', 'yes'],
        ),
      }),
    ).toBe(false);
  });

  it('is not read when they asked for more', () => {
    expect(
      fellFlat({
        question,
        said: said(
          ['user', 'anyway'],
          ['assistant', 'did the pier ever reopen after that storm?'],
          ['user', 'when?'],
        ),
      }),
    ).toBe(false);
  });

  it('is still read when they said nothing of substance', () => {
    expect(
      fellFlat({
        question,
        said: said(
          ['user', 'anyway'],
          ['assistant', 'did the pier ever reopen after that storm?'],
          ['user', 'no idea'],
        ),
      }),
    ).toBe(true);
  });

  it('is read when she raised it in the first of two bubbles', () => {
    expect(
      fellFlat({
        question,
        said: said(
          ['user', 'anyway'],
          ['assistant', 'did the pier ever reopen after that storm'],
          ['assistant', 'i keep meaning to ask'],
          ['user', 'no idea'],
        ),
      }),
    ).toBe(true);
  });

  it('is not read when their reply came in two bubbles', () => {
    expect(
      fellFlat({
        question,
        said: said(
          ['assistant', 'did the pier ever reopen after that storm'],
          ['user', 'oh the pier'],
          ['user', 'they rebuilt the far end over the summer'],
        ),
      }),
    ).toBe(false);
  });
});

describe('whether her question is still worth offering', () => {
  const wondering = { question: 'whether the pier reopened after the storm' };

  it('is offered when nothing says it was declined', () => {
    expect(stillOpen(wondering, () => false)).toBe(true);
  });

  it('is not offered when she has already asked it', () => {
    expect(stillOpen(wondering, () => true)).toBe(false);
  });

  it('is asked about the question she actually has', () => {
    const asked: string[] = [];
    stillOpen(wondering, (question) => {
      asked.push(question);
      return false;
    });

    expect(asked).toEqual(['whether the pier reopened after the storm']);
  });

  it.each([null, undefined])(
    'is not offered when there is none (%p)',
    (none) => {
      const reads: string[] = [];
      expect(
        stillOpen(none, (question) => {
          reads.push(question);
          return false;
        }),
      ).toBe(false);
      expect(reads).toEqual([]);
    },
  );

  it('is offered when no reading is available at all', () => {
    expect(stillOpen(wondering)).toBe(true);
  });
});

describe('a question she has already asked', () => {
  const question = 'when is the college gymnastics season';

  const said = (...lines: [string, string][]) =>
    lines.map(([role, content]) => ({ role, content }));

  it('is read when she asked it', () => {
    expect(
      alreadyRaised(
        question,
        said(
          ['user', 'lol ok'],
          [
            'assistant',
            'random question, when does college gymnastics season start',
          ],
          ['user', 'right yeah'],
        ),
      ),
    ).toBe(true);
  });

  it('is still read once her reply in between said nothing about it', () => {
    expect(
      alreadyRaised(
        question,
        said(
          [
            'assistant',
            'random question, when does college gymnastics season start',
          ],
          ['user', 'right yeah'],
          ['assistant', 'nvm, you are clearly in a one-word mood today'],
          ['user', 'yeah ok'],
        ),
      ),
    ).toBe(true);
  });

  it('is read when she asked it in the first of two bubbles', () => {
    expect(
      alreadyRaised(
        question,
        said(
          ['assistant', 'when does the college gymnastics season start'],
          ['assistant', 'i keep meaning to look it up'],
          ['user', 'no idea'],
        ),
      ),
    ).toBe(true);
  });

  it('is not read when nobody has mentioned it', () => {
    expect(
      alreadyRaised(
        question,
        said(
          ['user', 'yeah'],
          ['assistant', 'the shop was insane today'],
          ['user', 'ok'],
        ),
      ),
    ).toBe(false);
  });

  it('is not read when they were the one who mentioned it', () => {
    expect(
      alreadyRaised(
        question,
        said(
          ['user', 'my sister does college gymnastics actually'],
          ['assistant', 'oh really'],
        ),
      ),
    ).toBe(false);
  });

  it('says nothing about a question with nothing in it to match', () => {
    expect(
      alreadyRaised(
        'is it so',
        said(['assistant', 'is it so'], ['user', 'mm']),
      ),
    ).toBe(false);
  });

  it('is not read on an empty conversation', () => {
    expect(alreadyRaised(question, [])).toBe(false);
  });
});

describe('the whole steering situation for a turn', () => {
  const wondering = { question: 'whether the pier reopened after the storm' };
  const concerns: Candidate[] = [
    { description: 'the course', disclosure: 'volunteer', unmentioned: true },
  ];

  it('offers the wondering and keeps it in front of her', () => {
    const got = steerFor({ stale: true, wondering, concerns });

    expect(got.steer).toEqual({ toward: 'wondering' });
    expect(got.wondering).toBe(wondering);
    expect(got.stance).toBe('raise');
  });

  it('keeps the question with the refusal once she has asked it', () => {
    const got = steerFor({
      stale: true,
      wondering,
      concerns,
      raisedAlready: () => true,
    });

    expect(got.stance).toBe('asked');
    expect(got.wondering).toBe(wondering);
  });

  it('falls through to a concern once the question is spent', () => {
    const got = steerFor({
      stale: true,
      wondering,
      concerns,
      raisedAlready: () => true,
    });

    expect(got.steer).toEqual({ toward: 'concern', what: 'the course' });
  });

  it('keeps the question while the conversation is going', () => {
    const got = steerFor({ stale: false, wondering, concerns });

    expect(got.steer).toBeNull();
    expect(got.wondering).toBe(wondering);
    expect(got.stance).toBe('wait');
  });

  it('has nothing to show when there is no question', () => {
    const got = steerFor({ stale: true, wondering: null, concerns: [] });

    expect(got.steer).toBeNull();
    expect(got.wondering).toBeNull();
    expect(got.stance).toBe('wait');
  });

  it('keeps the question when nothing can say whether she asked it', () => {
    const got = steerFor({ stale: true, wondering, concerns });

    expect(got.wondering).toBe(wondering);
  });
});

describe('a want she has not asked for', () => {
  it('is picked after an open question and before a concern', () => {
    expect(
      pickSteer({ stale: true, wondering: true, want: true, concerns: [] }),
    ).toEqual({ toward: 'wondering' });
    expect(
      pickSteer({
        stale: true,
        wondering: false,
        want: true,
        concerns: [concern()],
      }),
    ).toEqual({ toward: 'want' });
    expect(
      pickSteer({ stale: true, wondering: false, want: false, concerns: [] }),
    ).toBeNull();
  });

  it('is nothing while the conversation is going', () => {
    expect(
      pickSteer({ stale: false, wondering: false, want: true, concerns: [] }),
    ).toBeNull();
  });

  it('flows through the composed reading', () => {
    expect(
      steerFor({ stale: true, wondering: null, want: true, concerns: [] })
        .steer,
    ).toEqual({ toward: 'want' });
  });
});
