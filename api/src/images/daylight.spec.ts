import { UNPROMPTED_CAMERA, lightAtHour } from './daylight';

describe('lightAtHour', () => {
  it('names the time of day', () => {
    expect(lightAtHour(9)).toMatch(/morning/i);
    expect(lightAtHour(13)).toMatch(/midday/i);
    expect(lightAtHour(17)).toMatch(/afternoon/i);
    expect(lightAtHour(20)).toMatch(/evening/i);
    expect(lightAtHour(2)).toMatch(/night/i);
  });

  it('claims nothing about angle, colour, weather or where she is', () => {
    for (let hour = 0; hour < 24; hour++) {
      const light = lightAtHour(hour);

      expect(light).not.toMatch(
        /angle|shallow|overhead|level|cold|warm|orange|blue|golden/i,
      );
      expect(light).not.toMatch(/overcast|cloud|sunny|clear|bright|shadow/i);
      expect(light).not.toMatch(/window|lamp|room|indoors|outdoors/i);
    }
  });

  it('wraps rather than clamps, because a timezone hands back both', () => {
    expect(lightAtHour(24)).toBe(lightAtHour(0));
    expect(lightAtHour(-1)).toBe(lightAtHour(23));
  });

  it('says nothing at all when the hour is unusable', () => {
    expect(lightAtHour(Number.NaN)).toBe('');
    expect(lightAtHour(Number.POSITIVE_INFINITY)).toBe('');
  });
});

describe('UNPROMPTED_CAMERA', () => {
  it('describes where the camera is rather than naming a shot type', () => {
    expect(UNPROMPTED_CAMERA).toMatch(/one-handed|off level/i);
    expect(UNPROMPTED_CAMERA).not.toMatch(
      /close-up|waist-up|full-body|headshot|portrait mode/i,
    );
  });
});
