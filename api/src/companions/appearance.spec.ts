import {
  adapterStamp,
  appearanceFor,
  bodyAt,
  bodyUnder,
  imagePromptFor,
  looksNow,
  referenceShotFor,
  toAppearance,
  toLora,
  adapterFileProblem,
} from './appearance';

const ANDREA = {
  age: 34,
  build: "compact and broad-shouldered, a boxer's build",
  height: '5 foot 4',
  skinTone: 'warm olive',
  eyes: 'dark brown, deep-set',
  face: 'strong jaw, straight nose, heavy brows',
  marks: ['a thin scar through the left eyebrow'],
};

describe('reading an appearance', () => {
  it('takes a complete one', () => {
    expect(toAppearance(ANDREA)?.age).toBe(34);
  });

  it('refuses a partial one', () => {
    for (const missing of ['build', 'height', 'skinTone', 'eyes', 'face']) {
      expect(toAppearance({ ...ANDREA, [missing]: '' })).toBeNull();
    }
  });

  it('refuses an age it cannot use', () => {
    for (const bad of [undefined, null, '34', 34.5, 17, 0, -1, 200, NaN]) {
      expect(toAppearance({ ...ANDREA, age: bad })).toBeNull();
    }
  });

  it('takes an appearance with no distinguishing marks', () => {
    expect(toAppearance({ ...ANDREA, marks: [] })?.marks).toEqual([]);
  });

  it('will not turn one face into a list of everything', () => {
    const many = Array.from({ length: 20 }, (_, i) => `mark ${i}`);

    expect(toAppearance({ ...ANDREA, marks: many })?.marks).toHaveLength(6);
  });

  it('keeps a long authored detail whole', () => {
    const detail =
      "very tall at six foot two with long legs, a rangy athletic volleyball player's figure, toned and defined rather than bulky, with strong shoulders, a long reach and an upright posture";
    const read = toAppearance({
      ...ANDREA,
      body: [{ detail, from: 'dressed' }],
    });

    expect(read?.body?.[0].detail).toBe(detail);
  });

  it('cuts an over-long field at a clause, never mid-word', () => {
    const clauses = Array.from({ length: 30 }, (_, i) => `clause ${i}`);
    const face = toAppearance({ ...ANDREA, face: clauses.join(', ') })?.face;

    expect(face!.length).toBeLessThanOrEqual(240);

    expect(clauses).toContain(face!.split(', ').pop());

    const words = Array.from({ length: 60 }, () => 'unbroken').join(' ');
    const build = toAppearance({ ...ANDREA, build: words })?.build;
    expect(build!.split(' ').every((w) => w === 'unbroken')).toBe(true);
  });

  it('survives the shapes stored data gets wrong', () => {
    for (const bad of [null, undefined, 'a string', 42, [], {}]) {
      expect(() => toAppearance(bad)).not.toThrow();
      expect(toAppearance(bad)).toBeNull();
    }
  });
});

describe('how it reads in an image prompt', () => {
  const complete = toAppearance(ANDREA);

  it('states the age first, as a number', () => {
    expect(appearanceFor(complete)).toMatch(/^34 years old,/);
  });

  it('carries the parts that identify the face', () => {
    const out = appearanceFor(complete);

    expect(out).toContain('dark brown, deep-set eyes');
    expect(out).toContain('strong jaw');
    expect(out).toContain('a thin scar through the left eyebrow');
  });

  it('puts how they look now after who they are', () => {
    const out = appearanceFor(complete, ['auburn hair, shoulder length']);

    expect(out.indexOf('strong jaw')).toBeLessThan(out.indexOf('auburn'));
  });

  it('renders nothing at all when there is no appearance', () => {
    expect(appearanceFor(null)).toBe('');
    expect(appearanceFor(null, ['auburn hair'])).toBe('');
  });

  it('does not leave gaps when nothing is current', () => {
    expect(appearanceFor(complete)).not.toMatch(/,\s*,/);
    expect(appearanceFor(complete)).not.toMatch(/,\s*$/);
  });
});

describe('the reference shot everything else is conditioned on', () => {
  const complete = toAppearance(ANDREA);

  it('is deliberately dull', () => {
    const shot = referenceShotFor(complete);

    expect(shot).toContain('facing the camera directly');
    expect(shot).toContain('neutral expression');
    expect(shot).toContain('even diffuse lighting');
    expect(shot).toContain('plain mid-grey background');
  });

  it('still describes the person it is a reference for', () => {
    expect(referenceShotFor(complete)).toContain('strong jaw');
  });

  it('renders nothing when there is nothing to draw', () => {
    expect(referenceShotFor(null)).toBe('');
  });
});

