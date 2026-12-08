import {
  buildConcernPrompt,
  inOwnVoice,
  toGeneratedConcern,
} from './concern.generate';

const proposal = (over: Record<string, unknown> = {}) => ({
  kind: 'personal',
  description: 'getting my thesis draft finished before the extension runs out',
  weight: 7,
  disclosure: 'when_relevant',
  desiredOutcome: 'a full draft, however rough',
  nextAction: 'block out Sunday for the methods chapter',
  obstacle: 'I keep rewriting the introduction instead of moving on',
  stakes: 'I have already had one extension and I am not getting another',
  ...over,
});

describe('voice, at the boundary', () => {
  it('accepts her writing as herself', () => {
    expect(inOwnVoice('getting my transfer signed off')).toBe(true);
    expect(inOwnVoice('we have not spoken since the funeral')).toBe(true);
    expect(inOwnVoice("I don't know if I still want it")).toBe(true);
  });

  it('accepts a bare phrase with no pronoun at all', () => {
    expect(
      inOwnVoice('getting the bike rebuilt before the weather turns'),
    ).toBe(true);
    expect(
      inOwnVoice('learning to say no to work at weekends without explaining'),
    ).toBe(true);
  });

  it('rejects a dossier about her', () => {
    expect(inOwnVoice('she wants to finish her degree')).toBe(false);
    expect(inOwnVoice('her transfer to the Lisbon office')).toBe(false);
  });

  it('rejects the same dossier about him, or about them', () => {
    expect(inOwnVoice('he wants to finish his degree')).toBe(false);
    expect(inOwnVoice('his transfer to the Lisbon office')).toBe(false);
    expect(inOwnVoice('they want to finish their degree')).toBe(false);
    expect(inOwnVoice('their transfer to the Lisbon office')).toBe(false);
  });

  it('rejects text that narrates him by name', () => {
    expect(
      inOwnVoice('Sap wants to finish his thesis so he can tell me', 'Sap'),
    ).toBe(false);

    expect(inOwnVoice('Sap wants to finish his thesis so he can tell me')).toBe(
      false,
    );
  });

  it('still allows a concern about somebody else, whoever they are', () => {
    expect(inOwnVoice('getting my dad to see a doctor about his knee')).toBe(
      true,
    );
    expect(inOwnVoice('helping my brother finish his degree')).toBe(true);
    expect(
      inOwnVoice('getting my flatmate to take their health seriously'),
    ).toBe(true);
  });

  it('rejects text that narrates her by name', () => {
    expect(
      inOwnVoice(
        'Ember wants to finish her thesis so she can tell me',
        'Ember',
      ),
    ).toBe(false);

    expect(
      inOwnVoice('Ember wants to finish her thesis so she can tell me'),
    ).toBe(false);
  });

  it('still allows a concern about somebody else', () => {
    expect(inOwnVoice('getting my mum to see a doctor about her hip')).toBe(
      true,
    );
    expect(inOwnVoice('helping my sister finish her degree')).toBe(true);
    expect(inOwnVoice('getting my mum to take her health seriously')).toBe(
      true,
    );
  });

  it('does not mistake a place for a pronoun', () => {
    expect(inOwnVoice('finishing a degree in the US')).toBe(true);
  });

  it('is deliberately conservative about opening on "she"', () => {
    expect(inOwnVoice('she keeps cancelling when I offer to drive her')).toBe(
      false,
    );
  });

  it('throws out a third-person proposal rather than repairing it', () => {
    expect(
      toGeneratedConcern(
        proposal({ description: 'she is trying to finish her thesis' }),
      ),
    ).toBeNull();
  });

  it('checks every prose field, not just two of them', () => {
    const result = toGeneratedConcern(
      proposal({
        nextAction: 'she plans to email her supervisor',
        desiredOutcome: 'her degree, finally',
        stakes: 'she has already had one extension',
      }),
    );

    expect(result).not.toBeNull();
    expect(result?.nextAction).toBeUndefined();
    expect(result?.desiredOutcome).toBeUndefined();
    expect(result?.stakes).toBeUndefined();
    expect(result?.description).toContain('my thesis');
  });
});

describe('what it will accept', () => {
  it('takes a well-formed proposal whole', () => {
    const result = toGeneratedConcern(proposal());

    expect(result).toMatchObject({
      kind: 'personal',
      weight: 7,
      disclosure: 'when_relevant',
    });
    expect(result?.nextAction).toContain('Sunday');
  });

  it('refuses anything with no concern in it', () => {
    expect(toGeneratedConcern(null)).toBeNull();
    expect(toGeneratedConcern('a string')).toBeNull();
    expect(toGeneratedConcern({})).toBeNull();
    expect(toGeneratedConcern(proposal({ description: '' }))).toBeNull();
  });

  it('falls back rather than failing on a bad enum or weight', () => {
    const result = toGeneratedConcern(
      proposal({ kind: 'existential', disclosure: 'shout it', weight: 400 }),
    );

    expect(result?.kind).toBe('personal');
    expect(result?.disclosure).toBe('when_relevant');
    expect(result?.weight).toBe(5);
  });

  it('does not let a model write an essay into a column', () => {
    const result = toGeneratedConcern(
      proposal({ description: `my ${'very '.repeat(200)}long plan` }),
    );

    expect(result).toBeNull();
  });
});

describe('the prompt', () => {
  const input = {
    companionName: 'Ember',
    persona: 'steady, warm, hard to rattle',
    existing: ['getting my mum to see a doctor'],
    recentEvents: ['a long shift that overran'],
  };

  it('asks for one, not a set', () => {
    expect(buildConcernPrompt(input)).toMatch(/one new open loop/i);
  });

  it('shows it what she already wants, so it proposes something else', () => {
    expect(buildConcernPrompt(input)).toContain(
      'getting my mum to see a doctor',
    );
  });

  it('insists on first person, and says the cost of ignoring it', () => {
    const text = buildConcernPrompt(input);
    expect(text).toMatch(/FIRST PERSON/);
    expect(text).toMatch(/discarded/i);
  });

  it('says the loop must be able to fail', () => {
    expect(buildConcernPrompt(input)).toMatch(/cannot fail is not a concern/i);
  });

  it('copes with a companion who has nothing yet', () => {
    const text = buildConcernPrompt({
      ...input,
      existing: [],
      recentEvents: [],
    });
    expect(text).toContain('(nothing yet)');
    expect(text).toContain('(nothing recorded)');
  });
});

describe('telling it what disclosure is for', () => {
  const prompt = buildConcernPrompt({
    companionName: 'Blue',
    persona: 'nineteen, building fitness content',
    existing: [],
    recentEvents: ['You filmed a clip and spent forty minutes on ten seconds.'],
  });

  it('says the field is about raising it, not about weight', () => {
    expect(prompt).toContain('whether they would RAISE it');
    expect(prompt).toContain('not how much it matters');
  });

  it('glosses all three values', () => {
    expect(prompt).toContain('I would bring this up myself');
    expect(prompt).toContain('only if the conversation goes near it');
    expect(prompt).toContain('I would not raise this');
  });

  it('says the ordinary case is volunteer', () => {
    expect(prompt).toContain('Most ordinary things somebody is chasing are');
  });

  it('separates weight from disclosure', () => {
    expect(prompt).toContain('Weight and disclosure are independent');
  });
});
