import {
  describePerson,
  nameKey,
  PEOPLE_SHOWN,
  peopleLines,
  toPersonMention,
} from './people';

describe('nameKey', () => {
  it('makes one person of the same name however it is typed', () => {
    expect(nameKey('Dani')).toBe(nameKey(' dani '));
    expect(nameKey('Mary-Jo')).toBe('mary-jo');
    expect(nameKey("D'Angelo!")).toBe("d'angelo");
  });

  it('keeps Dani and Dana apart', () => {
    expect(nameKey('Dani')).not.toBe(nameKey('Dana'));
  });
});

describe('toPersonMention', () => {
  it('keeps a named person, with who they are', () => {
    expect(toPersonMention({ name: 'Dani', relation: 'friend' })).toEqual({
      name: 'Dani',
      relation: 'friend',
      about: null,
    });
  });

  it('accepts "who" for the relation, as a model sometimes writes it', () => {
    expect(
      toPersonMention({ name: 'Marty', who: 'old shift lead' })?.relation,
    ).toBe('old shift lead');
  });

  it.each([
    ['a role, not a name', { name: 'Manager' }],
    ['a pronoun', { name: 'Her' }],
    ['the person they talk to', { name: 'You' }],
    ['a sentence', { name: 'The guy from the coffee shop downstairs' }],
    ['lower case', { name: 'dani' }],
    ['nothing', { relation: 'friend' }],
    ['not an object', 'Dani'],
  ])('refuses %s', (_label, value) => {
    expect(toPersonMention(value)).toBeNull();
  });
});

describe('what a prompt is shown', () => {
  it('reads as a line per person', () => {
    expect(
      describePerson({
        name: 'Marty',
        relation: 'old shift lead',
        about: 'retired in August',
      }),
    ).toBe('Marty (old shift lead) -- retired in August');
    expect(describePerson({ name: 'Dani', relation: null, about: null })).toBe(
      'Dani',
    );
  });

  it('shows the most recently seen, and only so many', () => {
    const people = Array.from({ length: PEOPLE_SHOWN + 5 }, (_, i) => ({
      name: `P${i}`,
      relation: null,
      about: null,
      lastSeenAt: new Date(2026, 0, i + 1),
    }));
    const lines = peopleLines(people);
    expect(lines).toHaveLength(PEOPLE_SHOWN);
    expect(lines[0]).toBe(`- P${PEOPLE_SHOWN + 4}`);
  });
});