describe('how they look at the moment', () => {
  const facts = [
    { kind: 'work', detail: 'You coach at a studio in Santa Monica.' },
    { kind: 'appearance', detail: 'auburn hair, cut short since the spring' },
    { kind: 'home', detail: 'You live alone in a one-bed.' },
    { kind: 'appearance', detail: 'a new tattoo on the right forearm' },
  ];

  it('takes only what describes how they look', () => {
    expect(looksNow(facts)).toEqual([
      'auburn hair, cut short since the spring',
      'a new tattoo on the right forearm',
    ]);
  });

  it('is empty when nothing about their look has been recorded', () => {
    expect(looksNow(facts.filter((f) => f.kind !== 'appearance'))).toEqual([]);
  });

  it('composes with the identity, in that order', () => {
    const out = appearanceFor(toAppearance(ANDREA), looksNow(facts));

    expect(out).toMatch(/^34 years old,/);
    expect(out).toContain('auburn hair');
    expect(out.indexOf('strong jaw')).toBeLessThan(out.indexOf('auburn'));
  });
});

describe('as prose, for a checkpoint that reads sentences', () => {
  const complete = toAppearance(ANDREA);
  const prose = (gender?: string, current: string[] = []) =>
    appearanceFor(complete, current, 'prose', gender);

  it('names somebody to draw, from the record', () => {
    expect(prose('female')).toContain('34 year old woman');
    expect(prose('male')).toContain('34 year old man');
    expect(prose('non-binary')).toContain('34 year old person');
  });

  it('falls back to a person, which is not a failure', () => {
    expect(prose()).toContain('34 year old person');
    expect(prose('')).toContain('34 year old person');
    expect(prose('wizard')).toContain('34 year old person');
  });

  it('uses no pronouns at all', () => {
    const out = prose('female', ['auburn hair, cut short']);

    expect(out).not.toMatch(/\b(she|her|hers|he|him|his|they|their)\b/i);
  });

  it('says the same things the tag form says', () => {
    const out = prose('female');

    expect(out.toLowerCase()).toContain('warm olive');
    expect(out.toLowerCase()).toContain('dark brown, deep-set');
    expect(out).toContain('strong jaw');
    expect(out).toContain('thin scar through the left eyebrow');
  });

  it('reads as sentences rather than a pile of clauses', () => {
    const out = prose('female');

    expect(out).toMatch(/^A 34 year old woman, /);
    expect(out.split('. ').length).toBeGreaterThan(1);
  });

  it('lists marks the way somebody would say them', () => {
    const three = toAppearance({
      ...ANDREA,
      marks: ['a crooked front tooth', 'a birthmark on the neck', 'freckles'],
    });

    expect(appearanceFor(three, [], 'prose', 'female')).toContain(
      'a crooked front tooth, a birthmark on the neck and freckles',
    );
  });

  it('still puts how they look now last', () => {
    const out = prose('female', ['auburn hair, cut short']).toLowerCase();

    expect(out.indexOf('strong jaw')).toBeLessThan(out.indexOf('auburn'));
  });

  it('keeps the reference shot dull in either form', () => {
    const shot = referenceShotFor(complete, [], 'prose', 'female');

    expect(shot).toContain('facing the camera directly');
    expect(shot).toContain('neutral expression');
    expect(shot).toContain('plain mid-grey background');
  });

  it('renders nothing when there is no appearance', () => {
    expect(appearanceFor(null, [], 'prose', 'female')).toBe('');
  });
});

describe("an adapter's file name", () => {
  it.each([
    'blue_v1.safetensors',
    'nour_krea2_v1_000000750.safetensors',
    'older.ckpt',
    'MIXED.SafeTensors',
  ])('accepts %s', (file) => {
    expect(adapterFileProblem(file)).toBeNull();
  });

  it('refuses one with no extension', () => {
    expect(adapterFileProblem('akiko_v1')).toBe(
      'has no model file extension, such as .safetensors',
    );
  });

  it('refuses one that only looks like it has an extension', () => {
    expect(adapterFileProblem('v1.0')).not.toBeNull();
    expect(adapterFileProblem('akiko.safetensors.')).not.toBeNull();
  });

  it('refuses spaces at either end, which never match a file', () => {
    expect(adapterFileProblem(' akiko.safetensors')).toBe(
      'has spaces at one end',
    );
    expect(adapterFileProblem('akiko.safetensors ')).toBe(
      'has spaces at one end',
    );
  });
});

