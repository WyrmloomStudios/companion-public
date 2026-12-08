import { readStaleness, Said } from './staleness';

const exchange = (...lines: string[]): Said[] =>
  lines.map((content, i) => ({
    role: i % 2 === 0 ? 'user' : 'assistant',
    content,
  }));

const said = (...lines: [string, string][]): Said[] =>
  lines.map(([role, content]) => ({ role, content }));

describe('a conversation that has run out', () => {
  it('reads as stale when they are short, unasked and circling', () => {
    const got = readStaleness(
      exchange(
        'the car again',
        'yeah the car',
        'car is annoying',
        'yeah annoying',
        'the car',
        'yeah',
      ),
    );

    expect(got.stale).toBe(true);
    expect(got.why).toContain('circles');
  });

  it('reads as stale when there is nothing left in it at all', () => {
    const got = readStaleness(
      exchange('yeah', 'haha true', 'yeah same', 'honestly same', 'yeah', 'ok'),
    );

    expect(got.stale).toBe(true);
    expect(got.why).toContain('nothing being said');
  });

  it('reads as stale when they go flat and she is carrying all of it', () => {
    const got = readStaleness(
      said(
        ['user', 'hey'],
        ['assistant', "hey you. what's up, it's late for you to be texting me"],
        ['user', 'yeah'],
        [
          'assistant',
          'just "yeah"? okay mysterious. I am half asleep editing a video, give me something to work with here',
        ],
        ['user', 'ok'],
        [
          'assistant',
          "okay either something's wrong or you're the world's worst texter right now. which is it?",
        ],
        ['user', 'yeah'],
        [
          'assistant',
          "that's three yeahs. I'm officially worried and also slightly losing my mind",
        ],
      ),
    );

    expect(got.stale).toBe(true);
  });
});

describe('what it refuses to call stale', () => {
  it('not when they asked something', () => {
    const got = readStaleness(
      exchange('yeah', 'ok', 'yep', 'yeah', 'you around later?', 'ok'),
    );

    expect(got.stale).toBe(false);
    expect(got.why).toContain('asked');
  });

  it('is not rescued by her asking, however hard she tries', () => {
    const got = readStaleness(
      said(
        ['user', 'yeah'],
        ['assistant', 'you ok? what is going on with you tonight'],
        ['user', 'ok'],
        ['assistant', 'seriously though, which is it'],
        ['user', 'yeah'],
        ['assistant', 'right'],
      ),
    );

    expect(got.stale).toBe(true);
  });

  it('not when one of their messages carried some weight', () => {
    const got = readStaleness(
      exchange(
        'yeah',
        'ok',
        'yep',
        'yeah',
        'my sister finally told my mother about the house and it went about as well as you would expect',
        'ok',
      ),
    );

    expect(got.stale).toBe(false);
    expect(got.why).toContain('still saying something');
  });

  it('is not rescued by her saying something at length', () => {
    const got = readStaleness(
      said(
        ['user', 'yeah'],
        ['assistant', 'ok'],
        ['user', 'yep'],
        [
          'assistant',
          'my sister finally told my mother about the house and it went about as well as you would expect',
        ],
        ['user', 'yeah'],
        ['assistant', 'ok'],
      ),
    );

    expect(got.stale).toBe(true);
  });

  it('not when they brought something new up', () => {
    const got = readStaleness(
      exchange('yeah', 'ok', 'yep', 'yeah', 'oh the dentist rang', 'ok'),
    );

    expect(got.stale).toBe(false);
    expect(got.why).toContain('something new');
  });

  it.each([0, 1, 3, 5])('not on %i messages', (n) => {
    const got = readStaleness(
      exchange(...Array.from({ length: n }, () => 'yeah')),
    );

    expect(got.stale).toBe(false);
    expect(got.why).toContain('not enough');
  });

  it.each(['user', 'assistant'])('not when only %s has spoken', (role) => {
    const got = readStaleness(
      Array.from({ length: 6 }, () => ({ role, content: 'yeah' })),
    );

    expect(got.stale).toBe(false);
    expect(got.why).toContain('not enough');
  });

  it('not when barely any of it is theirs', () => {
    const got = readStaleness(
      said(
        ['user', 'yeah'],
        ['assistant', 'ok'],
        ['assistant', 'mm'],
        ['assistant', 'sure'],
        ['user', 'yeah'],
        ['assistant', 'ok'],
      ),
    );

    expect(got.stale).toBe(false);
    expect(got.why).toContain('not enough');
  });

  it('not when they answered the yes-or-no thing she asked', () => {
    const got = readStaleness(
      said(
        ['assistant', 'you ok?'],
        ['user', 'yeah'],
        ['assistant', 'did you eat?'],
        ['user', 'yeah'],
        ['assistant', 'do you want me to stay with you?'],
        ['user', 'yes'],
      ),
    );

    expect(got.stale).toBe(false);
    expect(got.why).toContain('answered');
  });

  it('not when they answered a question she never punctuated', () => {
    const got = readStaleness(
      said(
        ['assistant', 'you ok?'],
        ['user', 'yeah'],
        ['assistant', 'did you eat?'],
        ['user', 'yeah'],
        ['assistant', 'want me to stay'],
        ['user', 'yes'],
      ),
    );

    expect(got.stale).toBe(false);
  });

  it('has no way to be fooled by a long gap, because it cannot see one', () => {
    const alive = exchange(
      'yeah',
      'ok',
      'yep',
      'yeah',
      'anyway did you sort the car out?',
      'ok',
    );

    expect(readStaleness(alive).stale).toBe(false);
  });
});

