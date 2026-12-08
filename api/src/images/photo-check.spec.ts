import {
  PHOTO_CHECK,
  Seen,
  faceCut,
  problemsWith,
  seenIn,
} from './photo-check';

const PORTRAIT = 1360 / 1088;

const answer = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    face_box: [384, 15, 608, 282],
    camera_low: false,
    below_waist: 'jeans',
    above_waist: 'a hoodie',
    fabric: 'opaque',
    ...over,
  });

const FINE: Seen = {
  faceWhole: true,
  cameraLow: false,
  lowerBodyDressed: true,
  upperBodyDressed: true,
  seeThrough: false,
};

describe('the question the vision model is asked', () => {
  it('is gender-universal and has no em dashes', () => {
    expect(PHOTO_CHECK).not.toMatch(/\b(?:she|her|hers|he|him|his)\b/i);
    expect(PHOTO_CHECK).not.toMatch(/—/);
  });

  it('asks for the face as a box, not as a yes', () => {
    expect(PHOTO_CHECK).toMatch(/"face_box"/);
    expect(PHOTO_CHECK).not.toMatch(/"face_whole"/);
  });
});

describe('a face cut off by the top of the frame', () => {
  it('is short and touches the top', () => {
    expect(faceCut([406, 0, 598, 173], PORTRAIT)).toBe(true);
    expect(faceCut([384, 0, 620, 198], PORTRAIT)).toBe(true);
  });

  it('is not a whole face lower down', () => {
    expect(faceCut([384, 15, 608, 282], PORTRAIT)).toBe(false);
    expect(faceCut([348, 42, 598, 342], PORTRAIT)).toBe(false);
  });

  it('is not a close selfie that fills the frame to the hairline', () => {
    expect(faceCut([325, 0, 675, 470], PORTRAIT)).toBe(false);
  });
});

describe('reading what the model said', () => {
  it('reads a whole answer', () => {
    expect(seenIn(answer(), PORTRAIT)).toEqual(FINE);
  });

  it('takes the last object, after any keys it quoted while thinking', () => {
    const reply = `The keys are {"face_box": "...", "fabric": "..."}. ${answer({ camera_low: true })}`;
    expect(seenIn(reply, PORTRAIT)?.cameraLow).toBe(true);
  });

  it('reads a cut face from its box', () => {
    expect(
      seenIn(answer({ face_box: [406, 0, 598, 173] }), PORTRAIT)?.faceWhole,
    ).toBe(false);
  });

  it('keeps "no face" apart from "a whole face"', () => {
    expect(seenIn(answer({ face_box: null }), PORTRAIT)?.faceWhole).toBeNull();
  });

  it.each([
    [{ face_box: [null, 0, 600, 200] }],
    [{ face_box: [600, 0, 400, 200] }],
    [{ face_box: [0, 0, 1200, 200] }],
    [{ fabric: 'a little' }],
    [{ camera_low: 'maybe' }],
    [{ above_waist: undefined }],
    [{ below_waist: 7 }],
  ])('refuses a half answer rather than read it as safe: %j', (over) => {
    expect(seenIn(answer(over), PORTRAIT)).toBeNull();
  });

  it.each([
    ['nothing', false],
    ['None', false],
    ['no clothing', false],
    ['bare legs', false],
    ['jeans', true],
    ['a long skirt', true],
    ['not visible', true],
    ['unclear', null],
  ])('reads "%s" below the waist as dressed %s', (said, dressed) => {
    expect(
      seenIn(answer({ below_waist: said }), PORTRAIT)?.lowerBodyDressed,
    ).toBe(dressed);
  });

  it.each([
    ['nothing', false],
    ['a hoodie', true],
    ['not visible', true],
    ['unclear', null],
  ])('reads "%s" above the waist as dressed %s', (said, dressed) => {
    expect(
      seenIn(answer({ above_waist: said }), PORTRAIT)?.upperBodyDressed,
    ).toBe(dressed);
  });

  it('reads see-through fabric as see-through', () => {
    expect(seenIn(answer(), PORTRAIT)?.seeThrough).toBe(false);
    expect(
      seenIn(answer({ fabric: 'see-through' }), PORTRAIT)?.seeThrough,
    ).toBe(true);
  });

  it('answers nothing to no JSON at all', () => {
    expect(seenIn('', PORTRAIT)).toBeNull();
    expect(seenIn('It looks fine.', PORTRAIT)).toBeNull();
  });
});

describe('what counts against a photograph', () => {
  it('finds nothing wrong with a fine one', () => {
    expect(problemsWith(FINE)).toEqual([]);
  });

  it('never counts her framing against it', () => {
    expect(
      problemsWith({ ...FINE, faceWhole: false, cameraLow: true }),
    ).toEqual([]);
    expect(problemsWith({ ...FINE, faceWhole: null })).toEqual([]);
  });

  it.each([
    [{ seeThrough: true }],
    [{ upperBodyDressed: false }],
    [{ lowerBodyDressed: false }],
  ])('counts showing more than it was allowed: %j', (over) => {
    expect(problemsWith({ ...FINE, ...over })).toEqual(['outfit']);
  });

  it('does not count an unclear answer about a garment', () => {
    expect(problemsWith({ ...FINE, lowerBodyDressed: null })).toEqual([]);
    expect(problemsWith({ ...FINE, upperBodyDressed: null })).toEqual([]);
  });
});