describe('the trained adapter that holds a face', () => {
  it('takes a usable one', () => {
    const lora = toLora({
      file: 'andrea_v2.safetensors',
      token: 'ndra',
      weight: 0.7,
    });

    expect(lora).toEqual({
      file: 'andrea_v2.safetensors',
      token: 'ndra',
      weight: 0.7,
    });
  });

  it('allows an adapter with no trigger token', () => {
    expect(
      toLora({ file: 'sap.safetensors', weight: 0.8 })?.token,
    ).toBeUndefined();
  });

  it('refuses one with nothing to load', () => {
    for (const bad of [null, undefined, {}, { weight: 0.8 }, { file: '' }]) {
      expect(toLora(bad)).toBeNull();
    }
  });

  it('keeps a bad weight rather than losing the adapter', () => {
    for (const bad of [undefined, null, 'high', NaN]) {
      expect(toLora({ file: 'x.safetensors', weight: bad })?.weight).toBe(0.8);
    }
  });

  it('bounds a weight that would swamp or disable it', () => {
    expect(toLora({ file: 'x', weight: 5 })?.weight).toBe(1);
    expect(toLora({ file: 'x', weight: 0 })?.weight).toBe(0.05);
    expect(toLora({ file: 'x', weight: -3 })?.weight).toBe(0.05);
  });
});

describe('what the image runtime is actually asked for', () => {
  const complete = toAppearance(ANDREA);
  const lora = toLora({
    file: 'andrea.safetensors',
    token: 'ndra',
    weight: 0.7,
  });

  it('says less when the face is in the weights', () => {
    const { prompt } = imagePromptFor({
      appearance: complete,
      lora,
      scene: 'sitting on a gym bench, wrapping both hands',
    });

    expect(prompt).toContain('ndra');
    expect(prompt).toContain('wrapping both hands');
    expect(prompt).not.toContain('strong jaw');
    expect(prompt).not.toContain('34 year old');
  });

  it('still says what the adapter cannot know', () => {
    const { prompt } = imagePromptFor({
      appearance: complete,
      lora,
      current: ['auburn hair, cut short since the spring'],
    });

    expect(prompt).toContain('auburn hair');
  });

  it('falls back to the full description when nothing is trained', () => {
    const { prompt, lora: loaded } = imagePromptFor({
      appearance: complete,
      gender: 'female',
      scene: 'sitting on a gym bench',
    });

    expect(loaded).toBeNull();
    expect(prompt).toContain('strong jaw');
    expect(prompt).toContain('34 year old woman');
    expect(prompt).toContain('gym bench');
  });

  it('hands back the adapter to load, not just the words', () => {
    const { lora: loaded } = imagePromptFor({ appearance: complete, lora });

    expect(loaded?.file).toBe('andrea.safetensors');
    expect(loaded?.weight).toBe(0.7);
  });

  it('copes with a companion that has neither', () => {
    const { prompt } = imagePromptFor({
      appearance: null,
      scene: 'a mug of tea on a windowsill',
    });

    expect(prompt).toBe('A mug of tea on a windowsill');
  });

  it('leaves no stray separators when a part is missing', () => {
    const { prompt } = imagePromptFor({ appearance: complete, lora });

    expect(prompt).not.toMatch(/,\s*,/);
    expect(prompt.trim()).toBe(prompt);
  });
});

describe('where the two prompt styles meet', () => {
  const complete = toAppearance(ANDREA);

  it('does not start a sentence in lower case', () => {
    const { prompt } = imagePromptFor({
      appearance: complete,
      gender: 'female',
      scene: 'sitting on a gym bench, late afternoon light',
    });

    expect(prompt).toContain('. Sitting on a gym bench');
  });

  it('keeps the adapter form comma-separated throughout', () => {
    const { prompt } = imagePromptFor({
      appearance: complete,
      lora: toLora({ file: 'a.safetensors', token: 'ndra', weight: 0.7 }),
      scene: 'sitting on a gym bench',
    });

    expect(prompt).toBe('ndra, sitting on a gym bench');
  });
});

