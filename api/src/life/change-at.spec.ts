import { changeAt, Life } from './life';

const NOW = new Date('2026-10-05T00:00:00Z');
const minutesAgo = (n: number) => new Date(NOW.getTime() - n * 60_000);

const lifeWith = (...ats: Date[]): Life => ({
  version: ats.length,
  facts: [],
  applied: ats.map((at, i) => ({
    id: `c${i}`,
    key: `k${i}`,
    at,
    source: 'arc',
  })),
});

describe('changeAt', () => {
  it('records when it happened, not when it was processed', () => {
    expect(changeAt(minutesAgo(10), lifeWith(), NOW)).toEqual(minutesAgo(10));
  });

  it('is now when nothing says otherwise', () => {
    expect(changeAt(undefined, lifeWith(), NOW)).toEqual(NOW);
    expect(changeAt(null, lifeWith(), NOW)).toEqual(NOW);
  });

  it('never goes before the latest change already in her life', () => {
    expect(changeAt(minutesAgo(10), lifeWith(minutesAgo(5)), NOW)).toEqual(
      minutesAgo(5),
    );
  });

  it('never goes into the future', () => {
    expect(changeAt(new Date(NOW.getTime() + 60_000), lifeWith(), NOW)).toEqual(
      NOW,
    );
  });
});
