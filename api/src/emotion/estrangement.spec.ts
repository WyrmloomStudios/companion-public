import { DEFAULT_EMOTION_CONFIG, initialState } from './emotion.engine';
import { describeEstrangement, estrangement } from './estrangement';

const base = initialState(DEFAULT_EMOTION_CONFIG);

const abused = {
  ...base,
  warmth: 0,
  guard: 100,
  playfulness: 0,
  frustration: 95,
  valence: 0,
  trustScore: 0,
  closeness: 0,
  interactionCount: 21,
};

describe('estrangement', () => {
  it('is nothing for an ordinary relationship', () => {
    expect(estrangement({ ...base, interactionCount: 50 }).level).toBe(0);
  });

  it('is nothing for someone she likes, however long they have known each other', () => {
    expect(
      estrangement({
        ...base,
        interactionCount: 200,
        trustScore: 0.9,
        warmth: 85,
        guard: 10,
      }).level,
    ).toBe(0);
  });

  it('cannot be reached by one terrible first message', () => {
    expect(
      estrangement({
        ...abused,
        interactionCount: 2,
      }).level,
    ).toBe(0);
  });

  it('cannot be reached by one furious exchange either', () => {
    expect(
      estrangement({
        ...base,
        interactionCount: 4,
        trustScore: 0.31,
        warmth: 40,
        guard: 51,
        frustration: 48,
      }).level,
    ).toBe(0);
  });

  it('is complete after sustained contempt', () => {
    const done = estrangement(abused);
    expect(done.level).toBeCloseTo(1, 2);
    expect(done.spent).toBe(true);
  });

  it('survives the night, which is the entire point', () => {
    const morning = {
      ...abused,
      frustration: 15,
      guard: 30,
      warmth: 48,
      valence: 55,
    };

    expect(estrangement(morning).spent).toBe(true);
  });

  it('comes back when trust does, and not before', () => {
    expect(estrangement({ ...abused, trustScore: 0.1 }).level).toBeGreaterThan(
      0,
    );
    expect(estrangement({ ...abused, trustScore: 0.3 }).level).toBe(0);
  });

  it('reads somebody still cold as further along than somebody who has thawed', () => {
    const cold = estrangement(abused).level;
    const thawed = estrangement({ ...abused, guard: 20, warmth: 60 }).level;

    expect(cold).toBeGreaterThan(thawed);
    expect(thawed).toBeGreaterThan(0);
  });
});

describe('describeEstrangement', () => {
  it('says nothing at all when there is nothing to say', () => {
    expect(describeEstrangement(0)).toEqual([]);
    expect(describeEstrangement(0.2)).toEqual([]);
  });

  it('gives her permission to stop before it gives her a verdict', () => {
    const partial = describeEstrangement(0.5).join(' ');
    expect(partial).toContain('not one bad moment');
    expect(partial).toContain('do not owe them warmth you do not feel');
    expect(partial).not.toContain('You are done with this person');
  });

  it('tells her she is finished, and that she owes them nothing', () => {
    const spent = describeEstrangement(1).join(' ');
    expect(spent).toContain('You are done with this person');
    expect(spent).toContain('You owe them nothing');
    expect(spent).toContain('Do not perform civility you do not feel');
  });
});