describe('knowing which adapter made a picture', () => {
  const full = {
    file: 'andrea_v2.safetensors',
    token: 'ndra',
    weight: 0.7,
    version: 'v2',
    sha256: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
  };

  it('carries the version and the hash through', () => {
    const lora = toLora(full);

    expect(lora?.version).toBe('v2');
    expect(lora?.sha256).toBe('a1b2c3d4e5f60718293a4b5c6d7e8f90');
  });

  it('still takes an adapter that has neither', () => {
    const lora = toLora({ file: 'sap.safetensors', weight: 0.8 });

    expect(lora?.file).toBe('sap.safetensors');
    expect(lora?.version).toBeUndefined();
  });

  it('stamps a picture with what produced it', () => {
    expect(adapterStamp(toLora(full))).toBe(
      'andrea_v2.safetensors@v2#a1b2c3d4',
    );
  });

  it('says what it can when it was not told everything', () => {
    expect(adapterStamp(toLora({ file: 'sap.safetensors', weight: 0.8 }))).toBe(
      'sap.safetensors',
    );
    expect(
      adapterStamp(
        toLora({ file: 'sap.safetensors', weight: 0.8, version: 'v1' }),
      ),
    ).toBe('sap.safetensors@v1');
  });

  it('records that no adapter was used, rather than nothing', () => {
    expect(adapterStamp(null)).toBe('none');
  });

  it('shortens the hash, because this is for reading', () => {
    expect(adapterStamp(toLora(full))).not.toContain(full.sha256);
    expect(adapterStamp(toLora(full))).toContain('a1b2c3d4');
  });
});

describe('what real data did to the renderer', () => {
  const BLUE = {
    age: 25,
    build: 'athletic, with toned arms',
    height: 'height is five foot five inches',
    skinTone: 'light with warm golden undertones',
    eyes: 'brown, almond-shaped',
    face: 'oval face, softly tapered jaw, defined cheekbones, straight narrow nose, full lips and arched brows',
    marks: [],
  };

  it('drops a label the value repeated back', () => {
    const out = appearanceFor(toAppearance(BLUE), [], 'prose', 'female');

    expect(out).not.toContain('height is');
    expect(out).toContain('five foot five inches');
  });

  it('does not append a noun the phrase already carries', () => {
    const out = appearanceFor(toAppearance(BLUE), [], 'prose', 'female');

    expect(out).toContain('Skin is light with warm golden undertones.');
    expect(out).not.toContain('undertones skin');
  });

  it('leaves a bare colour reading correctly too', () => {
    const out = appearanceFor(toAppearance(ANDREA), [], 'prose', 'female');

    expect(out).toContain('Skin is warm olive.');
  });

  it('still says everything the data holds', () => {
    const out = appearanceFor(toAppearance(BLUE), [], 'tags');

    expect(out).toContain('25 years old');
    expect(out).toContain('defined cheekbones');
    expect(out).toContain('almond-shaped');
  });
});

