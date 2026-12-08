import {
  ask,
  asDataUrl,
  MOST_PICTURES,
  plainAnswer,
  ranOut,
  saidAboutIt,
} from './vision';

const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

describe('a data URL', () => {
  it('carries the bytes as base64 with a media type', () => {
    expect(asDataUrl(bytes)).toBe(
      `data:image/jpeg;base64,${bytes.toString('base64')}`,
    );
  });

  it('takes the media type it is given', () => {
    expect(asDataUrl(bytes, 'image/png')).toContain('data:image/png;base64,');
  });

  it('accepts bytes that are not already a Buffer', () => {
    expect(asDataUrl(new Uint8Array(bytes))).toBe(asDataUrl(bytes));
  });
});

describe('asking about a picture', () => {
  it('puts the question before the picture', () => {
    const parts = ask('What is this?', [{ bytes }]);

    expect(parts[0]).toEqual({ type: 'text', text: 'What is this?' });
    expect(parts[1].type).toBe('image_url');
  });

  it('sends the bytes as a data URL', () => {
    const parts = ask('What is this?', [{ bytes }]);

    expect(parts[1]).toEqual({
      type: 'image_url',
      image_url: { url: asDataUrl(bytes) },
    });
  });

  it('passes a URL through untouched', () => {
    const parts = ask('What is this?', [{ url: 'https://example.test/a.jpg' }]);

    expect(parts[1]).toEqual({
      type: 'image_url',
      image_url: { url: 'https://example.test/a.jpg' },
    });
  });

  it('carries several pictures after the one question', () => {
    const parts = ask('Which of these?', [{ bytes }, { bytes }, { bytes }]);

    expect(parts).toHaveLength(4);
    expect(parts.filter((part) => part.type === 'image_url')).toHaveLength(3);
  });

  it('trims the question', () => {
    expect(ask('  what is this?  ', [{ bytes }])[0]).toEqual({
      type: 'text',
      text: 'what is this?',
    });
  });
});

describe('what it refuses to send', () => {
  it.each(['', '   '])('refuses a question of %p', (prompt) => {
    expect(() => ask(prompt, [{ bytes }])).toThrow('needs a question');
  });

  it('refuses a question with nothing to look at', () => {
    expect(() => ask('What is this?', [])).toThrow('nothing to look at');
  });

  const LIMIT = 4;

  it('is the limit it advertises', () => {
    expect(MOST_PICTURES).toBe(LIMIT);
  });

  it('refuses more pictures than it will send', () => {
    const many = Array.from({ length: LIMIT + 1 }, () => ({ bytes }));

    expect(() => ask('Which of these?', many)).toThrow(
      `more than the ${LIMIT}`,
    );
  });

  it('sends exactly the limit without complaining', () => {
    const limit = Array.from({ length: LIMIT }, () => ({ bytes }));

    expect(ask('Which of these?', limit)).toHaveLength(LIMIT + 1);
  });
});

describe('what it said', () => {
  it('is the content, trimmed', () => {
    expect(
      saidAboutIt({
        message: { content: '\nA woman in a yellow blouse.\n' },
        finish_reason: 'stop',
      }),
    ).toBe('A woman in a yellow blouse.');
  });

  it('is empty rather than the reasoning when nothing was said', () => {
    expect(
      saidAboutIt({
        message: {
          content: '',
          reasoning: 'Let me look at the curtains and the blouse...',
          reasoning_content: 'Also this.',
        },
      }),
    ).toBe('');
  });

  it.each([null, undefined])('is empty for content of %p', (content) => {
    expect(saidAboutIt({ message: { content } })).toBe('');
  });

  it.each([null, undefined])(
    'is empty for content of %p even with reasoning sitting there',
    (content) => {
      expect(
        saidAboutIt({
          message: {
            content,
            reasoning: 'Let me look at the curtains...',
            reasoning_content: 'And the blouse.',
          },
        }),
      ).toBe('');
    },
  );
});

describe('markup the model left in', () => {
  it('drops reasoning that arrived inline, and the box around the answer', () => {
    expect(
      saidAboutIt({
        message: {
          content:
            "<think>Got it, let's see. The image shows a woman with blonde hair wearing a yellow top, smiling. No text visible.</think>\n<|begin_of_box|>A smiling woman with blonde hair wearing a yellow top stands in front of red curtains and a window.<|end_of_box|>",
        },
        finish_reason: 'stop',
      }),
    ).toBe(
      'A smiling woman with blonde hair wearing a yellow top stands in front of red curtains and a window.',
    );
  });

  it('keeps an answer that followed the thinking without a box', () => {
    expect(
      plainAnswer(
        '<think>Lines of handwriting on lined paper.</think>\nThe image shows handwritten lines on lined paper.',
      ),
    ).toBe('The image shows handwritten lines on lined paper.');
  });

  it('drops reasoning when only the closing tag made it into the text', () => {
    expect(
      plainAnswer(
        'Lined paper, handwriting.</think>\nHandwritten lines on lined paper.',
      ),
    ).toBe('Handwritten lines on lined paper.');
  });

  it('is empty when the thinking never closed', () => {
    expect(plainAnswer("<think>Got it, let's see. The image shows")).toBe('');
  });

  it('drops every think block when there is more than one', () => {
    expect(
      plainAnswer(
        '<think>one</think>A woman <think>two</think>in a yellow top.',
      ),
    ).toBe('A woman in a yellow top.');
  });

  it('leaves plain content alone', () => {
    expect(plainAnswer('A woman in a yellow top.')).toBe(
      'A woman in a yellow top.',
    );
    expect(plainAnswer('')).toBe('');
  });
});

describe('an answer that ran out of room', () => {
  const cutOff = {
    message: { content: '\nTo determine the' },
    finish_reason: 'length',
  };

  it('is nothing at all, however much text arrived', () => {
    expect(saidAboutIt(cutOff)).toBe('');
  });

  it('is nothing even when most of a sentence made it', () => {
    expect(
      saidAboutIt({
        message: {
          content: 'A smiling woman in a yellow top in front of red cur',
        },
        finish_reason: 'length',
      }),
    ).toBe('');
  });

  it('says the budget is what ran out', () => {
    expect(ranOut(cutOff)).toBe(true);
    expect(ranOut({ finish_reason: 'stop' })).toBe(false);
  });

  it('does not discard an answer that finished', () => {
    expect(
      saidAboutIt({
        message: { content: 'A woman in a yellow top.' },
        finish_reason: 'stop',
      }),
    ).toBe('A woman in a yellow top.');
  });

  it('keeps an answer when nothing says it was cut off', () => {
    expect(saidAboutIt({ message: { content: 'A woman.' } })).toBe('A woman.');
    expect(ranOut({})).toBe(false);
  });
});
