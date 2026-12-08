import {
  applyTexting,
  NEAT,
  seededRandom,
  TextingStyle,
  textingStyleFor,
  typoRate,
  TypingState,
  effectiveInformality,
} from './texting';

const calm: TypingState = {
  energy: 45,
  intensity: 35,
  drowsiness: 0,
  seriousness: 0,
};
const woken: TypingState = {
  energy: 15,
  intensity: 30,
  drowsiness: 1,
  seriousness: 0,
};
const firedUp: TypingState = {
  energy: 95,
  intensity: 90,
  drowsiness: 0,
  seriousness: 0,
};

const sloppy: TextingStyle = {
  clumsiness: 0.9,
  informality: 0.9,
  deliberateness: 0.2,
};
const careful: TextingStyle = {
  clumsiness: 0.1,
  informality: 0.2,
  deliberateness: 0.5,
};

const alwaysMangle = () => 0;

describe('typoRate', () => {
  it('rises with energy and with being worked up', () => {
    expect(typoRate(sloppy, firedUp)).toBeGreaterThan(typoRate(sloppy, calm));
  });

  it('rises sharply when she has just been woken', () => {
    expect(typoRate(careful, woken)).toBeGreaterThan(
      typoRate(careful, calm) * 2,
    );
  });

  it('separates a careful typist from a sloppy one at the same moment', () => {
    expect(typoRate(careful, calm)).toBeLessThan(typoRate(sloppy, calm));
  });

  it('never reaches the point of illegibility', () => {
    const worst = typoRate(
      { clumsiness: 1, informality: 1, deliberateness: 0 },
      { energy: 100, intensity: 100, drowsiness: 1, seriousness: 0 },
    );
    expect(worst).toBeLessThanOrEqual(0.17);
  });
});

describe('what it must never touch', () => {
  const mangle = (text: string) =>
    applyTexting(
      text,
      { clumsiness: 1, informality: 1, deliberateness: 0 },
      { energy: 100, intensity: 100, drowsiness: 1, seriousness: 0 },
      alwaysMangle,
    );

  it('leaves a url alone', () => {
    const url = 'https://example.com/thing?id=42';
    expect(mangle(`have a look at ${url} when you can`)).toContain(url);
  });

  it('leaves the case of a url alone', () => {
    const url = 'https://example.com/Reset?token=AbCdE';
    expect(mangle(`here you go ${url} ok`)).toContain(url);
  });

  it('leaves the case of an email and a filename alone', () => {
    expect(mangle('mail Jane.Doe@Example.com about it')).toContain(
      'Jane.Doe@Example.com',
    );
    expect(mangle('the file is Report_FINAL_v2.PDF i think')).toContain(
      'Report_FINAL_v2.PDF',
    );
  });

  it('still lowercases ordinary words', () => {
    expect(mangle('The Cat Sat')).toContain('the cat sat');
  });

  it('leaves anything with a digit alone', () => {
    expect(mangle('it was $19.99')).toContain('$19.99');
    expect(mangle('meet at 7:30pm')).toContain('7:30pm');
  });

  it('leaves an acronym alone', () => {
    expect(mangle('NASA confirmed it')).toContain('NASA');
  });

  it('leaves an email address alone', () => {
    expect(mangle('mail me at someone@example.com ok')).toContain(
      'someone@example.com',
    );
  });

  it('leaves short words alone', () => {
    expect(mangle('the cat sat')).toContain('the');
  });

  it('returns empty input untouched', () => {
    expect(applyTexting('', sloppy, calm, alwaysMangle)).toBe('');
    expect(applyTexting('   ', sloppy, calm, alwaysMangle)).toBe('   ');
  });
});

describe('the punctuation nobody types on a phone', () => {
  const mangle = (text: string) =>
    applyTexting(text, careful, calm, () => 0.99);

  it('removes em dashes, which the prompt has asked for all along', () => {
    expect(mangle('it was fine — mostly fine anyway')).not.toContain('—');
  });

  it('turns a spaced em dash into the comma it meant', () => {
    expect(mangle('it was fine — mostly')).toContain('fine, mostly');
  });

  it('turns a typographic ellipsis into three dots', () => {
    expect(mangle('i dunno…')).toContain('...');
    expect(mangle('i dunno…')).not.toContain('…');
  });
});

describe('determinism', () => {
  it('produces the same message twice from the same seed', () => {
    const line = 'that sounds genuinely exhausting honestly';
    const once = applyTexting(line, sloppy, woken, seededRandom('abc'));
    const twice = applyTexting(line, sloppy, woken, seededRandom('abc'));
    expect(once).toBe(twice);
  });

  it('produces different messages from different seeds', () => {
    const line =
      'i honestly do not know what to tell you about that whole situation';
    const a = applyTexting(line, sloppy, woken, seededRandom('a'));
    const b = applyTexting(line, sloppy, woken, seededRandom('b'));
    expect(a).not.toBe(b);
  });

  it('spreads roughly evenly over the unit interval', () => {
    const random = seededRandom('spread');
    const buckets = [0, 0, 0, 0];
    for (let i = 0; i < 4000; i += 1) {
      buckets[Math.floor(random() * 4)] += 1;
    }
    for (const count of buckets) {
      expect(count).toBeGreaterThan(800);
      expect(count).toBeLessThan(1200);
    }
  });
});

