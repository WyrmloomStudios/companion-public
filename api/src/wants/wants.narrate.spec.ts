import { buildWantsBlock, heededLines, STILL_FRESH_MS } from './wants.narrate';
import { Heeded, WantRow } from './wants.repository';

const HOUR = 60 * 60 * 1000;
const GENDERED = /\b(she|her|hers|herself|he|him|his|himself)\b/i;

const now = new Date('2026-10-10T18:00:00Z');

const want: WantRow = {
  id: 'w1',
  userId: 'u1',
  companionId: 'c1',
  shape: 'favour',
  what: 'send you a picture of the shelf once it is up',
  because: 'I talked them through it for an hour and I want to see it.',
  strength: 6,
  romantic: false,
  deadlineHint: 'by the weekend',
  status: 'forming',
  settledWhy: null,
  expectationId: null,
  voicedInMessageId: null,
  raisedAt: null,
  voicedAt: null,
  settledAt: null,
  expiresAt: new Date(now.getTime() + 2 * 24 * HOUR),
  createdAt: new Date(now.getTime() - 24 * HOUR),
};

const nobody: Heeded = { settled: 0, saidYes: 0, cameThrough: 0, agreed: 0 };
const plain = { dominance: 0.3, assertiveness: 0.7 };
const bold = { dominance: 0.85, assertiveness: 0.85 };
const shy = { dominance: 0.2, assertiveness: 0.25 };

const block = (
  over: Partial<WantRow> | null,
  stance: 'wait' | 'raise' | 'asked' = 'wait',
  temperament = plain,
  heeded = nobody,
) =>
  buildWantsBlock(
    over === null ? null : { ...want, ...over },
    stance,
    temperament,
    heeded,
    now,
  );

describe('a want she has not asked for', () => {
  it('is absent when there is none', () => {
    expect(block(null)).toBe('');
  });

  it('says what and why, in the right voices', () => {
    const text = block({});
    expect(text).toContain('You want them to send you a picture of the shelf');
    expect(text).toContain('In your own words: "I talked them through it');
    expect(text).toContain('You had in mind: by the weekend');
    expect(text).toContain('You have not asked yet. It keeps.');
  });

  it('asks now when steered, and holds off once asked', () => {
    expect(block({}, 'raise')).toContain('Ask now, as yourself');
    expect(block({}, 'asked')).toContain('Do not ask again this turn');
    expect(block({}, 'asked')).not.toContain('Ask now');
  });

  it('lets plainness and hesitation each be in character', () => {
    expect(block({}, 'wait', bold)).toContain('You say what you want');
    expect(block({}, 'wait', shy)).toContain('circle it before you say it');
    expect(block({}, 'wait', plain)).not.toContain('circle it');
  });
});

describe('a want that has been asked or settled', () => {
  it('hands a voiced one to the agreements block', () => {
    expect(block({ status: 'voiced' })).toContain(
      'Where that stands is under what has been agreed',
    );
  });

  const settled = (
    status: WantRow['status'],
    why: string | null,
    agoMs = HOUR,
  ) =>
    block({
      status,
      settledWhy: why,
      settledAt: new Date(now.getTime() - agoMs),
    });

  it('says accurately how it went', () => {
    expect(settled('satisfied', 'fulfilled')).toContain('they came through');
    expect(settled('satisfied', 'partly')).toContain('Some of it, not all');
    expect(settled('refused', 'declined')).toContain('Theirs to say no to');
    expect(settled('missed', 'missed')).toContain('it did not happen');
    expect(settled('let_go', 'never_asked')).toContain('never did. It passed');
    expect(settled('let_go', 'withdrawn')).toContain('then took it back');
    expect(settled('let_go', 'lost')).toBe('');
  });

  it('gives a refusal a characterful landing and never a threat', () => {
    const boldNo = block(
      { status: 'refused', settledWhy: 'declined', settledAt: now },
      'wait',
      bold,
    );
    const shyNo = block(
      { status: 'refused', settledWhy: 'declined', settledAt: now },
      'wait',
      shy,
    );
    expect(boldNo).toContain('You do not ask twice.');
    expect(shyNo).toContain('You let it go, and it shows a little.');
    for (const text of [boldNo, shyNo]) {
      expect(text).not.toMatch(/cost|punish|consequence/i);
      expect(text).toContain('Theirs to say no to');
    }
  });

  it('stops talking about it after two days', () => {
    expect(settled('refused', 'declined', STILL_FRESH_MS + 1)).toBe('');
  });
});

describe('how often they do what you ask', () => {
  it('says nothing on too few', () => {
    expect(
      heededLines({ settled: 2, saidYes: 2, cameThrough: 2, agreed: 2 }),
    ).toEqual([]);
  });

  it('separates saying yes from coming through', () => {
    expect(
      heededLines({ settled: 5, saidYes: 4, cameThrough: 1, agreed: 4 }),
    ).toEqual([
      '- When you ask, they usually say yes.',
      '- When they agree to something, they often do not follow through.',
    ]);
    expect(
      heededLines({ settled: 5, saidYes: 1, cameThrough: 1, agreed: 1 }),
    ).toEqual(['- When you ask, they often say no.']);
  });

  it('says nothing about a middling record', () => {
    expect(
      heededLines({ settled: 4, saidYes: 2, cameThrough: 2, agreed: 4 }),
    ).toEqual([]);
  });
});

describe('every line a model reads', () => {
  it('has no gendered pronoun in it', () => {
    const everything = [
      block({}),
      block({}, 'raise', bold),
      block({}, 'asked', shy),
      block({ status: 'voiced' }),
      ...(['satisfied', 'refused', 'missed'] as const).map((status) =>
        block({ status, settledWhy: 'x', settledAt: now }, 'wait', bold, {
          settled: 5,
          saidYes: 4,
          cameThrough: 4,
          agreed: 4,
        }),
      ),
      block(
        { status: 'let_go', settledWhy: 'never_asked', settledAt: now },
        'wait',
        shy,
      ),
    ].join('\n');
    expect(GENDERED.test(everything)).toBe(false);
  });
});
