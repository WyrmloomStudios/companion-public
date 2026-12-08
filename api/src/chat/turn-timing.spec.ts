import { slowest, TurnTimer } from './turn-timing';

function clock() {
  let t = 0;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

describe('TurnTimer', () => {
  it('charges each stage the time since the one before', () => {
    const c = clock();
    const timer = new TurnTimer(c.now);
    c.advance(300);
    timer.mark('wait');
    c.advance(1400);
    timer.mark('appraise');
    c.advance(400);
    timer.mark('prompt');
    expect(timer.breakdown()).toEqual({
      wait: 300,
      appraise: 1400,
      prompt: 400,
    });
  });

  it("takes the tools out of the model's time, since they run inside it", () => {
    const c = clock();
    const timer = new TurnTimer(c.now);
    timer.tool(600);
    timer.tool(300);
    c.advance(4000);
    timer.mark('model');
    expect(timer.breakdown()).toEqual({ model: 3100, tools: 900 });
  });

  it('records only the first thing shown', () => {
    const c = clock();
    const timer = new TurnTimer(c.now);
    c.advance(5200);
    timer.shown();
    c.advance(2700);
    timer.shown();
    timer.mark('deliver');
    expect(timer.summary()).toBe(
      'deliver 7.9s · first shown 5.2s · total 7.9s',
    );
  });

  it('reads as one line', () => {
    const c = clock();
    const timer = new TurnTimer(c.now);
    c.advance(1400);
    timer.mark('appraise');
    timer.tool(900);
    c.advance(4000);
    timer.mark('model');
    expect(timer.summary()).toBe(
      'appraise 1.4s · model 3.1s · tools 900ms (1) · total 5.4s',
    );
  });

  it('shows what a stage was made of, after it', () => {
    const c = clock();
    const timer = new TurnTimer(c.now);
    c.advance(1400);
    timer.mark('appraise');
    timer.detail('appraise', {
      sentiment: 300,
      appraiser: 1000,
      lock: 0,
      gate: 'llm',
    });
    expect(timer.summary()).toBe(
      'appraise 1.4s (sentiment 300ms · appraiser 1.0s · gate llm) · total 1.4s',
    );
  });
});

describe('slowest', () => {
  it('keeps the slowest few of parallel reads, slowest first', () => {
    expect(
      Object.entries(
        slowest({ concerns: 40, life: 280, people: 5, claims: 120 }, 2),
      ),
    ).toEqual([
      ['life', 280],
      ['claims', 120],
    ]);
    expect(slowest(undefined)).toEqual({});
  });
});
