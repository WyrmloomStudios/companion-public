import {
  beforeAnyScene,
  groupClaimsOpening,
  groupClaimsTranscript,
} from './group-claims';

describe('the transcript the extractor reads', () => {
  it('marks her lines as hers and the rest by name', () => {
    expect(
      groupClaimsTranscript([
        { who: 'Robin', content: 'Dawn how was work' },
        { who: 'You', content: 'long. the HOA thing again' },
        { who: 'Sap', content: 'lmao the trash cans??' },
      ]),
    ).toBe(
      'Robin: Dawn how was work\nYou: long. the HOA thing again\nSap: lmao the trash cans??',
    );
  });

  it('keeps a system line in brackets, as the room remembers it', () => {
    expect(
      groupClaimsTranscript([
        { who: null, content: 'Sap added Ember' },
        { who: 'Ember', content: 'hi everyone' },
      ]),
    ).toBe('(Sap added Ember)\nEmber: hi everyone');
  });
});

describe('the opening', () => {
  it('names her as the assistant and everyone else as somebody else', () => {
    const opening = groupClaimsOpening({
      me: 'Dawn',
      others: ['Sap', 'Ember'],
      userName: 'Robin',
    });

    expect(opening).toContain('The ASSISTANT is Dawn');
    expect(opening).toContain('marked "You:"');
    expect(opening).toContain('Robin (the USER) and Sap, Ember');
    expect(opening).toContain('nothing they say is a claim by the assistant');
  });

  it('manages with nobody else there but the user', () => {
    const opening = groupClaimsOpening({
      me: 'Dawn',
      others: [],
      userName: 'Robin',
    });

    expect(opening).toContain('Everyone else -- Robin (the USER) --');
  });

  it('says nothing gendered, since any companion can be the assistant', () => {
    expect(
      groupClaimsOpening({ me: 'Darek', others: ['Sap'], userName: 'Robin' }),
    ).not.toMatch(/\b(she|her|hers|he|him|his)\b/i);
  });
});

describe('the scene', () => {
  it('is cut before she is read, from where it was proposed', () => {
    const lines = [
      { who: 'Robin', content: 'how was the gym' },
      { who: 'You', content: 'brutal. legs day' },
      { who: 'Robin', content: 'ok you be the detective and i am the witness' },
      {
        who: 'You',
        content: 'nineteen years on the force and I have seen worse',
      },
    ];

    expect(beforeAnyScene(lines)).toEqual(lines.slice(0, 2));
  });

  it('leaves a room that is only talking alone', () => {
    const lines = [
      { who: 'Robin', content: 'how was the gym' },
      { who: 'You', content: 'brutal. legs day' },
    ];

    expect(beforeAnyScene(lines)).toEqual(lines);
  });
});
