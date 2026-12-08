import {
  buildNumbersBlock,
  COMPANION_NUMBERS,
  digitsOf,
  numbersIn,
  numbersMentioned,
  sameNumber,
} from './numbers';

const NOW = new Date('2026-10-12T20:00:00Z');
const GENDERED = /\b(she|her|hers|herself|he|him|his|himself)\b/i;

describe('a number in a message', () => {
  it('is found however it is typed', () => {
    expect(numbersIn("Dawn's number is (480) 555-0127, text her!")).toEqual([
      '4805550127',
    ]);
    expect(numbersIn('+1 480.555.0127')).toEqual(['14805550127']);
    expect(numbersIn('try +81 90-0000-0186')).toEqual(['819000000186']);
  });

  it('is not a year, a time or a price', () => {
    expect(numbersIn('back in 2019 at 7:30 for $45.99')).toEqual([]);
  });

  it('is the same number with or without its country code', () => {
    expect(sameNumber('+1 (480) 555-0127', '480-555-0127')).toBe(true);
    expect(sameNumber('+81 90-0000-0186', '090-0000-0186')).toBe(true);
    expect(sameNumber('+1 (480) 555-0127', '+1 (480) 555-0128')).toBe(false);
    expect(sameNumber('5550127', '5550127')).toBe(true);
    expect(sameNumber('', '')).toBe(false);
  });

  it('is found the way people really type it', () => {
    const people = [
      { name: 'Dawn', phoneNumber: '+1 (480) 555-0127' },
      { name: 'Sap', phoneNumber: '+1 (720) 555-0142' },
      { name: 'Akiko', phoneNumber: '+81 90-0000-0186' },
    ];
    const named = (text: string) =>
      numbersMentioned(text, people).map((p) => p.name);

    expect(named('480–555–0127')).toEqual(['Dawn']);

    expect(named('０９０-００００-０１８６')).toEqual(['Akiko']);

    expect(named('480 555 0127 720 555 0142')).toEqual(['Dawn', 'Sap']);
    expect(named('call 720 555 0142 2 times')).toEqual(['Sap']);
    expect(named('no digits at all')).toEqual([]);
  });

  it('names the companions whose numbers it holds', () => {
    const people = [
      { name: 'Dawn', phoneNumber: '+1 (480) 555-0127' },
      { name: 'Sap', phoneNumber: '+1 (720) 555-0142' },
      { name: 'Maze', phoneNumber: null },
    ];
    expect(
      numbersMentioned('here: 480 555 0127', people).map((p) => p.name),
    ).toEqual(['Dawn']);
    expect(numbersMentioned('no numbers here', people)).toEqual([]);
    expect(digitsOf('(720) 555-0142')).toBe('7205550142');
  });
});

describe('what she reads', () => {
  it('is her own number, and the ones she has with how she got them', () => {
    const block = buildNumbersBlock(
      '+1 (720) 555-0142',
      [
        {
          name: 'Dawn',
          number: '+1 (480) 555-0127',
          how: 'given',
          learnedAt: new Date('2026-10-10T20:00:00Z'),
        },
        {
          name: 'Ember',
          number: '+1 (718) 555-0119',
          how: 'swapped',
          learnedAt: new Date('2026-10-12T10:00:00Z'),
        },
      ],
      NOW,
    );
    expect(block).toBe(
      [
        'YOUR NUMBER: +1 (720) 555-0142.',
        'NUMBERS YOU HAVE:',
        '- Ember: +1 (718) 555-0119 -- you swapped numbers when you met, today.',
        '- Dawn: +1 (480) 555-0127 -- the person you are talking to gave it to you 2 days ago.',
      ].join('\n'),
    );
    expect(GENDERED.test(block)).toBe(false);
  });

  it('is nothing without a number of her own', () => {
    expect(buildNumbersBlock(null, [], NOW)).toBe('');
    expect(buildNumbersBlock('+1 (720) 555-0142', [], NOW)).toBe(
      'YOUR NUMBER: +1 (720) 555-0142.',
    );
  });
});

describe('the numbers as authored', () => {
  it('are all different numbers, however they are typed', () => {
    const cores = Object.values(COMPANION_NUMBERS).map((n) =>
      digitsOf(n).slice(-10),
    );
    expect(new Set(cores).size).toBe(cores.length);
  });
});
