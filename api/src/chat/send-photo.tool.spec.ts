import { photoWhat } from './send-photo.tool';
import { couldPhotograph } from '../images/plausible-photo';

describe('what the picture is of, when she did not say', () => {
  it('keeps what she said', () => {
    expect(photoWhat({ what: '  my dog  ', subject: 'scene' })).toBe('my dog');
  });

  it('is a photo of her when it is of her', () => {
    const what = photoWhat({ framing: 'mirror pic, phone up, half a smile' });
    expect(what).toBe('a photo of me');

    expect(couldPhotograph(what, {})).toMatchObject({ kind: 'self' });
  });

  it('is where it is, for a picture of something else', () => {
    expect(
      photoWhat({ subject: 'scene', setting: 'my kitchen', framing: 'x' }),
    ).toBe('my kitchen');
  });

  it('is the first clause of how it looks, failing that', () => {
    expect(
      photoWhat({
        subject: 'scene',
        framing: 'my coffee on the counter, steam rising, morning light',
      }),
    ).toBe('my coffee on the counter');
  });

  it('is nothing when she said nothing about a picture of something else', () => {
    expect(photoWhat({ subject: 'scene' })).toBe('');
  });
});
