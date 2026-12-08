import {
  MAX_BURST_MS,
  MAX_TYPING_MS,
  splitIntoBurst,
  typingTime,
} from './burst';
import { seededRandom, TextingStyle, TypingState } from './texting';

const chatty: TextingStyle = {
  clumsiness: 0.5,
  informality: 0.9,
  deliberateness: 0.2,
};
const measured: TextingStyle = {
  clumsiness: 0.2,
  informality: 0.3,
  deliberateness: 0.8,
};

const animated: TypingState = {
  energy: 90,
  intensity: 70,
  drowsiness: 0,
  seriousness: 0,
};
const serious: TypingState = {
  energy: 60,
  intensity: 60,
  drowsiness: 0,
  seriousness: 1,
};

const alwaysSplit = () => 0;

const long =
  "I don't know. That whole thing sounds exhausting honestly. Are you doing okay?";

describe('splitting', () => {
  it('sends a short message as one', () => {
    expect(splitIntoBurst('yeah', chatty, animated, alwaysSplit)).toHaveLength(
      1,
    );
  });

  it('breaks a longer one up for somebody who texts that way', () => {
    expect(
      splitIntoBurst(long, chatty, animated, alwaysSplit).length,
    ).toBeGreaterThan(1);
  });

  it('splits far less often when she is making a point', () => {
    const splitRate = (style: TextingStyle, state: TypingState) => {
      let split = 0;
      for (let i = 0; i < 400; i += 1) {
        if (
          splitIntoBurst(long, style, state, seededRandom(`r${i}`)).length > 1
        )
          split += 1;
      }
      return split / 400;
    };

    expect(splitRate(measured, serious)).toBeLessThan(
      splitRate(chatty, animated) / 2,
    );
  });

  it('loses nothing and invents nothing', () => {
    const burst = splitIntoBurst(long, chatty, animated, alwaysSplit);
    const rejoined = burst.map((m) => m.text).join(' ');

    expect(rejoined.replace(/\s+/g, ' ')).toBe(long.replace(/\s+/g, ' '));
  });

  it('keeps the order', () => {
    const burst = splitIntoBurst(long, chatty, animated, alwaysSplit);
    expect(burst[0].text).toContain("I don't know");
    expect(burst[burst.length - 1].text).toContain('okay');
  });

  it('actually sends three when she is sending three', () => {
    const four =
      'Wait I forgot to tell you. The thing at work happened again. ' +
      'It was so much worse this time. Anyway how are you?';

    expect(splitIntoBurst(four, chatty, animated, alwaysSplit)).toHaveLength(3);
  });

  it('does not strand the last sentence on its own', () => {
    const seven = Array.from(
      { length: 7 },
      (_unused, i) => `This is sentence number ${i} and it runs on a bit.`,
    ).join(' ');

    const lengths = splitIntoBurst(seven, chatty, animated, alwaysSplit).map(
      (m) => m.text.split(/(?<=[.!?])\s+/).length,
    );

    expect(Math.max(...lengths) - Math.min(...lengths)).toBeLessThanOrEqual(1);
  });

  it('still sends one whole thought sometimes, however chatty she is', () => {
    const single = Array.from({ length: 300 }, (_unused, i) =>
      splitIntoBurst(long, chatty, animated, seededRandom(`sat${i}`)),
    ).filter((burst) => burst.length === 1);

    expect(single.length).toBeGreaterThan(0);
  });

  it('never stops responding to her mood', () => {
    const rate = (state: TypingState) =>
      Array.from({ length: 300 }, (_unused, i) =>
        splitIntoBurst(long, chatty, state, seededRandom(`m${i}`)),
      ).filter((burst) => burst.length > 1).length;

    const flat: TypingState = { ...animated, seriousness: 1 };
    expect(rate(animated)).toBeGreaterThan(rate(flat));
  });

  it('returns nothing for nothing', () => {
    expect(splitIntoBurst('', chatty, animated, alwaysSplit)).toEqual([]);
    expect(splitIntoBurst('   ', chatty, animated, alwaysSplit)).toEqual([]);
  });
});

describe('what it must not send', () => {
  it('does not send a title as a message', () => {
    const titled =
      'I just met Dr. Morgan and she was lovely about the whole thing. ' +
      'Anyway I should get some sleep now.';

    for (const message of splitIntoBurst(
      titled,
      chatty,
      animated,
      alwaysSplit,
    )) {
      expect(message.text.trim()).not.toMatch(/\bdr\.$/i);
    }
  });

  it('does not strand a short opening fragment', () => {
    const opener =
      'Oh wait. I forgot to tell you about the thing at work yesterday.';

    const [first] = splitIntoBurst(opener, chatty, animated, alwaysSplit);
    expect(first.text.trim().length).toBeGreaterThanOrEqual(12);
  });

  it('never leaves a fragment that cannot stand on its own', () => {
    const awkward = 'I think we should probably just stay in. Ok.';
    for (const message of splitIntoBurst(
      awkward,
      chatty,
      animated,
      alwaysSplit,
    )) {
      expect(message.text.trim().length).toBeGreaterThan(2);
    }
  });
});

