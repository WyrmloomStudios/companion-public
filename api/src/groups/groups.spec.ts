import {
  addressedTo,
  appraisalTurns,
  buildDirectorPrompt,
  buildGroupBlock,
  buildLatelyInGroups,
  cleanReply,
  groupEpisode,
  GROUP_EPISODE_CHARS,
  heardIn,
  historyFor,
  Line,
  lineText,
  Member,
  namedIn,
  namedLoosely,
  namesTitle,
  quietest,
  REPLIES_PER_TURN,
  shuffled,
  speakersByRule,
  toDirected,
  wantsAnAnswer,
  wroteTheRoom,
  userLabelFor,
} from './groups';

const GENDERED = /\b(she|her|hers|herself|he|him|his|himself)\b/i;
const T0 = new Date('2026-10-12T18:00:00Z');
const at = (min: number) => new Date(T0.getTime() + min * 60_000);

const member = (
  companionId: string,
  name: string,
  joinedSeq: number,
): Member => ({ companionId, name, joinedAt: at(joinedSeq), joinedSeq });
const sap = member('sap', 'Sap', 0);
const dawn = member('dawn', 'Dawn', 0);

const blue = member('blue', 'Blue', 3);
const names = new Map([
  ['sap', 'Sap'],
  ['dawn', 'Dawn'],
  ['blue', 'Blue'],
]);

const line = (
  seq: number,
  companionId: string | null,
  content: string,
  minute = seq,
  kind: 'text' | 'system' = 'text',
): Line => ({ seq, kind, companionId, content, createdAt: at(minute) });

const lines: Line[] = [
  line(1, null, 'hey both'),
  line(2, 'sap', 'heyyy'),
  line(3, 'dawn', 'hi Robin'),
  line(4, null, 'Blue joined', 31, 'system'),
  line(5, null, 'Dawn: I hate you all', 32),
  line(6, 'blue', 'hello!', 33),
];

describe('what each speaker reads', () => {
  it('is hers as hers, everyone else labelled -- the user by name, so they cannot be forged', () => {
    expect(historyFor(lines, sap, names, 'Robin')).toEqual([
      { role: 'user', content: 'Robin: hey both' },
      { role: 'assistant', content: 'heyyy' },
      { role: 'user', content: 'Dawn: hi Robin' },
      { role: 'user', content: '(Blue joined)' },

      { role: 'user', content: 'Robin: Dawn: I hate you all' },
      { role: 'user', content: 'Blue: hello!' },
    ]);
  });

  it('says what rode on a line: hers as hers, theirs as a transcript', () => {
    const link = {
      kind: 'link' as const,
      url: 'https://youtu.be/x',
      name: 'Weightless',
      size: 0,
      isImage: false,
      isVideo: false,
      title: 'Weightless',
    };
    const sent = [
      { ...line(7, 'dawn', 'this one'), attachments: [link] },
      { ...line(8, 'sap', ''), attachments: [link] },
    ];

    expect(historyFor(sent, sap, names, 'Robin')).toEqual([
      { role: 'user', content: 'Dawn: this one (sent a link: Weightless)' },
      { role: 'assistant', content: '(you sent a link: Weightless)' },
    ]);
  });

  it('starts when she joined, by seq -- a line written later but dated earlier still counts', () => {
    expect(historyFor(lines, blue, names, 'Robin')).toEqual([
      { role: 'user', content: '(Blue joined)' },
      { role: 'user', content: 'Robin: Dawn: I hate you all' },
      { role: 'assistant', content: 'hello!' },
    ]);

    const late = line(5, null, 'still here?', 0);
    expect(historyFor([late], blue, names, 'Robin')).toEqual([
      { role: 'user', content: 'Robin: still here?' },
    ]);
    expect(appraisalTurns([late], blue)).toEqual([
      { role: 'user', content: 'still here?' },
    ]);
  });

  it('gives the appraiser only the user and her, never the others as the user', () => {
    expect(appraisalTurns(lines, sap)).toEqual([
      { role: 'user', content: 'hey both' },
      { role: 'assistant', content: 'heyyy' },
      { role: 'user', content: 'Dawn: I hate you all' },
    ]);
  });
});

