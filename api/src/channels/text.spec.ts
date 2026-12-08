import { splitText, TELEGRAM_TEXT_LIMIT } from './text';

describe('cutting a message to a platform limit', () => {
  it('leaves a short message alone, trimmed', () => {
    expect(splitText('  hello  ')).toEqual(['hello']);
    expect(splitText('')).toEqual([]);
  });

  it('cuts at a paragraph, then a sentence, then a space, never mid-word', () => {
    const paragraphs = ['one '.repeat(20).trim(), 'two '.repeat(20).trim()];
    expect(splitText(paragraphs.join('\n\n'), 100)).toEqual(paragraphs);

    const sentences = 'First sentence here. Second sentence here. Third one.';
    const parts = splitText(sentences, 30);
    expect(parts).toEqual([
      'First sentence here.',
      'Second sentence here.',
      'Third one.',
    ]);

    const words = 'alpha beta gamma delta epsilon zeta';
    for (const part of splitText(words, 12)) {
      expect(part.length).toBeLessThanOrEqual(12);
      expect(words).toContain(part);
    }
    expect(splitText(words, 12).join(' ')).toBe(words);
  });

  it('hard-cuts a single unbroken run at the limit', () => {
    const run = 'x'.repeat(10_000);
    const parts = splitText(run);
    expect(parts.every((p) => p.length <= TELEGRAM_TEXT_LIMIT)).toBe(true);
    expect(parts.join('')).toBe(run);
  });
});
