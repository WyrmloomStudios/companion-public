import { isAboutThem, isAViewNotAFact } from './claims';

describe('claims that are hers', () => {
  it('keeps the ordinary shapes', () => {
    for (const claim of [
      'You have a younger brother called Tom.',
      'You work night shifts at a hospital.',
      'You live in a tiny flat in Whitechapel.',
      'You grew up three streets from the harbour.',
      "You've been coaching for nineteen years.",
      "You're the youngest of four.",
      "You'll be at the studio on Mondays from now on.",
    ]) {
      expect(isAboutThem(claim)).toBe(true);
    }
  });

  it('does not mind leading whitespace or casing', () => {
    expect(isAboutThem('  you have a brother.')).toBe(true);
    expect(isAboutThem('YOU WORK NIGHTS.')).toBe(true);
  });
});

describe("claims that are somebody else's", () => {
  it('drops the one that found this', () => {
    expect(isAboutThem('Your boss has three children.')).toBe(false);
  });

  it('drops a relative who has their own life', () => {
    for (const claim of [
      'Your sister has three kids.',
      'Your brother works offshore.',
      'Your mother was born in Cork.',
      'Your neighbour is selling up.',
    ]) {
      expect(isAboutThem(claim)).toBe(false);
    }
  });

  it('rejects a real claim of hers that was phrased the wrong way round', () => {
    expect(isAboutThem('Your sister is called Ruth.')).toBe(false);
  });

  it('lets a third party through a relative clause, which is the limit', () => {
    expect(isAboutThem('You have a boss who has three children.')).toBe(true);
    expect(isAboutThem('You know your brother works offshore.')).toBe(true);
  });

  it('is not fooled by a possessive that starts the sentence', () => {
    expect(isAboutThem('Your flat is tiny.')).toBe(false);
    expect(isAboutThem('your dog is called Milo.')).toBe(false);
  });

  it('drops anything that is not addressed to the companion at all', () => {
    for (const claim of [
      'Her boss has three children.',
      'The bridge is shut until March.',
      'Tom is a menace.',
      '',
      '   ',
    ]) {
      expect(isAboutThem(claim)).toBe(false);
    }
  });
});

describe('a view is not a fact', () => {
  it.each([
    'You prefer Manhattan.',
    'You think Manhattan is better.',
    'You agreed Manhattan was better.',
    'You like autumn.',
    'You love your sister.',
    'You hate driving at night.',
    'You believe in ghosts.',
    'You really think it was a mistake.',
    "You'd rather stay in.",
  ])('rejects %j', (claim) => {
    expect(isAViewNotAFact(claim)).toBe(true);
  });

  it.each([
    'You have a sister called Ruth.',
    'You live in a tiny flat in Leeds.',
    'You work nights at a gym in Van Nuys.',
    'You grew up in Cork.',
    'You have a dog called Milo.',
    'You broke your wrist when you were nine.',
    'You drive a red Corsa.',
    'You have two jobs.',
  ])('keeps %j', (claim) => {
    expect(isAViewNotAFact(claim)).toBe(false);
  });

  it.each([
    'You preferred Manhattan.',
    'You have always preferred Manhattan.',
    'You are preferring Manhattan.',
    'You preferred the night shift.',
  ])('rejects the doubled-consonant form %j', (claim) => {
    expect(isAViewNotAFact(claim)).toBe(true);
  });

  it.each([
    'You have not liked Manhattan.',
    'You are not enjoying the new job.',
    "You haven't liked Manhattan.",
    "You'll prefer Manhattan.",
  ])('rejects the negated and future forms %j', (claim) => {
    expect(isAViewNotAFact(claim)).toBe(true);
  });

  it.each([
    'You agreed to a three-year lease in 2023.',
    "You minded your sister's children every summer.",
    'You felt your first earthquake in Tokyo in 2011.',
    'You thought about moving to Cork.',
    'You think in pictures.',
    'You are rather tall.',
    'You wanted to be a vet.',
    'You trust your brother with the keys.',
  ])('keeps the concrete reading of %j', (claim) => {
    expect(isAViewNotAFact(claim)).toBe(false);
  });

  it.each([
    "You don't mind the cold.",
    'You have always wanted a dog.',
    'You felt it was unfair.',
    'You hope it rains.',
    'You wish you had stayed.',
  ])('no longer catches %j, which is the price of the narrowing', (claim) => {
    expect(isAViewNotAFact(claim)).toBe(false);
  });

  it.each([
    'You agreed Manhattan was better.',
    'You agree with him about the council.',
    'You think Manhattan is better.',
    'You thought it was a mistake.',
  ])('still rejects the view sense of %j', (claim) => {
    expect(isAViewNotAFact(claim)).toBe(true);
  });

  it.each(["You'd rather stay in.", 'You would rather stay in.'])(
    'rejects the preference construction %j',
    (claim) => {
      expect(isAViewNotAFact(claim)).toBe(true);
    },
  );

  it('does not catch a view phrased as a possession', () => {
    expect(isAViewNotAFact('You have a preference for Manhattan.')).toBe(false);
    expect(isAViewNotAFact('You have a favourite band.')).toBe(false);
  });

  it('is case- and whitespace-insensitive like its neighbour', () => {
    expect(isAViewNotAFact('  YOU PREFER MANHATTAN.')).toBe(true);
    expect(isAViewNotAFact("you're really enjoying the new job")).toBe(true);
  });
});

describe('a view is not a fact, after the second review', () => {
  it.each([
    'You favor Manhattan.',

    'You are thinking Manhattan is better.',
    'You are agreeing with him.',
  ])('no longer lets %j through', (claim) => {
    expect(isAViewNotAFact(claim)).toBe(true);
  });

  it('tells approving of a plan from approving permits for a living', () => {
    expect(isAViewNotAFact('You approve of the new council plan.')).toBe(true);
    expect(isAViewNotAFact('You disapprove of his politics.')).toBe(true);
    expect(isAViewNotAFact('You approve building permits for a living.')).toBe(
      false,
    );
  });

  it.each([
    'You are loved by your sister.',
    'You were raised by your grandmother.',
    'You have been admired by your students for years.',
  ])('keeps the passive %j', (claim) => {
    expect(isAViewNotAFact(claim)).toBe(false);
  });

  it('keeps the lease whichever order it is written in', () => {
    expect(isAViewNotAFact('You agreed to a three-year lease in 2023.')).toBe(
      false,
    );
    expect(isAViewNotAFact('You agreed in 2023 to a three-year lease.')).toBe(
      false,
    );
  });

  it('still catches the assent sense around that widening', () => {
    expect(isAViewNotAFact('You agreed Manhattan was better.')).toBe(true);
    expect(isAViewNotAFact('You agree with him about the council.')).toBe(true);
  });
});