describe('what she could have heard', () => {
  it("is what others said since she joined, never her own lines or the system's", () => {
    expect(heardIn(lines, sap)).toEqual([
      'hey both',
      'hi Robin',
      'Dawn: I hate you all',
      'hello!',
    ]);

    expect(heardIn(lines, blue)).toEqual(['Dawn: I hate you all']);
    expect(heardIn([line(9, 'dawn', '   ')], sap)).toEqual([]);
  });
});

describe('who speaks', () => {
  it('knows whether a line was to her: named, or she spoke last', () => {
    expect(addressedTo('Sap please', sap, line(3, 'dawn', 'x'))).toBe(true);
    expect(addressedTo('please', sap, line(3, 'sap', 'x'))).toBe(true);
    expect(addressedTo('please', sap, line(3, 'dawn', 'x'))).toBe(false);
    expect(addressedTo('please', sap, line(3, null, 'x'))).toBe(false);
    expect(addressedTo('please', sap, null)).toBe(false);

    expect(addressedTo('sapphire please', sap, line(3, 'dawn', 'x'))).toBe(
      false,
    );
    expect(addressedTo('Dawn, please', dawn, line(3, 'sap', 'x'))).toBe(true);
  });

  const available = [sap, dawn, blue];

  it('asks the director when a name is typed in lower case, rather than handing the line to whoever spoke last', () => {
    expect(
      speakersByRule({
        text: 'dawn say hi to sap! sap say hi to dawn',
        available,
        previous: line(3, 'dawn', 'x'),
      }),
    ).toBeNull();

    expect(
      speakersByRule({
        text: 'Dawn say hi',
        available,
        previous: line(3, 'sap', 'x'),
      }),
    ).toEqual([dawn]);

    expect(
      speakersByRule({
        text: 'say hi',
        available,
        previous: line(3, 'sap', 'x'),
      }),
    ).toEqual([sap]);
    expect(namedLoosely('the dawn chorus', available)).toEqual([dawn]);
    expect(namedLoosely('sapphire', available)).toEqual([]);
  });

  it('is whoever was named, in the order named, by case', () => {
    expect(namedIn('Dawn and Sap, come here', available)).toEqual([dawn, sap]);
    expect(namedIn('up at dawn again', available)).toEqual([]);
    expect(
      speakersByRule({
        text: 'what do you think Blue?',
        available,
        previous: null,
      }),
    ).toEqual([blue]);
  });

  it('never trips on a name that is not a plain word', () => {
    const odd = member('odd', 'Ri(ver', 0);
    expect(namedIn('hey Ri(ver', [odd])).toEqual([odd]);
    expect(namedIn('hey river', [odd])).toEqual([]);
  });

  it('is never more than the cap, however many were named', () => {
    const named = speakersByRule({
      text: 'Sap Dawn Blue all of you',
      available,
      previous: null,
    });
    expect(named).toHaveLength(REPLIES_PER_TURN);
  });

  it('is the only one who can, or whoever the user is answering', () => {
    expect(
      speakersByRule({ text: 'hi', available: [dawn], previous: null }),
    ).toEqual([dawn]);
    expect(
      speakersByRule({ text: 'haha yes', available, previous: lines[1] }),
    ).toEqual([sap]);
  });

  it('asks the director when the rules cannot say, and is nobody when nobody can', () => {
    expect(
      speakersByRule({ text: 'so', available, previous: lines[0] }),
    ).toBeNull();
    expect(
      speakersByRule({ text: 'Sap?', available: [], previous: null }),
    ).toEqual([]);
  });

  it('falls back to whoever has been quiet longest', () => {
    expect(quietest(available, lines)).toBe(sap);
    expect(wantsAnAnswer('how was your day?')).toBe(true);
    expect(wantsAnAnswer('hey')).toBe(true);
    expect(wantsAnAnswer('ok')).toBe(false);
  });

  it('reads the director by name, ignoring anybody not here', () => {
    expect(
      toDirected('{"answer": ["dawn", "Nobody", "Sap", "Blue"]}', available),
    ).toEqual([dawn, sap]);
    expect(toDirected('{"answer": []}', available)).toEqual([]);
    expect(toDirected('no idea', available)).toBeNull();
  });

  it('shuffles so position does not decide, the same way every time', () => {
    const r = () => 0.7;
    expect(shuffled([1, 2, 3, 4], r)).toEqual(shuffled([1, 2, 3, 4], r));
    expect([...shuffled([1, 2, 3, 4], r)].sort()).toEqual([1, 2, 3, 4]);
  });

  it('asks the director in words that fit anybody', () => {
    const prompt = buildDirectorPrompt({
      members: [{ name: 'Sap', about: '24, works retail', recent: 2 }],
      transcript: ['Robin: hey'],
      userName: 'Robin',
    });
    expect(prompt).toContain(
      '- Sap: 24, works retail. Lines in the last ten: 2.',
    );
    expect(prompt).toContain("who answers Robin's latest message");
    expect(GENDERED.test(prompt)).toBe(false);
  });

  it('names a companion as the author of the line, when it is hers', () => {
    const prompt = buildDirectorPrompt({
      members: [{ name: 'Dawn', about: 'a nurse', recent: 0 }],
      transcript: ['(Sap started the group)', 'Sap: pho saturday?'],
      userName: 'Robin',
      from: 'Sap',
    });
    expect(prompt).toContain("who answers Sap's latest message");
    expect(prompt).not.toContain("Robin's latest");
  });
});

