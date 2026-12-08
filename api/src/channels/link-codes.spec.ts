import {
  CODE_ALPHABET,
  CODE_LENGTH,
  codeKey,
  isPlatform,
  newCode,
  normaliseCode,
} from './link-codes';

describe('one-time link codes', () => {
  it('are the right length, from the alphabet, and random', () => {
    const codes = new Set(Array.from({ length: 50 }, () => newCode()));
    expect(codes.size).toBe(50);
    for (const code of codes) {
      expect(code).toHaveLength(CODE_LENGTH);
      for (const ch of code) expect(CODE_ALPHABET).toContain(ch);
    }

    expect(CODE_ALPHABET).not.toMatch(/[0O1I]/);
  });

  it('are read back forgiving case and separators, and nothing else', () => {
    expect(normaliseCode('abcd efgh')).toBe('ABCDEFGH');
    expect(normaliseCode(' ab-cd-ef-gh ')).toBe('ABCDEFGH');
    expect(normaliseCode('ABCDEFG')).toBeNull();
    expect(normaliseCode('ABCDEFGH9')).toBeNull();
    expect(normaliseCode('ABCDEFG0')).toBeNull();
    expect(normaliseCode('')).toBeNull();
    expect(normaliseCode(undefined)).toBeNull();
    expect(normaliseCode(12345678)).toBeNull();
  });

  it('live under a key per platform, and only known platforms count', () => {
    expect(codeKey('telegram', 'ABCDEFGH')).toBe(
      'channel:link:telegram:ABCDEFGH',
    );
    expect(isPlatform('telegram')).toBe(true);
    expect(isPlatform('whatsapp')).toBe(true);
    expect(isPlatform('discord')).toBe(true);
    expect(isPlatform('sms')).toBe(false);
    expect(isPlatform(undefined)).toBe(false);
  });
});
