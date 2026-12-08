import {
  PhotoPromptService,
  PHOTO_PROSE,
  hasIdentityToken,
  introducedPlaces,
  withIdentityToken,
} from './photo-prompt.service';

const CAPTION =
  'The image is a candid portrait with a shallow depth of field, captured in available light rather than under studio conditions. A woman sits at a cafe table beside a tall window, her upper body filling most of the frame, turned three quarters towards the camera with her gaze meeting the viewer. Her skin shows natural texture across her nose and cheeks. She wears a pale denim jacket, slightly oversized, open over a plain white top; the denim is worn soft at the collar and the stitching catches the light. One forearm rests on the pale wood of the table, a white cup near her hand, a faint ring of condensation on the surface beside it. Flat overcast daylight enters from camera left through the glass, wrapping her face with soft shadow beneath the jawline and leaving a gentle highlight along the cheekbone. Behind her the interior falls into smooth bokeh: the warm blur of wooden tables and beyond the window the muted greys of a street. The composition is tight and uncluttered, with negative space to her right.';

const BRIEF = {
  prompt: 'a cafe portrait in a denim jacket beside a window',
  subject: 'self' as const,
  fit: 'dressed' as const,
};
const fixture = (output = CAPTION) => {
  const llm = { chat: jest.fn().mockResolvedValue(output) };
  return { llm, service: new PhotoPromptService(llm as never) };
};