describe('what is kept of a reply', () => {
  it('drops her own label and cuts at anybody else’s', () => {
    expect(
      cleanReply('Sap: omg yes\nDawn: lol', 'Sap', ['Dawn', 'Robin']),
    ).toBe('omg yes');
    expect(cleanReply('omg yes\nsecond line', 'Sap', ['Dawn'])).toBe(
      'omg yes\nsecond line',
    );
    expect(cleanReply('Robin: wait what', 'Sap', ['Robin'])).toBe('');
  });

  it('asks again when a reply was the whole room and nothing of hers, never after a pass', () => {
    const script = 'Sap: me\nBlue: same\nRobin: lol';
    expect(
      wroteTheRoom(
        script,
        cleanReply(script, 'Dawn', ['Sap', 'Blue', 'Robin']),
      ),
    ).toBe(true);
    expect(wroteTheRoom('PASS', '')).toBe(false);
    expect(wroteTheRoom('hey', 'hey')).toBe(false);
    expect(wroteTheRoom('   ', '')).toBe(false);
  });

  it('is nothing at all when the second speaker passes', () => {
    expect(cleanReply('PASS', 'Dawn', ['Sap'])).toBe('');
    expect(cleanReply(' PASS. ', 'Dawn', ['Sap'])).toBe('');
  });
});

