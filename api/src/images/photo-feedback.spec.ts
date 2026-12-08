import {
  FEEDBACK_KINDS,
  buildFeedbackPrompt,
  feedbackFrom,
} from './photo-feedback';

describe('the question for the judge', () => {
  const prompt = buildFeedbackPrompt('a selfie', 'lol cant see ur face');

  it('is gender-universal and has no em dashes', () => {
    const own = buildFeedbackPrompt('X', 'Y');
    expect(own).not.toMatch(/\b(?:she|her|hers|he|him|his)\b/i);
    expect(own).not.toMatch(/—/);
  });

  it('quotes the photograph and the remark as data', () => {
    expect(prompt).toContain('"a selfie"');
    expect(prompt).toContain('"lol cant see ur face"');
  });

  it('offers every kind', () => {
    for (const kind of FEEDBACK_KINDS) expect(prompt).toContain(`"${kind}"`);
  });
});

describe("the judge's answer", () => {
  const answer = (over: Record<string, unknown> = {}) =>
    JSON.stringify({
      about_photo: true,
      kind: 'face_hidden',
      words: 'cant see ur face',
      ...over,
    });

  it('reads a remark about the photograph', () => {
    expect(feedbackFrom(answer())).toEqual({
      kind: 'face_hidden',
      said: 'cant see ur face',
    });
  });

  it('reads one that is not about it as nothing', () => {
    expect(feedbackFrom(answer({ about_photo: false }))).toBeNull();
  });

  it.each([
    [{ kind: 'ugly' }],
    [{ kind: undefined }],
    [{ words: '' }],
    [{ words: 3 }],
    [{ about_photo: 'maybe' }],
  ])('refuses a half answer: %j', (over) => {
    expect(feedbackFrom(answer(over))).toBeNull();
  });

  it('takes the last object, after any it quoted while thinking', () => {
    const raw = `Keys: {"kind": "..."} so ${answer({ kind: 'likes_it', words: 'so cute' })}`;
    expect(feedbackFrom(raw)?.kind).toBe('likes_it');
  });

  it('keeps the remark, not a paragraph', () => {
    expect(feedbackFrom(answer({ words: 'x'.repeat(2000) }))?.said.length).toBe(
      500,
    );
  });

  it('answers nothing to no JSON', () => {
    expect(feedbackFrom('')).toBeNull();
    expect(feedbackFrom('yes it is about the photo')).toBeNull();
  });
});
