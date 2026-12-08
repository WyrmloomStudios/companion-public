import {
  asBoolean,
  asInt,
  asOneOf,
  asRecord,
  asClockTime,
  asString,
  asTimeZone,
  extractJson,
} from './untrusted';

describe('extractJson', () => {
  it('finds the structure inside a model that would not stop talking', () => {
    expect(
      extractJson('Sure! Here you go:\n```json\n{"a":1}\n```', 'object'),
    ).toEqual({ a: 1 });
  });

  it('returns null rather than throwing on prose', () => {
    expect(extractJson('sorry, I cannot do that', 'array')).toBeNull();
  });

  it('returns null on JSON that does not parse', () => {
    expect(extractJson('{"a": }', 'object')).toBeNull();
  });
});

describe('asRecord', () => {
  it('rejects arrays, which are objects but not records', () => {
    expect(asRecord([1, 2])).toBeNull();
  });

  it('rejects null, which typeof calls an object', () => {
    expect(asRecord(null)).toBeNull();
  });
});

describe('asString', () => {
  it('rejects a number that looks like a string', () => {
    expect(asString(42, 100)).toBeNull();
  });

  it('rejects whitespace, which is not a value', () => {
    expect(asString('   ', 100)).toBeNull();
  });

  it('caps length so a model cannot put an essay in a column', () => {
    expect(asString('x'.repeat(5000), 10)).toHaveLength(10);
  });
});

describe('asInt', () => {
  it('rejects an absent value instead of turning it into NaN', () => {
    expect(Number.isNaN(Math.min(10, Math.max(1, undefined as never)))).toBe(
      true,
    );
    expect(asInt(undefined, 1, 10)).toBeNull();
  });

  it('rejects a string that a model wrote instead of a number', () => {
    expect(asInt('high', 1, 10)).toBeNull();
    expect(asInt('7', 1, 10)).toBeNull();
  });

  it('clamps a number that overshot the scale it was given', () => {
    expect(asInt(99, 1, 10)).toBe(10);
  });

  it('rejects infinity', () => {
    expect(asInt(Infinity, 1, 10)).toBeNull();
  });
});

describe('asBoolean', () => {
  it('does not treat a truthy value as true', () => {
    expect(asBoolean('yes', false)).toBe(false);
    expect(asBoolean(1, false)).toBe(false);
  });
});

describe('asOneOf', () => {
  const statuses = ['BREWING', 'ACTIVE', 'RESOLVED'] as const;

  it('accepts an exact member', () => {
    expect(asOneOf('RESOLVED', statuses)).toBe('RESOLVED');
  });

  it('rejects a plausible near-miss, because the column is an enum', () => {
    expect(asOneOf('DONE', statuses)).toBeNull();
    expect(asOneOf('resolved', statuses)).toBeNull();
    expect(asOneOf(undefined, statuses)).toBeNull();
  });
});

describe('asTimeZone', () => {
  it('accepts a zone the platform knows', () => {
    expect(asTimeZone('America/Denver')).toBe('America/Denver');
    expect(asTimeZone('UTC')).toBe('UTC');
  });

  it('rejects one it does not', () => {
    expect(asTimeZone('lol')).toBeNull();
    expect(asTimeZone('Not/AZone')).toBeNull();
  });

  it('rejects a non-string', () => {
    expect(asTimeZone(0)).toBeNull();
    expect(asTimeZone(undefined)).toBeNull();
  });
});

describe('asClockTime', () => {
  it('is a time of day, or nothing', () => {
    expect(asClockTime('19:05')).toBe('19:05');
    expect(asClockTime(' 7:30 ')).toBe('07:30');
    expect(asClockTime('24:00')).toBeNull();
    expect(asClockTime('7pm')).toBeNull();
    expect(asClockTime('evening')).toBeNull();
    expect(asClockTime(1900)).toBeNull();
  });
});