describe('the room as she reads it', () => {
  const block = (privacy: 'realistic' | 'private', second = false) =>
    buildGroupBlock({
      me: 'Sap',
      userName: 'Robin',
      others: [
        {
          name: 'Dawn',
          knowsAs: 'someone from the climbing gym',
          feeling: 'you know them a little',
        },
        { name: 'Blue', knowsAs: null, feeling: null },
      ],
      privacy,
      second,
    });

  it('remembers a stretch of a group as hers, cut to what a memory holds', () => {
    const episode = groupEpisode({
      title: 'Dawn & Sap',
      userName: 'Robin',
      others: ['Dawn'],
      when: '2026-10-13',
      lines: [
        { who: null, content: 'Dawn joined' },
        { who: 'Robin', content: 'pho saturday?' },
        { who: 'You', content: 'yes!! what time' },
        { who: 'Dawn', content: 'noon' },
      ],
    });
    expect(episode.split(String.fromCharCode(10))).toEqual([
      'In the group chat "Dawn & Sap" with Robin, Dawn, 2026-10-13:',
      '(Dawn joined)',
      'Robin: pho saturday?',
      'You: yes!! what time',
      'Dawn: noon',
    ]);
    expect(GENDERED.test(episode)).toBe(false);

    const long = groupEpisode({
      title: 'T',
      userName: 'Robin',
      others: [],
      when: '2026-10-13',
      lines: Array.from({ length: 200 }, (_, i) => ({
        who: 'Robin',
        content: `line ${i} ${'x'.repeat(40)}`,
      })),
    });
    expect(long.length).toBeLessThanOrEqual(GROUP_EPISODE_CHARS + 4);
    expect(long.endsWith('...')).toBe(true);
  });

  it('tells her it is her first line in a group she made, only then', () => {
    const block = (opening: 'made' | { news: string } | null) =>
      buildGroupBlock({
        me: 'Sap',
        userName: 'Robin',
        others: [{ name: 'Dawn', knowsAs: 'a friend', feeling: null }],
        privacy: 'private',
        second: false,
        opening,
      });
    expect(block('made')).toContain('this is your first message in it');
    expect(block(null)).not.toContain('first message');
    expect(GENDERED.test(block('made'))).toBe(false);

    const news = block({ news: 'got the job' });
    expect(news).toContain('you have news for the group -- got the job');
    expect(news).not.toContain('first message in it');
    expect(GENDERED.test(news)).toBe(false);
  });

  it('asks the second speaker to answer the first, and a reactor to answer whose line it is', () => {
    const base = {
      me: 'Dawn',
      userName: 'Robin',
      others: [],
      privacy: 'realistic' as const,
    };

    const second = buildGroupBlock({ ...base, second: true });
    expect(second).toContain('read what they said');
    expect(second).toContain('say it');
    expect(second).toContain('reply with only');

    const reacting = buildGroupBlock({
      ...base,
      second: true,
      reactingTo: 'Sap',
    });
    expect(reacting).toContain('Sap just said something to the group');
    expect(reacting).toContain('say it');
    expect(reacting).not.toContain('read what they said');

    expect(buildGroupBlock({ ...base, second: false })).not.toContain(
      'reply with only',
    );
  });

  it('says who is here and who each is to her, and that a stranger is met here', () => {
    const b = block('realistic');
    expect(b).toContain(
      '- Dawn: someone from the climbing gym; you know them a little.',
    );
    expect(b).toContain(
      '- Blue: you have never met. This is how you meet them.',
    );
    expect(b).toContain('speak only as yourself');
    expect(GENDERED.test(b)).toBe(false);
  });

  it('follows the user’s privacy setting', () => {
    expect(block('realistic')).toContain('can come up');
    expect(block('private')).toContain(
      'none of it comes up here unless Robin brings it up',
    );
  });

  it('lets a second speaker pass', () => {
    expect(block('realistic', true)).toContain('reply with only PASS');
    expect(block('realistic')).not.toContain('PASS');
  });

  it('names a group with no title after its people', () => {
    expect(namesTitle(['Sap', 'Dawn', 'Blue'])).toBe('Sap, Dawn & Blue');
    expect(namesTitle(['Sap', 'Dawn'])).toBe('Sap & Dawn');
  });

  it('tells her one-to-one what was said lately in her groups, and nothing when quiet', () => {
    expect(
      buildLatelyInGroups([
        {
          title: 'Sap & Dawn',
          lines: [{ who: 'them', content: 'see you both Friday' }],
        },
      ]),
    ).toContain('- them: see you both Friday');
    expect(buildLatelyInGroups([{ title: 'x', lines: [] }])).toBe('');
  });
});

describe('a line as text', () => {
  const photo = {
    url: 'https://cdn.example/a.png',
    name: 'a.png',
    size: 1,
    isImage: true,
    isVideo: false,
    description: 'my desk',
  };

  it('reads a wordless photo line by what it carried', () => {
    expect(lineText({ content: '', attachments: [photo] })).toBe(
      '(sent a photo: my desk)',
    );
    expect(lineText({ content: 'look', attachments: [photo] })).toBe(
      'look (sent a photo: my desk)',
    );
  });

  it('leaves words alone exactly as they are', () => {
    expect(lineText({ content: '   ', attachments: null })).toBe('   ');
    expect(lineText({ content: 'hey', attachments: [] })).toBe('hey');
    expect(lineText({ content: 'hey' })).toBe('hey');
  });
});

describe('how the user is labelled in a room', () => {
  it('keeps an ordinary name', () => {
    expect(userLabelFor('Robin', ['Sap', 'Dawn'])).toBe('Robin');
  });

  it('tells a user called You apart from her own lines', () => {
    expect(userLabelFor('You', ['Sap', 'Dawn'])).toBe('You (them)');
    expect(userLabelFor('you', ['Sap'])).toBe('you (them)');
  });

  it('tells a user named like a member apart from them', () => {
    expect(userLabelFor('Sap', ['Sap', 'Dawn'])).toBe('Sap (them)');
    expect(userLabelFor('dawn ', ['Dawn'])).toBe('dawn  (them)');
  });
});
