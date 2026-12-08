import { buildProgressPrompt, toMovement } from './concern.progress';

describe('nothing happened', () => {
  it('takes no for an answer', () => {
    expect(toMovement({ kind: 'none' })).toBeNull();
    expect(toMovement({ kind: 'nothing' })).toBeNull();
    expect(toMovement(null)).toBeNull();
    expect(toMovement({})).toBeNull();
  });

  it('and a movement with nothing to say is not a movement', () => {
    expect(toMovement({ kind: 'progress', description: '' })).toBeNull();
    expect(toMovement({ kind: 'progress' })).toBeNull();
  });
});

describe('something happened', () => {
  it('takes a well-formed movement', () => {
    const moved = toMovement({
      kind: 'blocked',
      description: 'Priya came back and the headcount is frozen until April',
    });

    expect(moved?.kind).toBe('blocked');
    expect(moved?.description).toContain('headcount');
  });

  it('holds it to the same voice rule as a new concern', () => {
    expect(
      toMovement({
        kind: 'setback',
        description: 'her manager rejected the request again',
      }),
    ).toBeNull();

    expect(
      toMovement(
        { kind: 'setback', description: 'Ember heard back and it was a no' },
        'Ember',
      ),
    ).toBeNull();
  });

  it('does not let a model write an essay into a column', () => {
    expect(
      toMovement({
        kind: 'progress',
        description: `I ${'went on and '.repeat(40)}stopped`,
      }),
    ).toBeNull();
  });
});

describe('what it leaves the concern as', () => {
  const after = (kind: string, description = 'I heard back today') =>
    toMovement({ kind, description })?.statusAfter;

  it('follows from what happened, rather than being asked for', () => {
    expect(after('achieved')).toBe('achieved');
    expect(after('failed')).toBe('failed');
    expect(after('blocked')).toBe('blocked');
    expect(after('unblocked')).toBe('progressing');
    expect(after('progress')).toBe('progressing');
  });

  it('leaves a setback as it was', () => {
    expect(after('setback')).toBeNull();
    expect(after('deadline_near')).toBeNull();
  });
});

describe('the prompt', () => {
  const input = {
    companionName: 'Andrea',
    concern: 'getting my transfer signed off',
    status: 'blocked',
    obstacle: 'my manager keeps rescheduling',
    recentEvents: ['a meeting that finally happened', 'a long commute'],
  };

  it('gives it her days to answer from', () => {
    expect(buildProgressPrompt(input)).toContain(
      'a meeting that finally happened',
    );
  });

  it('makes "no" an easy answer', () => {
    const text = buildProgressPrompt(input);
    expect(text).toMatch(/most days the answer is no/i);
    expect(text).toMatch(/rather than inventing/i);
  });

  it('asks about one specific thing, with its obstacle', () => {
    const text = buildProgressPrompt(input);
    expect(text).toContain('getting my transfer signed off');
    expect(text).toContain('my manager keeps rescheduling');
  });

  it('demands her voice, and shows the failure it means', () => {
    expect(buildProgressPrompt(input)).toContain('never');
  });
});
