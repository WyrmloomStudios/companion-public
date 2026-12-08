import {
  BODY_MAX,
  buildSessionPrompt,
  keepsEnough,
  keptShare,
  LastDraft,
  parseSession,
  SESSIONS_BEFORE_DONE,
} from './session';

const GENDERED = /\b(she|her|hers|herself|he|him|his|himself)\b/i;

const last: LastDraft = {
  title: 'The set list for Dante',
  premise: 'Nine songs for the Thursday show',
  body: [
    'Open: Hollow (slow, let the drone sit)',
    'Ash Road',
    'The Lantern Song',
    'Mercy, cut the second verse',
    'Close: Long Water',
  ].join('\n'),
  take: 'You think the middle sags.',
  sessions: 1,
};

const reply = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    title: 'The set list for Dante',
    premise: 'Nine songs for Thursday',
    body: [
      'Open: Hollow (slow, let the drone sit)',
      'Ash Road',
      'Bitter Creek (new, swap in for the sag)',
      'The Lantern Song',
      'Close: Long Water',
    ].join('\n'),
    take: 'You think it finally moves.',
    pride: 'pleased',
    done: false,
    ...over,
  });

describe('the session prompt', () => {
  const input = {
    circumstances: 'You are Margo, a bassist in Portland.',
    voice: { inOneLine: 'Dry, short, lowercase.', soundsLike: 'yeah. fine.' },
    craft: {
      what: 'The Hollow Pines set list.',
      skill: 'You are a good bassist and you overthink every choice.',
    },
    from: '19:00',
    until: '20:30',
  };

  it('carries her level and her voice, and the last draft word for word', () => {
    const prompt = buildSessionPrompt({ ...input, last });
    expect(prompt).toContain('HOW GOOD THEY ARE: You are a good bassist');
    expect(prompt).toContain('How they talk: Dry, short, lowercase.');
    expect(prompt).toContain('"yeah. fine."');
    expect(prompt).toContain(last.body);
    expect(prompt).toContain('keep most of it as it was');
    expect(prompt).toContain('nothing is polished past what they can do');
  });

  it('starts something of her own when there is nothing yet', () => {
    const prompt = buildSessionPrompt({ ...input, last: null });
    expect(prompt).toContain('choose one concrete thing to make');
    expect(prompt).toContain('Never about the person they text');
  });

  it('is written for anybody, and asks for no em dashes', () => {
    for (const prompt of [
      buildSessionPrompt({ ...input, last }),
      buildSessionPrompt({ ...input, last: null }),
    ]) {
      const template = prompt
        .replace(input.circumstances, '')
        .replace(last.body, '');
      expect(template).not.toMatch(GENDERED);
      expect(template).not.toContain('—');
    }
  });
});

describe('what a session wrote', () => {
  it('is the work, her take on it, and how she feels, in words', () => {
    const read = parseSession(reply(), last);
    expect(read).toMatchObject({
      ok: true,
      session: {
        title: last.title,
        pride: 'pleased',
        take: 'You think it finally moves.',
        done: false,
      },
    });
  });

  it('is refused when too long, never cut into something never written', () => {
    expect(
      parseSession(reply({ body: 'x'.repeat(BODY_MAX + 1) }), null),
    ).toEqual({ ok: false, why: 'too long' });
  });

  it('is refused when it threw the last draft away', () => {
    const rewrite = reply({
      body: 'Something else entirely\nNew one\nAnother new one\nAnd more',
    });
    expect(parseSession(rewrite, last)).toEqual({
      ok: false,
      why: 'rewrote the last draft',
    });
    expect(keepsEnough(last.body, last.body)).toBe(true);
  });

  it('keeps a line edited as it is kept, as a revision does', () => {
    const edited = [
      'Open: Hollow (slow, let the drone sit longer)',
      'Ash Road, but faster',
      'The Lantern Song',
      'Mercy',
      'Close: Long Water, four extra bars',
    ].join('\n');
    expect(keptShare(last.body, edited)).toBeGreaterThan(0.5);
    expect(parseSession(reply({ body: edited }), last).ok).toBe(true);
  });

  it('reads a body written in triple quotes as the string it meant', () => {
    const raw = `{"title": "T", "premise": "P", "body": """
Open: Hollow (slow, let the drone sit)
Ash Road
""", "take": "You like it.", "pride": "pleased", "done": false}`;
    const read = parseSession(raw, null);
    expect(read.ok && read.session.body).toBe(
      'Open: Hollow (slow, let the drone sit)\nAsh Road',
    );
  });

  it('asks for the body as a JSON string, and fences the last draft without quotes', () => {
    const prompt = buildSessionPrompt({
      circumstances: 'You are Margo.',
      voice: { inOneLine: 'Dry.' },
      craft: { what: 'Set lists.', skill: 'Good.' },
      last,
      from: '19:00',
      until: '20:30',
    });
    expect(prompt).toContain('one JSON string with \\n for each line break');
    expect(prompt).not.toContain('"""');
    expect(prompt).toContain('tighten it rather than adding');
  });

  it('takes the em dashes out, and only her own words for the take', () => {
    const read = parseSession(
      reply({
        body: 'Open: Hollow — slow, let it sit\nAsh Road, then the long one',
        take: 'I love it',
      }),
      null,
    );
    expect(read.ok && read.session.body).toBe(
      'Open: Hollow - slow, let it sit\nAsh Road, then the long one',
    );
    expect(read.ok && read.session.take).toBeNull();
  });

  it('needs a feeling in words, not a number', () => {
    expect(parseSession(reply({ pride: 8 }), last)).toEqual({
      ok: false,
      why: 'no pride',
    });
  });

  it('is done only when she says so outright, and not in the first sessions', () => {
    const early = parseSession(reply({ done: true }), last);
    expect(early.ok && early.session.done).toBe(false);
    const later = parseSession(reply({ done: true }), {
      ...last,
      sessions: SESSIONS_BEFORE_DONE - 1,
    });
    expect(later.ok && later.session.done).toBe(true);
    const said = parseSession(reply({ done: 'true' }), {
      ...last,
      sessions: 9,
    });
    expect(said.ok && said.session.done).toBe(false);
  });
});