describe('what a body shows, and when', () => {
  const SWIMMER = {
    ...ANDREA,
    body: [
      { detail: 'very tall at six foot one', from: 'dressed' },
      { detail: "a swimmer's broad shoulders and long arms", from: 'fitted' },
      { detail: 'a compass tattoo on the left forearm', from: 'fitted' },
    ],
  };

  const lora = toLora({ file: 'x.safetensors', token: 'ndra', weight: 0.8 });

  it('says only what any clothing shows in an ordinary photograph', () => {
    const out = appearanceFor(toAppearance(SWIMMER), [], 'prose', 'female');

    expect(out.toLowerCase()).toContain('very tall');
    expect(out).not.toContain('shoulders');
    expect(out).not.toContain('tattoo');
  });

  it('shows what fitted clothing shows', () => {
    const out = appearanceFor(
      toAppearance(SWIMMER),
      [],
      'prose',
      'female',
      'fitted',
    );

    expect(out).toContain('shoulders');
    expect(out).toContain('tattoo');
  });

  it('reads from a point onward, not at a single level', () => {
    expect(bodyAt(toAppearance(SWIMMER), 'fitted')).toHaveLength(3);
    expect(bodyAt(toAppearance(SWIMMER), 'dressed')).toHaveLength(1);
  });

  it('leaves to the clothes only what clothes show', () => {
    const read = toAppearance(SWIMMER);

    expect(bodyUnder(read, 'dressed')).toEqual([]);
    expect(bodyUnder(read, 'fitted')).toEqual([
      "a swimmer's broad shoulders and long arms",
      'a compass tattoo on the left forearm',
    ]);
  });

  it('says it even when an adapter is loaded', () => {
    const { prompt } = imagePromptFor({
      appearance: toAppearance(SWIMMER),
      lora,
      fit: 'fitted',
      scene: 'in a running top, morning light',
    });

    expect(prompt).toContain('ndra');
    expect(prompt).toContain('shoulders');

    expect(prompt).not.toContain('strong jaw');
  });

  it('keeps it out of a dressed picture with an adapter too', () => {
    const { prompt } = imagePromptFor({
      appearance: toAppearance(SWIMMER),
      lora,
      scene: 'at a coffee shop, morning',
    });

    expect(prompt).not.toContain('shoulders');
  });

  it('is entirely optional, because most bodies need nothing here', () => {
    expect(toAppearance(ANDREA)?.body).toBeUndefined();
    expect(bodyAt(toAppearance(ANDREA), 'fitted')).toEqual([]);
  });

  it('refuses a detail with no visibility, rather than guessing one', () => {
    const half = toAppearance({
      ...ANDREA,
      body: [
        { detail: 'long legs' },
        { from: 'fitted' },
        { detail: 'gone', from: 'somewhere' },
        { detail: 'kept', from: 'fitted' },
      ],
    });

    expect(half?.body).toEqual([{ detail: 'kept', from: 'fitted' }]);
  });

  it('survives the shapes stored data arrives in', () => {
    for (const bad of [null, 'text', 42, [null, 7, {}]]) {
      expect(() => toAppearance({ ...ANDREA, body: bad })).not.toThrow();
    }
  });

  it('reads as a phrase rather than a field name', () => {
    const out = appearanceFor(
      toAppearance(SWIMMER),
      [],
      'prose',
      'female',
      'fitted',
    );

    expect(out.toLowerCase()).toContain(
      "a swimmer's broad shoulders and long arms",
    );
  });
});

describe('hair, which used to be in no store at all', () => {
  const WITH_HAIR = {
    ...ANDREA,
    hair: 'dark brown hair, cropped short at the sides',
  };

  it('survives being read off a row', () => {
    expect(toAppearance(WITH_HAIR)?.hair).toBe(
      'dark brown hair, cropped short at the sides',
    );
  });

  it('is optional, and its absence does not void an appearance', () => {
    const read = toAppearance(ANDREA);

    expect(read).not.toBeNull();
    expect(read?.hair).toBeUndefined();
  });

  it('is left out of the prompt entirely when there is none', () => {
    expect(appearanceFor(toAppearance(ANDREA))).not.toMatch(/hair/i);
    expect(appearanceFor(toAppearance(ANDREA), [], 'prose')).not.toMatch(
      /hair/i,
    );
  });

  it('comes after the face in both styles', () => {
    const tags = appearanceFor(toAppearance(WITH_HAIR));
    expect(tags.indexOf('strong jaw')).toBeLessThan(
      tags.indexOf('dark brown hair'),
    );

    const prose = appearanceFor(toAppearance(WITH_HAIR), [], 'prose');
    expect(prose.indexOf('strong jaw')).toBeLessThan(
      prose.indexOf('Dark brown hair'),
    );
  });

  it('comes before the permanent marks', () => {
    const tags = appearanceFor(toAppearance(WITH_HAIR));

    expect(tags.indexOf('dark brown hair')).toBeLessThan(
      tags.indexOf('thin scar'),
    );
  });

  it('says the word hair once when the field already said it', () => {
    const prose = appearanceFor(toAppearance(WITH_HAIR), [], 'prose');

    expect(prose.match(/hair/gi)?.length).toBe(1);
  });

  it('adds the noun when the field left it out', () => {
    const bare = toAppearance({ ...ANDREA, hair: 'auburn, worn long' });

    expect(appearanceFor(bare)).toMatch(/auburn, worn long hair/);
    expect(appearanceFor(bare, [], 'prose')).toMatch(
      /Auburn, worn long hair\./,
    );
  });

  it('drops a label the value repeated back', () => {
    const labelled = toAppearance({
      ...ANDREA,
      hair: 'hair: blonde and short',
    });

    expect(appearanceFor(labelled)).toMatch(/blonde and short hair/);
    expect(appearanceFor(labelled)).not.toMatch(/hair: /);
  });

  it('is overridden in position by a current life fact', () => {
    const prompt = appearanceFor(toAppearance(WITH_HAIR), [
      'recently cut very short and bleached',
    ]);

    expect(prompt.indexOf('dark brown hair')).toBeLessThan(
      prompt.indexOf('bleached'),
    );
  });
});
