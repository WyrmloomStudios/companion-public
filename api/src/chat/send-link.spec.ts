import { buildSendLinkTool, toLinkRequest } from './send-link.tool';
import { SAY_WHAT_YOU_ARE_AFTER } from './send-link.told';

describe('what the tool offers', () => {
  it('takes what to look for, what kind of thing it is, and why', () => {
    const tool = buildSendLinkTool();
    expect(
      Object.keys(
        (tool.function.parameters as { properties: Record<string, unknown> })
          .properties,
      ),
    ).toEqual(['looking_for', 'kind', 'why']);
  });

  it('is written to be declined', () => {
    const { description } = buildSendLinkTool().function;
    expect(description).toMatch(/Most replies are not a link/);
    expect(description).toMatch(/never the address/);
  });
});

describe('reading the call into a search', () => {
  it('is the words, the kind and the why, cleaned for a search engine', () => {
    expect(
      toLinkRequest({
        looking_for: 'live version of "weightless" (2012)!!',
        kind: 'song',
        why: 'They said the week had been loud.',
      }),
    ).toEqual({
      query: {
        query: 'live version of weightless 2012',
        kind: 'song',
        because: 'They said the week had been loud.',
      },
    });
  });

  it('keeps the marks a title can carry', () => {
    expect(
      toLinkRequest({
        looking_for: 'best R&B of 2012, that C++ talk; "Mr. Blue Sky"',
      }),
    ).toMatchObject({
      query: { query: 'best R&B of 2012 that C++ talk Mr. Blue Sky' },
    });
  });

  it('defaults a missing kind and a missing why, and bounds the words', () => {
    const asked = toLinkRequest({ looking_for: 'x'.repeat(300), kind: 'nope' });
    expect('query' in asked && asked.query.kind).toBe('other');
    expect('query' in asked && asked.query.query).toHaveLength(120);
    expect('query' in asked && asked.query.because).toHaveLength(120);
  });

  it('refuses a call with nothing to look for', () => {
    expect(toLinkRequest({ looking_for: '!!!' })).toEqual({
      refused: SAY_WHAT_YOU_ARE_AFTER,
    });
    expect(toLinkRequest({})).toEqual({ refused: SAY_WHAT_YOU_ARE_AFTER });
  });
});