describe('it still reads as the same message', () => {
  it('keeps the word count', () => {
    const line = 'i genuinely cannot believe that actually happened to you';
    const out = applyTexting(line, sloppy, woken, seededRandom('n'));
    expect(out.split(/\s+/)).toHaveLength(line.split(/\s+/).length);
  });

  it('leaves a careful typist at rest very nearly alone', () => {
    const line = 'That sounds really difficult, I am sorry.';
    const out = applyTexting(line, careful, calm, seededRandom('q'));

    expect(out.toLowerCase().replace(/[.]/g, '')).toBe(
      line.toLowerCase().replace(/[.]/g, ''),
    );
  });
});

describe('per-companion style', () => {
  it('gives each authored companion her own hands', () => {
    expect(textingStyleFor('Sap')).not.toEqual(textingStyleFor('Ember'));
  });

  it('falls back for a companion nobody has authored', () => {
    expect(textingStyleFor('NobodyAuthoredThisOne')).toEqual(NEAT);
    expect(textingStyleFor(null)).toEqual(NEAT);
  });
});

describe('register', () => {
  const always = () => 0;
  const say = (text: string, style: TextingStyle) =>
    applyTexting(text, style, calm, always);

  const veryCasual: TextingStyle = {
    clumsiness: 0,
    informality: 0.95,
    deliberateness: 0.3,
  };
  const middling: TextingStyle = {
    clumsiness: 0,
    informality: 0.5,
    deliberateness: 0.5,
  };
  const formal: TextingStyle = {
    clumsiness: 0,
    informality: 0.1,
    deliberateness: 0.5,
  };

  it('says idk, which almost anybody would', () => {
    expect(say("I don't know what to tell you", middling)).toContain('idk');
    expect(say('I do not know what to tell you', middling)).toContain('idk');
  });

  it('contracts before it abbreviates', () => {
    expect(say('I am late', middling)).toContain('im');
    expect(say('that is fine', middling)).toContain('thats');
  });

  it('does not turn "I have to" into "I have not got"', () => {
    expect(say('I have to go now', veryCasual)).not.toContain('ive to');
    expect(say('I have a dog at home', veryCasual)).not.toContain('ive a dog');
  });

  it('still contracts where "I have" really is "I have not been"', () => {
    expect(say('I have been busy lately', middling)).toContain('ive been');
  });

  it('keeps text-speak away from someone who would not use it', () => {
    const careful = say('what are you doing later', formal);
    expect(careful).not.toContain('wyd');
    expect(careful).not.toMatch(/\bu\b/);
  });

  it('gives it to someone who would', () => {
    expect(say('what are you doing later', veryCasual)).toContain('wyd');
  });

  it('shortens a bare okay the way a phone does', () => {
    expect(say('Okay', veryCasual)).toMatch(/^k+$/);

    expect(say('okay so what happened next', veryCasual)).not.toMatch(/^k+$/);
  });

  it('drops the full stop a casual typist would never use', () => {
    expect(say('yeah that sounds good.', veryCasual)).not.toMatch(/\.$/);
  });

  it('keeps a question mark, which changes how a line reads', () => {
    expect(say('are you okay?', veryCasual)).toMatch(/\?$/);
  });

  it('abandons the shift key entirely past a point', () => {
    const shouted = say('I Went To The Shop And It Was Closed', veryCasual);
    expect(shouted).toBe(shouted.toLowerCase());
  });

  it('leaves a formal typist recognisably formal', () => {
    const line = 'I am probably going to be late';
    const out = say(line, formal);

    expect(out.toLowerCase()).toBe(line.toLowerCase());
    for (const shorthand of ['im', 'prob', 'gonna', 'rn']) {
      expect(out.split(/\s+/)).not.toContain(shorthand);
    }
  });
});

describe('typing properly when she means it', () => {
  const line =
    "I don't know. That is going to be a problem because I am not okay with it.";
  const at = (seriousness: number): TypingState => ({
    energy: 65,
    intensity: 55,
    drowsiness: 0,
    seriousness,
  });

  const deliberate: TextingStyle = {
    clumsiness: 0,
    informality: 0.7,
    deliberateness: 0.85,
  };
  const unbothered: TextingStyle = {
    clumsiness: 0,
    informality: 0.9,
    deliberateness: 0.1,
  };

  const say = (style: TextingStyle, seriousness: number) =>
    applyTexting(line, style, at(seriousness), seededRandom('fixed'));

  it('tightens the register of somebody who tightens', () => {
    expect(say(deliberate, 0)).toContain('idk');
    expect(say(deliberate, 1)).not.toContain('idk');
  });

  it('leaves somebody who does not tighten sounding the same', () => {
    expect(say(unbothered, 0)).toContain('idk');
    expect(say(unbothered, 1)).toContain('idk');
  });

  it('gives her back her capitals when it matters', () => {
    expect(say(deliberate, 1)).toMatch(/^I /);
  });

  it('never tightens past what she would actually write', () => {
    expect(effectiveInformality(deliberate, at(1))).toBeGreaterThan(0);
  });

  it('still loosens her when she is half asleep', () => {
    const drowsy: TypingState = { ...at(0), drowsiness: 1 };
    expect(effectiveInformality(deliberate, drowsy)).toBeGreaterThan(
      effectiveInformality(deliberate, at(0)),
    );
  });

  it('lets meaning win over drowsiness when both are on', () => {
    const both: TypingState = { ...at(1), drowsiness: 1 };
    expect(effectiveInformality(deliberate, both)).toBeLessThan(
      effectiveInformality(deliberate, { ...at(0), drowsiness: 1 }),
    );
  });

  it('gives each companion a different amount of switch', () => {
    const swing = (style: TextingStyle) =>
      effectiveInformality(style, at(0)) - effectiveInformality(style, at(1));

    expect(swing(textingStyleFor('Andrea'))).toBeGreaterThan(
      swing(textingStyleFor('Sap')),
    );
  });
});
