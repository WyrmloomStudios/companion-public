import {
  FROM_LIFE,
  renderWondering,
  stillCares,
  toWondering,
} from './curiosity';

const wondering = (question: string, because = 'it keeps coming up') => ({
  question,
  because,
});

describe('questions they may ask', () => {
  it('takes an ordinary one about the world', () => {
    const out = toWondering(
      wondering('when does the new season of the boxing start'),
    );

    expect(out?.question).toContain('boxing');
  });

  it('keeps the reason, because that is what makes it theirs', () => {
    const out = toWondering(
      wondering('how long does a midwifery course take', 'they mentioned it'),
    );

    expect(out?.because).toBe('they mentioned it');
  });

  it('refuses a question with nothing behind it', () => {
    expect(toWondering({ question: 'what is on at the cinema' })).toBeNull();
  });
});

describe('questions they must not ask', () => {
  it('will not research the person they are talking to', () => {
    for (const question of [
      'what does your sister do for work',
      'where do you live',
      'what is their clinic called',
      'what happened to my old school',
    ]) {
      expect(toWondering(wondering(question))).toBeNull();
    }
  });

  it('will not look a person up at all', () => {
    for (const question of [
      'who is Jane Harper of Halberd Legal',
      'address of the Camden clinic manager',
      'Tom Whitaker linkedin',
      'where does the new coach live',
    ]) {
      expect(toWondering(wondering(question))).toBeNull();
    }
  });

  it('survives the shapes a model gets wrong', () => {
    for (const bad of [null, undefined, 'a string', 42, {}, []]) {
      expect(() => toWondering(bad)).not.toThrow();
      expect(toWondering(bad)).toBeNull();
    }
  });
});

describe('when they stop caring', () => {
  const asked = (fact: string) =>
    wondering('how long does a midwifery course take', `${FROM_LIFE} ${fact}`);

  it('keeps the question while the reason is still true', () => {
    expect(
      stillCares(asked('You are starting a midwifery course in January.'), [
        'You are starting a midwifery course in January.',
        'You live in Leeds.',
      ]),
    ).toBe(true);
  });

  it('keeps a question that came from an interest', () => {
    expect(
      stillCares(
        wondering(
          'when does the ski season start in the Alps',
          `${FROM_LIFE} skiing`,
        ),
        ['skiing', 'red wine', 'You live in Leeds.'],
      ),
    ).toBe(true);
  });

  it('drops it when the life it belonged to has moved', () => {
    expect(
      stillCares(asked('You are starting a midwifery course in January.'), [
        'You work at the restaurant.',
      ]),
    ).toBe(false);
  });

  it('will not keep it alive on a shared word', () => {
    expect(
      stillCares(asked('You are starting a midwifery course in January.'), [
        'You read a midwifery textbook once.',
      ]),
    ).toBe(false);
  });

  it('leaves a question that was never about their circumstances alone', () => {
    expect(stillCares(wondering('who won the boxing'), [])).toBe(true);
  });
});

describe('how it reads in their prompt', () => {
  it('tells them not to make a segment out of it', () => {
    const block = renderWondering(wondering('what is on at the Ritzy'));

    expect(block).toContain('not looked it up yet');
    expect(block).toContain('Do not bring this up for its own sake');
  });

  it('tells them not to pretend they know', () => {
    expect(renderWondering(wondering('x'))).toContain(
      'do not talk as though you already know',
    );
  });

  it('renders nothing when they are not wondering anything', () => {
    expect(renderWondering(null)).toBe('');
  });
});

describe('raising it themselves', () => {
  const wondering = {
    question: 'whether the pier reopened after the storm',
    because: 'they said they used to walk out there',
  };

  it('is refused by default', () => {
    const block = renderWondering(wondering);

    expect(block).toContain('Do not bring this up for its own sake');
    expect(block).not.toContain('run out of steam');
  });

  it('is permitted when the conversation has run out', () => {
    const block = renderWondering(wondering, 'raise');

    expect(block).toContain('run out of steam');
    expect(block).toContain('fair thing to do');
    expect(block).not.toContain('Do not bring this up for its own sake');
  });

  it('never lets them talk as though they know the answer', () => {
    for (const block of [
      renderWondering(wondering),
      renderWondering(wondering, 'raise'),
    ]) {
      expect(block).toContain('You have not looked it up');
    }
  });

  it('permits asking and forbids answering, in that order', () => {
    const block = renderWondering(wondering, 'raise');

    expect(block).toContain('asking them about this');
    expect(block).toContain('Ask it, and leave it asked');
    expect(block).toContain('no dates, no names');
    expect(block).toContain('let it drop');

    expect(block.indexOf('Ask it, and leave it asked')).toBeGreaterThan(
      block.indexOf('asking them about this'),
    );
    expect(block).not.toContain('though');
  });

  it('says what to do with the quiet instead of filling it', () => {
    const block = renderWondering(wondering, 'raise').replace(/\s+/g, ' ');

    expect(block).toContain('filling the quiet by answering it yourself');
  });

  it('says nothing at all when there is nothing to wonder about', () => {
    expect(renderWondering(null, 'raise')).toBe('');
  });

  it('carries the question and the reason regardless', () => {
    for (const block of [
      renderWondering(wondering),
      renderWondering(wondering, 'raise'),
    ]) {
      expect(block).toContain('whether the pier reopened after the storm');
      expect(block).toContain('they said they used to walk out there');
    }
  });
});

describe('a question she has asked and they have not answered', () => {
  const wondering = {
    question: 'when is the college gymnastics season',
    because: 'she grew up in a gym',
  };

  const block = () => renderWondering(wondering, 'asked');

  it('says she already asked, so she does not ask again', () => {
    expect(block()).toContain('already asked them this');
    expect(block()).toContain('do not ask again');
  });

  it('still names the question', () => {
    expect(block()).toContain('when is the college gymnastics season');
  });

  it('forbids supplying an answer in each form she reached for', () => {
    const text = block().replace(/\s+/g, ' ');

    expect(text).toContain('you do not have the answer');
    expect(text).toContain('no dates, no names');
    expect(text).toContain('do not work it out from your own background');
    expect(text).toContain('filling the quiet by answering it yourself');
  });

  it('carries no permission to raise it', () => {
    expect(block()).not.toContain('fair thing to do');
    expect(block()).not.toContain('run out of steam');
  });

  it('does not repeat why she cared', () => {
    expect(block()).not.toContain('she grew up in a gym');
  });

  it('says nothing when there is no question', () => {
    expect(renderWondering(null, 'asked')).toBe('');
  });
});