describe('turns, not messages', () => {
  it('reads her two-bubble burst as one turn', () => {
    const got = readStaleness(
      said(
        ['user', 'yeah'],
        ['assistant', 'ok so'],
        ['assistant', 'anyway'],
        ['user', 'ok'],
        ['assistant', 'right'],
        ['assistant', 'hm'],
        ['user', 'yeah'],
        ['assistant', 'lol'],
        ['assistant', 'ok'],
      ),
    );

    expect(got.stale).toBe(true);
  });

  it('reads their burst as one turn too', () => {
    const got = readStaleness(
      said(
        ['assistant', 'how was it'],
        ['user', 'fine'],
        ['user', 'tired'],
        ['user', 'bed soon'],
        ['assistant', 'ok'],
        ['user', 'yeah'],
      ),
    );

    expect(got.stale).toBe(false);
    expect(got.why).toContain('not enough');
  });
});

describe('what answering does not excuse', () => {
  it('is stale when the last thing she asked got a non-answer', () => {
    const got = readStaleness(
      said(
        ['assistant', 'you ok?'],
        ['user', 'yeah'],
        ['assistant', 'did you eat?'],
        ['user', 'yeah'],
        ['assistant', 'what did you end up doing today?'],
        ['user', 'yeah'],
      ),
    );

    expect(got.stale).toBe(true);
  });

  it('is stale when her question wanted more than a monosyllable', () => {
    const got = readStaleness(
      said(
        ['assistant', 'how was the shift'],
        ['user', 'ok'],
        ['assistant', 'what happened with the rota in the end'],
        ['user', 'yeah'],
        ['assistant', 'which is it then'],
        ['user', 'yeah'],
      ),
    );

    expect(got.stale).toBe(true);
  });

  it('is stale when she carries it and they only grunt', () => {
    const got = readStaleness(
      said(
        ['assistant', 'the shop was insane today, three people called out'],
        ['user', 'mm'],
        ['assistant', 'i basically ran the whole floor on my own'],
        ['user', 'yeah'],
        ['assistant', 'anyway my feet are destroyed'],
        ['user', 'ok'],
      ),
    );

    expect(got.stale).toBe(true);
  });
});

describe('the window', () => {
  it('reads the end of the conversation, not the start', () => {
    const livelyThenDead = exchange(
      'so what did she actually say about the lease',
      'that she would think about it, which means no',
      'yeah',
      'ok',
      'yep',
      'yeah',
      'ok',
      'yeah',
    );

    expect(readStaleness(livelyThenDead).stale).toBe(true);
  });
});

describe('it keeps saying yes while they stay flat', () => {
  const dead = ['yeah', 'ok', 'yep', 'yeah', 'ok', 'yeah'];
  const steer = {
    role: 'assistant',
    content: 'did the pier ever reopen after that storm, i keep meaning to ask',
  };

  it('is stale, so she may raise something', () => {
    expect(readStaleness(exchange(...dead)).stale).toBe(true);
  });

  it('is still stale after she raised something and they said nothing', () => {
    const after = readStaleness([
      ...exchange(...dead),
      steer,
      { role: 'user', content: 'yeah' },
    ]);

    expect(after.stale).toBe(true);
  });

  it('stops being stale when they take it up', () => {
    const after = readStaleness([
      ...exchange(...dead),
      steer,
      {
        role: 'user',
        content: 'oh the pier, they rebuilt the far end over the summer',
      },
    ]);

    expect(after.stale).toBe(false);
  });
});
