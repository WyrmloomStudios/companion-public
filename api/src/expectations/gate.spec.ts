import { worthReading } from './gate';

describe('messages worth a model call', () => {
  it.each([
    'can you make dinner tonight',
    'could u send me a picture of it',
    'would you do that for me',
    'will you remember',
    'mind sending that over',
    'do me a favour and write it out',
    'please send that when you can',
    'pls dont forget',
  ])('asks for something: %s', (said) => {
    expect(worthReading(said)).toBe(true);
  });

  it.each([
    "i'll send you a picture later",
    'ill text you when i land',
    'i will cook something nice',
    'i promise to call',
    'i swear i will do it',
    "i'm gonna make dinner",
    'i am going to send it over',
  ])('undertakes something: %s', (said) => {
    expect(worthReading(said)).toBe(true);
  });

  it.each([
    'send me a photo of it',
    'show me what you made',
    'make me something nice',
    'give us a shout after',
    'remind me about the thing',
    'write it down a hundred times',
    'take me somewhere nice',
  ])('tells somebody to produce something: %s', (said) => {
    expect(worthReading(said)).toBe(true);
  });

  it.each([
    'dinner at 19:30 yeah',
    'around 7pm works for me',
    'half seven, say 8 oclock',
    'sometime tomorrow is fine',
    'what about tonight then',
    'how about saturday instead',
    'by then it should be done',
    'in an hour maybe',
    'in 20 minutes',
    'next weekend is better',
    'the deadline is the thing',
    'this afternoon suits me',
  ])('carries a time: %s', (said) => {
    expect(worthReading(said)).toBe(true);
  });

  it('handles a typographic apostrophe', () => {
    expect(worthReading('I’ll send it over')).toBe(true);
  });
});

describe('messages it leaves alone', () => {
  it.each([
    'how was your day',
    'that sounds really nice',
    'i had a terrible time at work and the whole thing was a mess',
    'what are you thinking about',
    'that made me laugh honestly',
    'tell me about your sister',
    'i love that song too',
  ])('ordinary conversation: %s', (said) => {
    expect(worthReading(said)).toBe(false);
  });

  it.each(['ok', 'lol', 'yeah', 'sure', 'no', '???'])(
    'too short to be anything: %s',
    (said) => {
      expect(worthReading(said)).toBe(false);
    },
  );

  it('is not fooled by whitespace', () => {
    expect(worthReading('   ok   ')).toBe(false);
  });
});

describe('what it is known to miss', () => {
  it.each(['cook something nice', 'bake a cake', 'sort the kitchen out'])(
    'a bare imperative: %s',
    (said) => {
      expect(worthReading(said)).toBe(false);
    },
  );

  it('cannot tell an imperative from a report of the past', () => {
    expect(worthReading('cook something nice')).toBe(
      worthReading('cooked something nice'),
    );
  });
});
