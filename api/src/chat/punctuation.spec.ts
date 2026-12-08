import { hasLongDash, separateNames, stripLongDashes } from './punctuation';

describe('stripLongDashes', () => {
  it('leaves ordinary text alone', () => {
    const plain = 'nah im good. i think were done here';
    expect(stripLongDashes(plain)).toBe(plain);
  });

  it('splits a sentence where the dash was standing in for a full stop', () => {
    expect(
      stripLongDashes(
        "Look, I'm gonna be honest with you—I haven't thought about it.",
      ),
    ).toBe("Look, I'm gonna be honest with you. I haven't thought about it.");
  });

  it('uses a comma where the clause carries on', () => {
    expect(
      stripLongDashes('You rep it hard — mountains, city vibes, and all.'),
    ).toBe('You rep it hard, mountains, city vibes, and all.');
  });

  it('never simply deletes the character', () => {
    const out = stripLongDashes('you—I');
    expect(out).not.toContain('youI');
    expect(out).toBe('you. I');
  });

  it('does not double up punctuation it lands next to', () => {
    expect(stripLongDashes('yes, — no')).toBe('yes, no');
    expect(stripLongDashes('stop. — listen')).toBe('stop. listen');
  });

  it('drops a dash that opens a line, because that is a bullet', () => {
    expect(stripLongDashes('— first\n— second')).toBe('first\nsecond');
  });

  it('drops a trailing one rather than leaving a comma hanging', () => {
    expect(stripLongDashes('i dunno—')).toBe('i dunno');
  });

  it('handles several in one message', () => {
    expect(stripLongDashes('one — two — three')).toBe('one, two, three');
  });

  it('keeps a numeric range readable', () => {
    expect(stripLongDashes('im free 3–4pm')).toBe('im free 3-4pm');
  });

  it('treats an en dash outside a range like any other', () => {
    expect(stripLongDashes('sure – whenever')).toBe('sure, whenever');
  });

  it('survives a message that is nothing but a dash', () => {
    expect(stripLongDashes('—')).toBe('');
  });
});

describe('hasLongDash', () => {
  it('spots each of the three', () => {
    expect(hasLongDash('a—b')).toBe(true);
    expect(hasLongDash('a–b')).toBe(true);
    expect(hasLongDash('a―b')).toBe(true);
  });

  it('is not fooled by a hyphen, which people do type', () => {
    expect(hasLongDash('well-meaning')).toBe(false);
    expect(hasLongDash('3-4pm')).toBe(false);
  });
});

describe('separateNames', () => {
  const room = ['Dani', 'Dawn', 'Blue', 'dev'];

  it('puts the line back before a name run onto the word before it', () => {
    expect(
      separateNames(
        "He can be charming at me from a distanceDani, nobody's asking you to rush.",
        room,
      ),
    ).toBe(
      "He can be charming at me from a distance\nDani, nobody's asking you to rush.",
    );
  });

  it('leaves a name that has its space, or opens the line, alone', () => {
    const fine = "Dani, nobody's asking. And Dawn, you dodged a bullet";
    expect(separateNames(fine, room)).toBe(fine);
  });

  it('leaves a longer word that starts with a name alone', () => {
    expect(separateNames('a distanceDaniel', room)).toBe('a distanceDaniel');

    expect(separateNames('a distanceDanièle', room)).toBe('a distanceDanièle');
  });

  it('leaves a capitalised word that happens to end in a name alone', () => {
    expect(separateNames('we flew JetBlue', room)).toBe('we flew JetBlue');
    expect(separateNames('book it on JetBlue.com', room)).toBe(
      'book it on JetBlue.com',
    );
  });

  it('needs a whole word before the name', () => {
    expect(separateNames('my iBlue speaker', room)).toBe('my iBlue speaker');
  });

  it('does not take a hashtag, a handle or a link apart', () => {
    expect(separateNames('#TeamDani forever', room)).toBe('#TeamDani forever');
    expect(separateNames('follow @coachDani', room)).toBe('follow @coachDani');
    expect(separateNames('see example.com/aboutDani', room)).toBe(
      'see example.com/aboutDani',
    );
  });

  it('only knows a name that starts with a capital', () => {
    expect(separateNames('ask thedev about it', room)).toBe(
      'ask thedev about it',
    );
  });

  it('keeps a possessive on the name', () => {
    expect(separateNames("thatsDawn's problem", room)).toBe(
      "thats\nDawn's problem",
    );
  });

  it('repairs a name with an emoji against it', () => {
    expect(separateNames('a distanceDani😂 ok', room)).toBe(
      'a distance\nDani😂 ok',
    );
  });

  it('is a no-op with no names worth knowing', () => {
    expect(separateNames('a distanceDani', [])).toBe('a distanceDani');
    expect(separateNames('a distanceDani', ['dev'])).toBe('a distanceDani');
  });
});
