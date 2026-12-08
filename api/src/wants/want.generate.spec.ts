import { buildWantPrompt, toWantSeed, WantPromptInput } from './want.generate';

const good = {
  shape: 'favour',
  what: 'send me a picture of the shelf once it is up',
  because: 'I talked them through it for an hour and I want to see it.',
  strength: 6,
  romantic: false,
  deadline: 'by the weekend',
};

const GENDERED = /\b(she|her|hers|herself|he|him|his|himself)\b/i;

describe('reading a want', () => {
  it('accepts a well-formed one', () => {
    expect(toWantSeed(good, 'Ember', false)).toEqual({
      seed: {
        shape: 'favour',
        what: 'send me a picture of the shelf once it is up',
        because: 'I talked them through it for an hour and I want to see it.',
        strength: 6,
        romantic: false,
        deadlineHint: 'by the weekend',
      },
    });
  });

  it('reads nothing as nothing, not as a failure', () => {
    expect(toWantSeed({}, 'Ember', false)).toEqual({
      seed: null,
      why: 'nothing',
    });
  });

  it('refuses what is not an object', () => {
    for (const value of [null, 'yes', 3, []])
      expect(toWantSeed(value, 'Ember', false).seed).toBeNull();
  });

  it('refuses a shape it does not know', () => {
    expect(toWantSeed({ ...good, shape: 'demand' }, 'Ember', false)).toEqual({
      seed: null,
      why: 'shape',
    });
  });

  it.each([
    'send her a picture of the shelf',
    'you should send me a picture',
    'I want a picture',
    'to send me a picture',
    'send Ember a picture',
    '',
  ])('refuses "what" in the wrong voice: %p', (what) => {
    expect(toWantSeed({ ...good, what }, 'Ember', false)).toEqual({
      seed: null,
      why: 'what',
    });
  });

  it.each([
    'She wants to see it finished.',
    'Ember wants to see it finished.',
    '',
  ])('refuses "because" that is not in the first person: %p', (because) => {
    expect(toWantSeed({ ...good, because }, 'Ember', false)).toEqual({
      seed: null,
      why: 'because',
    });
  });

  it('requires the romantic flag to be said, and honours the gate', () => {
    expect(toWantSeed({ ...good, romantic: undefined }, 'Ember', true)).toEqual(
      { seed: null, why: 'romantic' },
    );
    expect(toWantSeed({ ...good, romantic: true }, 'Ember', false)).toEqual({
      seed: null,
      why: 'romantic_not_allowed',
    });
    expect(
      toWantSeed({ ...good, romantic: true }, 'Ember', true).seed,
    ).toMatchObject({
      romantic: true,
    });
  });

  it('defaults an unreadable strength rather than clamping it', () => {
    for (const strength of [0, 11, 40, 'high', 6.5, undefined])
      expect(
        toWantSeed({ ...good, strength }, 'Ember', false).seed,
      ).toMatchObject({ strength: 5 });
  });

  it('drops a deadline that is not one, and a trailing full stop on what', () => {
    expect(
      toWantSeed({ ...good, deadline: null }, 'Ember', false).seed,
    ).toMatchObject({ deadlineHint: null });
    expect(
      toWantSeed({ ...good, what: 'call me tonight.' }, 'Ember', false).seed,
    ).toMatchObject({ what: 'call me tonight' });
  });
});

describe('asking for a want', () => {
  const input: WantPromptInput = {
    companionName: 'Ember',
    persona: 'a 44-year-old from Queens who runs a household',
    temperament: {
      dominance: 0.55,
      assertiveness: 0.25,
      initiative: 0.5,
      affectionSensitivity: 0.85,
    },
    state: { warmth: 62, frustration: 10, closeness: 12, trustScore: 0.6 },
    recentTurns: ['Them: finally put the shelf up', 'Ember: send me a pic?'],
    openAsks: ['send a picture of the shelf'],
    recentWants: [{ what: 'call me tonight', outcome: 'they said no' }],
    romanticAllowed: false,
  };

  it('tells the companion what has already been asked and refused', () => {
    const prompt = buildWantPrompt(input);
    expect(prompt).toContain('send a picture of the shelf');
    expect(prompt).toContain('call me tonight: they said no');
    expect(prompt).toContain('Never want again something they said no to');
  });

  it('says most of the time there is nothing', () => {
    expect(buildWantPrompt(input)).toContain('Answer {} unless');
  });

  it('closes or opens the romantic door plainly', () => {
    expect(buildWantPrompt(input)).toContain('Nothing of that kind');
    expect(buildWantPrompt({ ...input, romanticAllowed: true })).toContain(
      '"romantic": true',
    );
  });

  it('reads the traits that shape how they want', () => {
    expect(buildWantPrompt(input)).toContain('hard to ask for things');
    expect(
      buildWantPrompt({
        ...input,
        temperament: { ...input.temperament, dominance: 0.85 },
      }),
    ).toContain('setting them a task');
  });

  it('never writes a gendered pronoun into what a model reads', () => {
    expect(GENDERED.test(buildWantPrompt(input))).toBe(false);
  });
});
