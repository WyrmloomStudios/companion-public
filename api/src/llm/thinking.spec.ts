import { cleanReply, looksLikeThinking } from './llm.service';

const DELIBERATION = `1.  **Analyze the input:** he is asserting himself.
    *   "is that so"
    *   "you feeling brave tonight or just stupid"
    *Let's combine amusement with a warning.*
8.  **Final Selection:**
    "try it and i'll put you in your place before we even leave the house."
    *Alternative:*
    "bold of you to assume you have a choice."`;

describe('the model thinking out loud', () => {
  it('recognises a deliberation in the reply slot', () => {
    expect(looksLikeThinking(DELIBERATION)).toBe(true);
  });

  it('leaves an ordinary reply alone', () => {
    for (const reply of [
      'later, dont work too hard',
      'you feeling brave tonight or just stupid',
      'ha. maybe',
      'i cant tonight. im shattered and ive got an early start',
    ]) {
      expect(looksLikeThinking(reply)).toBe(false);
    }
  });

  it('leaves a long, expressive reply alone', () => {
    const real = `ok so. i thought about this all afternoon and i keep landing
somewhere annoying. part of me wants to say yes just to stop the conversation,
which is exactly why i'm not going to. "i'll think about it" is what i'd
normally say here and you'd know i meant no.
so: no. not this week. ask me again after friday and i might mean it.`;

    expect(looksLikeThinking(real)).toBe(false);
  });

  it('needs more than one tell', () => {
    expect(looksLikeThinking("let's try the other place instead")).toBe(false);
    expect(looksLikeThinking('final answer: no')).toBe(false);
  });
});

describe('the shapes that got through the first version', () => {
  it('catches a reply that rehearses the conversation', () => {
    const rehearsing = `Sounds rough. But I'm not doing your reading for you.

Wait, looking at the example conversation:
User: "I'm having a really bad day"
Andrea: "Damn, that sucks. Tell me what happened."

She is willing to listen. She is NOT willing to do the task.`;

    expect(looksLikeThinking(rehearsing)).toBe(true);
  });

  it('catches a reply that shops between drafts', () => {
    const shopping = `"send it. i'm up."
    *   Let's make it more Andrea. "send it over, i've got wine."
    *   Short, punchy.`;

    expect(looksLikeThinking(shopping)).toBe(true);
  });

  it('catches a runaway, whatever it says', () => {
    const runaway = `${'she said something perfectly ordinary. '.repeat(60)}
* one option
* another option`;

    expect(looksLikeThinking(runaway)).toBe(true);
  });

  it('does not silence a reply that merely quotes them', () => {
    expect(
      looksLikeThinking(`you said "i'll be there by eight" and it is nine`),
    ).toBe(false);
  });

  it('does not silence a short list she actually meant to send', () => {
    const list = `bread
- milk
- the good coffee, not the other one`;

    expect(looksLikeThinking(list)).toBe(false);
  });
});

describe('every path a user reads goes through the same cleanup', () => {
  const scratchpad = `1.  **Analyze:** he is asserting himself.
    *   "is that so"
    *Let's try something with more edge.*
8.  **Final Selection:**
    "try it and see what happens."`;

  it('drops a scratchpad down to its conclusion', () => {
    const cleaned = cleanReply(scratchpad);

    expect(cleaned).not.toContain('Analyze');
    expect(cleaned).not.toContain('Final Selection');
    expect(cleaned).toContain('try it and see what happens');
  });

  it('returns nothing when a scratchpad names no conclusion', () => {
    const noConclusion = `1.  **Analyze:** he is asserting himself.
    *   "is that so"
    *Let's try something with more edge.*`;

    expect(cleanReply(noConclusion)).toBe('');
  });

  it('still strips think tags and salvages from the reasoning field', () => {
    expect(cleanReply('<think>hmm</think>later, dont work too hard')).toBe(
      'later, dont work too hard',
    );
    expect(
      cleanReply(
        '',
        ['Thinking Process: ...', 'Final Answer: ok fine'].join('\n'),
      ),
    ).toBe('ok fine');
  });

  it('keeps the words apart when the thinking sat between them', () => {
    expect(cleanReply('from a distance<think>now Dani</think>Dani, hi')).toBe(
      'from a distance\nDani, hi',
    );
  });

  it('leaves an ordinary reply exactly alone', () => {
    for (const reply of [
      'later, dont work too hard',
      'ha. maybe',
      'i cant tonight. im shattered',
    ]) {
      expect(cleanReply(reply)).toBe(reply);
    }
  });

  it('survives nothing at all', () => {
    expect(cleanReply(null)).toBe('');
    expect(cleanReply(undefined)).toBe('');
    expect(cleanReply('')).toBe('');
  });
});
