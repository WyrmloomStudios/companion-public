import { forStrictProviders, withSystem } from './llm.service';

describe('forStrictProviders', () => {
  it('carries a late system instruction as a labelled user note, in place', () => {
    const out = forStrictProviders([
      { role: 'user', content: 'haha fair enough' },
      { role: 'assistant', content: 'right?' },
      { role: 'system', content: 'You are texting them first.' },
    ]);
    expect(out.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(out[2].content).toBe(
      '[A note for you, not something they said: You are texting them first.]',
    );
  });

  it('drops empty messages, which GLM rejects', () => {
    const out = forStrictProviders([
      { role: 'user', content: 'look at this' },
      { role: 'assistant', content: '' },
      { role: 'assistant', content: '   ' },
      { role: 'user', content: 'well?' },
    ]);
    expect(out).toEqual([
      { role: 'user', content: 'look at this' },
      { role: 'user', content: 'well?' },
    ]);
  });

  it('leaves an ordinary conversation exactly as it was', () => {
    const conversation = [
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'hey' },
    ];
    expect(forStrictProviders(conversation)).toEqual(conversation);
  });
});

describe('withSystem', () => {
  it('sends a lone system prompt as the user turn', () => {
    expect(withSystem('Write one concern.', [])).toEqual([
      { role: 'user', content: 'Write one concern.' },
    ]);
  });

  it('keeps the system prompt first when there are turns', () => {
    expect(withSystem('Be Sap.', [{ role: 'user', content: 'hi' }])).toEqual([
      { role: 'system', content: 'Be Sap.' },
      { role: 'user', content: 'hi' },
    ]);
  });

  it('drops an empty system prompt rather than sending it', () => {
    expect(withSystem('', [{ role: 'user', content: 'hi' }])).toEqual([
      { role: 'user', content: 'hi' },
    ]);
  });

  it('counts only turns that survive, so empty ones do not hide the gap', () => {
    expect(withSystem('Task.', [{ role: 'user', content: '  ' }])).toEqual([
      { role: 'user', content: 'Task.' },
    ]);
  });
});
