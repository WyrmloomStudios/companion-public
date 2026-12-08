import { breaksHardLimits, HardLimits } from './hard-limits';

const none: HardLimits = {
  canDie: false,
  canBeImprisoned: false,
  canRelocate: false,
  canGetPregnant: false,
  customLimits: ['casino'],
};
const arc = (title: string, description = '') => ({ title, description });

describe('breaksHardLimits', () => {
  it.each([
    ['dies', arc('A bad night', 'You nearly die. Then you dies.')],
    ['jail', arc('Trouble', 'You get arrested after the protest.')],
    ['relocating', arc('A fresh start', 'You are relocating for the job.')],
    ['moving to a named place', arc('Moving to Portland')],
    ['moving away', arc('Leaving', 'You are moving out of the city.')],
    ['pregnancy', arc('News', 'You find out you are pregnant.')],
    ['a custom limit', arc('Big win', 'A night at the casino goes well.')],
  ])('blocks %s', (_label, a) => {
    expect(breaksHardLimits(a, none)).toBe(true);
  });

  it.each([
    ['studies', arc('Night classes', 'Your studies are taking every evening.')],
    ['leaving work early', arc('Long week', 'You keep leaving work early.')],
    ['moving furniture', arc('New flat', 'You are moving to the bigger room.')],
    [
      'a word containing the custom limit',
      arc('Casinos?', 'no, casinoesque lights'),
    ],
  ])('lets ordinary life through: %s', (_label, a) => {
    expect(breaksHardLimits(a, none)).toBe(false);
  });

  it('reads the title, not only the description', () => {
    expect(
      breaksHardLimits(arc('Moving to Austin', 'It is a big change.'), none),
    ).toBe(true);
  });

  it('allows everything a companion allows', () => {
    expect(
      breaksHardLimits(arc('Moving to Austin', 'You relocate.'), {
        ...none,
        canRelocate: true,
      }),
    ).toBe(false);
  });
});
