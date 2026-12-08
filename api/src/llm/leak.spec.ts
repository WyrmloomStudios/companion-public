import { leaksToolCall } from './llm.service';

describe('leaksToolCall', () => {
  const offered = new Set(['look_up_for_my_life', 'settle_life_detail']);

  it('spots a tool name or tool-call markup in reply text', () => {
    expect(leaksToolCall('look_up_for_my_lifeisktsearch ...', offered)).toBe(
      true,
    );
    expect(leaksToolCall('<tool_call>{"name":"x"}', offered)).toBe(true);
    expect(leaksToolCall('<|observation|> results', offered)).toBe(true);
  });

  it('leaves an ordinary message alone', () => {
    expect(
      leaksToolCall('lmao i work at urban outfitters on the mall', offered),
    ).toBe(false);
    expect(leaksToolCall('', offered)).toBe(false);
  });
});

describe('describeError', () => {
  it('includes the reason a wrapped database error carries', () => {
    const { describeError } = jest.requireActual('./llm.service');
    const err = new Error('Failed query: insert into "companion_life_changes"');
    (err as any).cause = new Error(
      'invalid input value for enum life_change_source: "filled"',
    );
    expect(describeError(err)).toBe(
      'Failed query: insert into "companion_life_changes" -- invalid input value for enum life_change_source: "filled"',
    );
    expect(describeError(new Error('plain'))).toBe('plain');
  });
});