describe('the shared photographic prose writer', () => {
  it('requests full caption prose and preserves the stated clothing coverage', async () => {
    const { service, llm } = fixture();
    const abort = new AbortController();
    const result = await service.enhance(BRIEF, abort.signal);
    expect(result).toContain('the stitching catches the light');
    expect(result).toContain(
      'The subject is fully clothed in loose, relaxed-fit clothing of thick, heavyweight fabric',
    );
    expect(llm.chat).toHaveBeenCalledWith(
      PHOTO_PROSE,
      [{ role: 'user', content: JSON.stringify(BRIEF) }],
      expect.objectContaining({
        signal: abort.signal,
        maxRetries: 2,
        timeoutMs: 180000,
      }),
    );
  });

  describe('what is on the legs', () => {
    const ENDS =
      'The subject is fully clothed in loose, relaxed-fit clothing of thick, heavyweight fabric';

    it('adds trousers when the rewrite names nothing on the legs', async () => {
      const { service } = fixture();
      const result = await service.enhance(BRIEF);
      expect(result.endsWith(`${ENDS}, with full-length trousers.`)).toBe(true);
    });

    it('leaves the legs to the rewrite when it names them', async () => {
      const { service } = fixture(
        CAPTION.replace(
          'open over a plain white top',
          'open over a plain white top and faded straight-leg jeans',
        ),
      );
      const result = await service.enhance(BRIEF);
      expect(result.endsWith(`${ENDS}.`)).toBe(true);
      expect(result).not.toMatch(/trousers/);
    });

    it('refuses a rewrite that dropped what the brief put on the legs', async () => {
      const { service } = fixture();
      await expect(
        service.enhance({
          ...BRIEF,
          prompt: `${BRIEF.prompt} and a long skirt`,
        }),
      ).rejects.toThrow(/legs/);
    });
  });

  it.each([
    'a selfie, denim jacket, window light',
    '',
    CAPTION.replaceAll('. ', '.\n'),
  ])(
    'rejects missing detail or invalid paragraph structure rather than sending the old brief',
    async (output) => {
      const { service } = fixture(output);
      await expect(service.enhance(BRIEF)).rejects.toThrow(/detailed prose/);
    },
  );

  it('requires the adapter identity token to survive the rewrite', async () => {
    await expect(
      fixture().service.enhance({ ...BRIEF, identityToken: 'identity_123' }),
    ).rejects.toThrow(/identity token/);
    const result = await fixture(
      CAPTION.replace('A woman', 'identity_123'),
    ).service.enhance({ ...BRIEF, identityToken: 'identity_123' });
    expect(result).toContain('identity_123');
  });

  it('puts the trained word back when the rewrite kept only its noun', async () => {
    const selfie = `A tall athletic woman with the build of a volleyball player takes a casual selfie, the phone held a little above eye level. ${CAPTION}`;
    const result = await fixture(selfie).service.enhance({
      ...BRIEF,
      identityToken: 'avatok woman',
    });

    expect(result).toMatch(
      /^A tall athletic avatok woman with the build of a volleyball player/,
    );
  });

  it('still rejects a rewrite whose subject it cannot name', async () => {
    await expect(
      fixture(
        CAPTION.replace('A woman sits', 'A woman identified as avatok sits'),
      ).service.enhance({ ...BRIEF, identityToken: 'avatok woman' }),
    ).rejects.toThrow(/identity token/);
  });

  it('says where the token goes without assuming who it names', () => {
    const line = PHOTO_PROSE.split('\n').find((l) =>
      l.includes('identityToken'),
    );
    expect(line).toMatch(/Begin the paragraph with it/);
    expect(line).not.toMatch(/\b(she|her|he|him|his|woman|man)\b/i);
  });
  it('does not add a clothing sentence to a scene photo', async () => {
    const { service } = fixture();
    expect(await service.enhance({ ...BRIEF, subject: 'scene' })).toBe(CAPTION);
  });

  it('stops before the provider call when canceled', async () => {
    const { service, llm } = fixture();
    const abort = new AbortController();
    abort.abort();
    await expect(service.enhance(BRIEF, abort.signal)).rejects.toThrow();
    expect(llm.chat).not.toHaveBeenCalled();
  });

  it('propagates provider failure rather than returning a half-written prompt', async () => {
    const { service, llm } = fixture();
    llm.chat.mockRejectedValueOnce(new Error('provider unavailable'));
    await expect(service.enhance(BRIEF)).rejects.toThrow(
      'provider unavailable',
    );
  });

  it('accepts a caption of any length', async () => {
    const long = `${CAPTION} ${CAPTION} ${CAPTION}`;
    const { service } = fixture(long);

    await expect(service.enhance(BRIEF)).resolves.toContain(
      'the stitching catches the light',
    );
  });

  it('rejects a rewrite shorter than the brief it was given', async () => {
    const { service } = fixture('A woman. At a table. By a window. In light.');

    await expect(
      service.enhance({
        ...BRIEF,
        prompt: CAPTION,
      }),
    ).rejects.toThrow(/detailed prose paragraph/);
  });

  it('accepts a short rewrite of a shorter brief', async () => {
    const { service } = fixture(
      'A white cup sits on pale wood. The light is flat and comes from the left. Behind it the room falls out of focus. Nothing else is in the frame.',
    );

    await expect(
      service.enhance({
        ...BRIEF,
        subject: 'scene',
        prompt: 'my coffee, morning light',
      }),
    ).resolves.toContain('A white cup');
  });

  it('rejects a rewrite that moved her somewhere the brief never mentioned', async () => {
    const { service } = fixture(
      CAPTION.replace('beside a tall window', 'at the Eiffel Tower'),
    );

    await expect(service.enhance(BRIEF)).rejects.toThrow(/Eiffel Tower/);
  });
});

describe('hasIdentityToken', () => {
  it.each([
    ['Sumin smiles at the camera.', 'Sumin', true],
    ["An avatok woman's phone catches the light.", 'avatok woman', true],

    ['A Suminette smiles at the camera.', 'Sumin', false],
    ['Suminé smiles at the camera.', 'Sumin', false],
    ['A sumin smiles at the camera.', 'Sumin', false],
  ])('%s has %s: %s', (prose, token, expected) => {
    expect(hasIdentityToken(prose, token)).toBe(expected);
  });
});

