import { FaceState, expressionFor } from './expression';

const ordinary: FaceState = {
  valence: 50,
  energy: 50,
  guard: 50,
  playfulness: 50,
  frustration: 25,
};

describe('expressionFor', () => {
  it('says nothing about an ordinary mood', () => {
    expect(expressionFor(ordinary)).toBe('');
  });

  it('says nothing when there is no state at all', () => {
    expect(expressionFor(null)).toBe('');
    expect(expressionFor(undefined)).toBe('');
  });

  it('describes a face that is tired', () => {
    expect(expressionFor({ ...ordinary, energy: 10 })).toMatch(/tired/i);
  });

  it('describes a face that is pleased', () => {
    expect(expressionFor({ ...ordinary, valence: 90 })).toMatch(
      /delighted|grinning/i,
    );
  });

  it('describes tension rather than the word frustration', () => {
    const face = expressionFor({ ...ordinary, frustration: 85 });

    expect(face).toMatch(/jaw/i);

    expect(face).not.toMatch(/frustrat/i);
  });

  it('renders at most two tells however much is happening', () => {
    const everything = expressionFor({
      valence: 4,
      energy: 2,
      guard: 97,
      playfulness: 96,
      frustration: 98,
    });

    expect(everything).toBe(
      'the jaw set hard, visibly out of patience, heavy-lidded and tired, the face slack with it',
    );
  });

  it('leads with the axis furthest from ordinary', () => {
    const face = expressionFor({
      ...ordinary,
      frustration: 95,

      valence: 34,
    });

    expect(face.indexOf('jaw')).toBeGreaterThanOrEqual(0);
    expect(face.indexOf('jaw')).toBeLessThan(face.indexOf('downcast'));
  });

  it('keeps the second tell when there is a clear second', () => {
    const face = expressionFor({ ...ordinary, frustration: 95, energy: 6 });

    expect(face).toMatch(/jaw/i);
    expect(face).toMatch(/tired|heavy-lidded/i);
  });

  it('reads an unusable number as ordinary rather than as extreme', () => {
    const broken = {
      ...ordinary,
      valence: Number.NaN,
      energy: Number.POSITIVE_INFINITY,
    };

    expect(expressionFor(broken)).toBe('');
  });

  it('never genders the subject', () => {
    const axes: (keyof FaceState)[] = [
      'valence',
      'energy',
      'guard',
      'playfulness',
      'frustration',
    ];

    for (const axis of axes) {
      for (const value of [0, 10, 30, 50, 70, 90, 100]) {
        expect(expressionFor({ ...ordinary, [axis]: value })).not.toMatch(
          /\b(?:she|her|hers|he|him|his|woman|man|girl|boy)\b/i,
        );
      }
    }
  });
});
