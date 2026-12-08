import {
  isTakingIt,
  takingIt,
  withHeldPhotos,
  withoutStandIns,
} from './held-photo.told';

describe('what she is told about photos she is taking', () => {
  it('adds nothing when there are none', () => {
    expect(withHeldPhotos('p', [])).toBe('p');
    expect(withHeldPhotos('p', [], { inGroup: true })).toBe('p');
  });

  it('says, in a room, that they are for the group and arrive there', () => {
    const block = withHeldPhotos('p', ['You are taking a photo of my desk.'], {
      inGroup: true,
    });

    expect(block).toContain('## Photos you are taking for this group chat');
    expect(block).toContain('- You are taking a photo of my desk.');
    expect(block).toContain('arrive here in the group');
  });

  it('is unchanged one-to-one', () => {
    const block = withHeldPhotos('p', ['x']);

    expect(block).toContain('## Photos you are taking\n- x');
    expect(block).not.toContain('group');
    expect(block).toContain('These are yours.');
  });
});

describe('what the tool said', () => {
  it('knows a photograph on its way, however long she chose to hold it', () => {
    expect(isTakingIt(takingIt('a selfie', 0))).toBe(true);
    expect(isTakingIt(takingIt('a selfie', 3))).toBe(true);
    expect(
      isTakingIt(
        'You are already taking a photo. One is enough -- say what you would say while it comes.',
      ),
    ).toBe(true);
  });

  it('does not mistake a refusal or anything else for one', () => {
    expect(isTakingIt('That is not something you can do here.')).toBe(false);
    expect(isTakingIt('You decided not to send the photo of x.')).toBe(false);
    expect(isTakingIt('384,400 km')).toBe(false);
  });
});

describe('a stand-in written for a picture', () => {
  it('is taken out, and the words close up', () => {
    expect(withoutStandIns('[photo] behold. the mug does half the work')).toBe(
      'behold. the mug does half the work',
    );
    expect(
      withoutStandIns(
        '[Photo: selfie with the coffee setup] here. note the mug, Sap.',
      ),
    ).toBe('here. note the mug, Sap.');
    expect(
      withoutStandIns(
        'Anyway, here. As promised. *Selfie: leaning against the kitchen counter*',
      ),
    ).toBe('Anyway, here. As promised.');
  });

  it('leaves a message with no stand-in exactly alone', () => {
    const plain = 'the mug is doing most of the work honestly\nday was fine';
    expect(withoutStandIns(plain)).toBe(plain);
    expect(withoutStandIns('[sic] she said that')).toBe('[sic] she said that');
  });
});
