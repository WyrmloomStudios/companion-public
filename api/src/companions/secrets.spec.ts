import { COMPANION_PERSONAS } from './companion-persona';
import {
  buildSecretBlock,
  buildToldPrompt,
  Secret,
  secretToTell,
  toldFrom,
} from './secrets';

const divorce: Secret = {
  key: 'divorce',
  about: ['divorce', 'ex', 'marriage'],
  trust: 0.6,
  text: 'The divorce was mostly your doing. You stopped coming home on your nights off long before either of you said anything.',
};
const abuela: Secret = {
  key: 'abuela',
  about: ['abuela', 'grandmother', 'recipes'],
  trust: 0.7,
  text: 'Your abuela does not always know who you are any more.',
};
const both = [divorce, abuela];

describe('which secret is close', () => {
  it('brings one near when the subject comes up and trust is there', () => {
    expect(
      secretToTell(
        both,
        new Set(),
        0.65,
        'do you ever think about your divorce?',
      ),
    ).toBe(divorce);
  });

  it('keeps it where it is below its trust', () => {
    expect(
      secretToTell(
        both,
        new Set(),
        0.5,
        'do you ever think about your divorce?',
      ),
    ).toBeNull();
    expect(
      secretToTell(both, new Set(), 0.65, 'how is your abuela doing?'),
    ).toBeNull();
    expect(
      secretToTell(both, new Set(), 0.75, 'how is your abuela doing?'),
    ).toBe(abuela);
  });

  it('says nothing when the subject has not come up', () => {
    expect(
      secretToTell(both, new Set(), 0.9, 'what are you making for dinner'),
    ).toBeNull();
  });

  it('never offers one she has told', () => {
    expect(
      secretToTell(
        both,
        new Set(['divorce']),
        0.9,
        'do you miss being married? your ex?',
      ),
    ).toBeNull();
  });

  it('brings the first near when a message touches two', () => {
    expect(
      secretToTell(
        both,
        new Set(),
        0.9,
        'was your abuela upset about the divorce?',
      ),
    ).toBe(divorce);
  });
});

describe('the line', () => {
  it('is nothing without a secret', () => {
    expect(buildSecretBlock(null)).toBe('');
  });

  it('carries the secret and that it is close, with no instruction', () => {
    const line = buildSecretBlock(divorce);
    expect(line).toContain(divorce.text);
    expect(line).toContain('yours to tell or to keep');
    expect(line).not.toMatch(/\b(should|must|mention|don't|do not|never)\b/i);
  });
});

describe('whether she told it', () => {
  it('asks with the secret and what she said, and what telling means', () => {
    const prompt = buildToldPrompt(divorce, '  ugh the divorce  ');
    expect(prompt).toContain(divorce.text);
    expect(prompt).toContain('ugh the divorce');
    expect(prompt).toMatch(/not only the subject/);
    expect(prompt).toMatch(/different story about the same subject/);
  });

  it('reads the answer, and an unreadable one as kept', () => {
    expect(toldFrom('{"told": true}')).toBe(true);
    expect(toldFrom('```json\n{"told": true}\n```')).toBe(true);
    expect(toldFrom('{"told": false}')).toBe(false);
    expect(toldFrom('{"told": "yes"}')).toBe(false);
    expect(toldFrom('no idea')).toBe(false);
    expect(toldFrom('')).toBe(false);
  });
});

describe('the authored secrets', () => {
  const authored = Object.entries(COMPANION_PERSONAS).flatMap(([name, p]) =>
    (p.secrets ?? []).map((s) => ({ name, ...s })),
  );

  it('exist', () => {
    expect(authored.length).toBeGreaterThan(0);
  });

  it.each(authored.map((s) => [s.name, s.key, s]))(
    '%s / %s is well formed and gender-free',
    (_name, _key, s) => {
      const secret = s as unknown as Secret;
      expect(secret.trust).toBeGreaterThan(0.5);
      expect(secret.trust).toBeLessThanOrEqual(1);
      expect(secret.about.length).toBeGreaterThan(0);
      expect(secret.text).not.toMatch(/\b(she|her|hers|he|him|his)\b/i);
      expect(secret.text).not.toMatch(/[—–]/);
    },
  );

  it('keeps keys unique per companion', () => {
    for (const p of Object.values(COMPANION_PERSONAS)) {
      const keys = (p.secrets ?? []).map((s) => s.key);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });
});
