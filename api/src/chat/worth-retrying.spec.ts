import { worthRetrying } from './worth-retrying';

describe('failures worth another attempt', () => {
  it('recognises a provider that is busy or briefly down', () => {
    for (const status of [429, 500, 502, 503, 504]) {
      expect(worthRetrying(Object.assign(new Error('x'), { status }))).toBe(
        true,
      );
    }
  });

  it('recognises a timeout, which carries no status at all', () => {
    expect(worthRetrying(new Error('Request timed out.'))).toBe(true);
  });

  it('recognises this codebase own parallel-limit wait', () => {
    expect(
      worthRetrying(new Error('Parallel limit hit with a slot free locally')),
    ).toBe(true);
  });

  it('looks inside an aggregate rather than at its wrapper', () => {
    const wrapped = new AggregateError(
      [new Error('ECONNRESET')],
      'Failed to store 1/2 memory writes',
    );

    expect(worthRetrying(wrapped)).toBe(true);
  });
});

describe('failures that are ours', () => {
  it('does not offer retry for a bug', () => {
    expect(worthRetrying(new TypeError('facts.filter is not a function'))).toBe(
      false,
    );
  });

  it('does not offer retry for a request that was simply wrong', () => {
    for (const status of [400, 401, 403, 404, 422]) {
      expect(worthRetrying(Object.assign(new Error('x'), { status }))).toBe(
        false,
      );
    }
  });

  it('survives whatever a catch block actually receives', () => {
    for (const bad of [null, undefined, '', 'a string', 42, {}]) {
      expect(() => worthRetrying(bad)).not.toThrow();
    }
  });

  it('says no to an aggregate of real bugs', () => {
    expect(
      worthRetrying(new AggregateError([new TypeError('bad')], 'two failed')),
    ).toBe(false);
  });
});

describe('the failures this was actually missing', () => {
  it('reads the cause when the message is useless', () => {
    const wrapped = new Error('Connection error.');
    (wrapped as { cause?: unknown }).cause = new Error('ECONNRESET');

    expect(worthRetrying(wrapped)).toBe(true);
  });

  it('reads through undici fetch failures', () => {
    const fetchFailed = new TypeError('fetch failed');
    (fetchFailed as { cause?: unknown }).cause = new Error('ECONNREFUSED');

    expect(worthRetrying(fetchFailed)).toBe(true);
  });

  it('lets a permanent status win over words in the message', () => {
    const unauthorised = Object.assign(new Error('network error'), {
      status: 401,
    });

    expect(worthRetrying(unauthorised)).toBe(false);
  });

  it('does not read a bug as transient because of a word in it', () => {
    expect(worthRetrying(new TypeError('network is not a function'))).toBe(
      false,
    );
  });

  it('refuses an aggregate that contains a real bug', () => {
    const mixed = new AggregateError(
      [new Error('ECONNRESET'), new TypeError('x.map is not a function')],
      'Failed to store 2/2 memory writes',
    );

    expect(worthRetrying(mixed)).toBe(false);
  });

  it('does not loop on an error that causes itself', () => {
    const circular = new Error('Connection error.');
    (circular as { cause?: unknown }).cause = circular;

    expect(() => worthRetrying(circular)).not.toThrow();
  });
});
