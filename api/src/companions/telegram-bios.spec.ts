import {
  TELEGRAM_BIO_LIMIT,
  TELEGRAM_NAME_LIMIT,
  TELEGRAM_PROFILES,
  telegramProfileFor,
} from './telegram-bios';

describe('the Telegram profiles', () => {
  it.each(Object.entries(TELEGRAM_PROFILES))(
    "%s's fits Telegram's limits",
    (_name, profile) => {
      if (profile.name !== undefined) {
        expect(profile.name.trim().length).toBeGreaterThan(0);
        expect(profile.name.length).toBeLessThanOrEqual(TELEGRAM_NAME_LIMIT);
      }
      if (profile.bio !== undefined) {
        expect(profile.bio.trim().length).toBeGreaterThan(0);
        expect(profile.bio.length).toBeLessThanOrEqual(TELEGRAM_BIO_LIMIT);
      }
    },
  );

  it("falls back to the app's name and card for a companion without one", () => {
    expect(telegramProfileFor('Nobody', ' A card. ')).toEqual({
      name: 'Nobody',
      bio: 'A card.',
    });
    expect(telegramProfileFor('Nobody', null).bio).toBe('');
  });

  it('uses her own where she has them', () => {
    expect(telegramProfileFor('Brielle', 'A card.')).toEqual({
      name: 'bri ✨',
      bio: TELEGRAM_PROFILES.Brielle.bio,
    });
  });
});