describe('timing', () => {
  it('shows the first one immediately', () => {
    const burst = splitIntoBurst(long, chatty, animated, alwaysSplit);
    expect(burst[0].typingMs).toBe(0);
  });

  it('makes them wait for the rest', () => {
    const burst = splitIntoBurst(long, chatty, animated, alwaysSplit);
    for (const message of burst.slice(1)) {
      expect(message.typingMs).toBeGreaterThan(300);
    }
  });

  const rambling = Array.from(
    { length: 12 },
    (_unused, i) => `This is sentence number ${i} and it goes on for a while.`,
  ).join(' ');

  it('never holds the turn open longer than the cap', () => {
    const total = splitIntoBurst(rambling, chatty, animated, alwaysSplit)
      .map((m) => m.typingMs)
      .reduce((a, b) => a + b, 0);

    expect(total).toBeLessThanOrEqual(MAX_BURST_MS);
  });

  it('has a cap that can actually be reached', () => {
    const messages = splitIntoBurst(rambling, chatty, animated, alwaysSplit);
    const uncapped = messages
      .slice(1)
      .map(() => MAX_TYPING_MS)
      .reduce((a, b) => a + b, 0);

    expect(uncapped).toBeGreaterThan(MAX_BURST_MS);
  });

  it('types one message faster when animated than when just woken', () => {
    const drowsy: TypingState = { ...animated, energy: 20, drowsiness: 1 };
    const line = 'that whole thing sounds exhausting honestly';

    expect(typingTime(line, animated)).toBeLessThan(typingTime(line, drowsy));
  });

  it('takes longer over a longer message', () => {
    expect(
      typingTime('a much longer message than the other one', animated),
    ).toBeGreaterThan(typingTime('ok sure', animated));
  });
});

describe('determinism', () => {
  it('splits the same way twice from the same seed', () => {
    const a = splitIntoBurst(long, chatty, animated, seededRandom('s'));
    const b = splitIntoBurst(long, chatty, animated, seededRandom('s'));
    expect(a).toEqual(b);
  });
});

describe('the breaks she wrote', () => {
  const neverSplit = () => 0.99;

  it('keeps a line break inside one message rather than folding it into a space', () => {
    const two =
      'Someone posted a photo of the bin like it was evidence at trial lmao\nAnd here is my favorite part';

    const [only, ...rest] = splitIntoBurst(two, measured, serious, neverSplit);

    expect(rest).toEqual([]);
    expect(only.text).toBe(two);
  });

  it('cuts where she broke the line when that is how many messages she sends', () => {
    const first =
      'Hern is a whole other situation. He owes me for books since July. Charming about it too, which works on everyone but me.';
    const second = 'And look at you two, running a selfie exchange rate now.';

    const burst = splitIntoBurst(
      `${first}\n${second}`,
      measured,
      animated,
      alwaysSplit,
    );

    expect(burst.map((m) => m.text)).toEqual([first, second]);
  });

  it('still shares the sentences out when her breaks do not match the count', () => {
    const first =
      'Wait I forgot to tell you. The thing at work happened again. It was so much worse this time.';
    const second = 'Anyway how are you doing today?';

    const burst = splitIntoBurst(
      `${first}\n${second}`,
      chatty,
      animated,
      alwaysSplit,
    );

    expect(burst).toHaveLength(3);
    expect(
      burst
        .map((m) => m.text)
        .join(' ')
        .replace(/\s+/g, ' '),
    ).toBe(`${first} ${second}`);
  });

  it('keeps a plain sentence end as a space', () => {
    const burst = splitIntoBurst(long, measured, serious, neverSplit);

    expect(burst).toHaveLength(1);
    expect(burst[0].text).toBe(long);
  });
});

describe('the breaks she wrote, at the edges', () => {
  it('keeps a break after an abbreviation as a break', () => {
    const first = 'Brought bread, milk, eggs, etc.';
    const second = 'Dani, how was your weekend in the end?';

    const burst = splitIntoBurst(
      `${first}\n${second}`,
      measured,
      animated,
      alwaysSplit,
    );

    expect(burst.map((m) => m.text)).toEqual([first, second]);
  });

  it('shares the sentences out when her break would leave an orphan', () => {
    const three =
      'This is sentence number one and it runs on. This is sentence number two and it runs on. This is sentence number three and it runs on.';

    const burst = splitIntoBurst(
      `${three}\nNope.`,
      measured,
      animated,
      alwaysSplit,
    );

    expect(burst).toHaveLength(2);
  });
});