describe('withIdentityToken', () => {
  it('leaves a rewrite that kept the token alone', () => {
    const prose = 'An avatok woman takes a selfie. Light falls from the left.';
    expect(withIdentityToken(prose, 'avatok woman')).toBe(prose);
  });

  it('puts the word in front of the noun the caption opens on', () => {
    expect(
      withIdentityToken(
        'A tall athletic woman with the volleyball build takes a selfie. The woman smiles.',
        'avatok woman',
      ),
    ).toBe(
      'A tall athletic avatok woman with the volleyball build takes a selfie. The woman smiles.',
    );
  });

  it.each([
    ['A woman sits by the window.', 'avatok woman', 'An avatok woman sits'],
    [
      'a woman sits by the window.',
      'imogentok woman',
      'an imogentok woman sits',
    ],
    [
      'An older woman sits by the window.',
      'brielletok woman',
      'An older brielletok woman sits',
    ],
    [
      'A woman sits by the window.',
      'brielletok woman',
      'A brielletok woman sits',
    ],
    ['The woman sits by the window.', 'avatok woman', 'The avatok woman sits'],
    [
      'A tall, athletic Woman sits by the window.',
      'avatok woman',
      'A tall, athletic avatok woman sits',
    ],
  ])(
    'makes the article agree with the word now after it: %s',
    (prose, token, expected) => {
      expect(withIdentityToken(prose, token)).toMatch(
        new RegExp(`^${expected}`),
      );
    },
  );

  it.each([
    ['Avatok  woman takes a selfie.', 'avatok woman', 'avatok woman takes'],
    ['Darekgomes takes a casual selfie.', 'darekgomes', 'darekgomes takes'],
  ])('puts a re-cased token back as trained: %s', (prose, token, expected) => {
    expect(withIdentityToken(prose, token)).toMatch(new RegExp(`^${expected}`));
  });

  it('puts a bare token in front of the noun the caption opens on', () => {
    expect(
      withIdentityToken(
        'A young woman takes a casual smartphone selfie.',
        'rwcdawn',
      ),
    ).toBe('A young rwcdawn woman takes a casual smartphone selfie.');
  });

  it.each([
    ['A woman identified as hannahtok holds her phone.', 'hannahtok woman'],
    ['avatok, a tall woman, takes a selfie.', 'avatok woman'],

    ['A tall athlete takes a selfie.', 'avatok woman'],
    ['A casual smartphone selfie shows a woman.', 'rlyaspen'],

    ['Behind her, a woman waits by the door.', 'avatok woman'],
    ["A woman's reflection appears in a poster.", 'avatok woman'],
    ['A woman-shaped sculpture stands by the door.', 'avatok woman'],

    ['A photograph featuring another woman hangs behind her.', 'avatok woman'],
    ['A mirror reflects another woman behind her.', 'avatok woman'],
    ["A friend's young woman companion leans in.", 'avatok woman'],

    ['A young woman statue stands behind her.', 'avatok woman'],
    ['A woman‑shaped sculpture stands by the door.', 'avatok woman'],

    ['A man and a woman take a selfie.', 'avatok woman'],
    ['A woman and a man take a selfie.', 'avatok woman'],
    ['A man and a woman take a selfie.', 'rwcdawn'],

    ['A woman takes a selfie.', 'x7 y2 woman'],
  ])('refuses what it cannot place exactly: %s', (prose, token) => {
    expect(withIdentityToken(prose, token)).toBeNull();
  });
});
describe('introducedPlaces', () => {
  const brief = 'a cafe portrait in a denim jacket beside a window';

  it('ignores an ordinary room', () => {
    expect(
      introducedPlaces(
        'She sits in her kitchen, smiling toward the camera.',
        brief,
      ),
    ).toEqual([]);
  });

  it('does not mistake a garment for a place', () => {
    expect(
      introducedPlaces('She sits in a denim jacket beside a window.', brief),
    ).toEqual([]);
  });

  it('catches a named landmark however much ordinary detail surrounds it', () => {
    expect(
      introducedPlaces(
        'She stands at the Eiffel Tower, holding a coffee in her hand.',
        brief,
      ),
    ).toEqual(['Eiffel Tower']);
  });

  it('catches a bare place name', () => {
    expect(introducedPlaces('A warm afternoon in Barcelona.', brief)).toEqual([
      'Barcelona',
    ]);
  });

  it('allows a place the brief already named, since the gate has seen it', () => {
    expect(
      introducedPlaces(
        'Afternoon light in Brighton, the pier behind her.',
        'a selfie in Brighton',
      ),
    ).toEqual([]);
  });

  it('does not read a day or a month as somewhere to stand', () => {
    expect(
      introducedPlaces('Taken on Sunday, late in December.', brief),
    ).toEqual([]);
  });

  it('does not flag a capitalised name used as the subject', () => {
    expect(
      introducedPlaces('Dawn leans against the counter, laughing.', brief),
    ).toEqual([]);
  });
});
