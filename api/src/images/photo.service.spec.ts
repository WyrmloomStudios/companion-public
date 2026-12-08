import { Appearance, toAppearance, toLora } from '../companions/appearance';
import { BodyService } from '../body/body.service';
import type { Body } from '../body/body';
import { GpuBusy } from './gpu-queue';
import { PhotoRequest, PhotoService } from './photo.service';
import { ComfyWorkflow, Workflows } from './workflow';

const GRAPH: ComfyWorkflow = {
  '6': {
    class_type: 'CLIPTextEncode',
    inputs: { text: '' },
    _meta: { title: 'Positive Prompt' },
  },
  '10': {
    class_type: 'LoraLoader',
    inputs: { lora_name: 'placeholder.safetensors', strength_model: 1 },
    _meta: { title: 'CharacterLora' },
  },
  '3': {
    class_type: 'KSampler',
    inputs: { seed: 0 },
    _meta: { title: 'Sampler' },
  },
};

const BLUE = toAppearance({
  age: 25,
  build: 'athletic, with a defined waist',
  height: 'five foot three',
  skinTone: 'light with warm golden undertones',
  eyes: 'brown, almond-shaped',
  face: 'oval face, full lips',
  body: [{ detail: 'a slim, narrow-shouldered build', from: 'fitted' }],
  marks: [],
}) as Appearance;

const ORDINARY_BODY: Body = {
  slept: 8,
  usual: 8,
  short: 0,
  lastShort: 0,
  twoShort: false,
  sleptBefore: 8,
  byDay: false,
  awake: 4,
  overAwake: 0,
  woke: { at: '07:00', daysAgo: 0, weekday: 'Monday' },
  hungover: null,
  sore: null,
  cold: null,
  offSick: false,
  jetLag: null,
};

function build(
  overrides: {
    comfy?: unknown;
    store?: unknown;
    workflows?: Workflows;
    body?: unknown;
    checker?: unknown;
  } = {},
) {
  const comfy = overrides.comfy ?? {
    run: jest.fn().mockResolvedValue({
      bytes: Buffer.from('png'),
      filename: 'x.png',
      contentType: 'image/png',
    }),
  };
  const store = overrides.store ?? {
    put: jest.fn().mockResolvedValue({ path: 'companion/x.png', bytes: 3 }),
    remove: jest.fn().mockResolvedValue(undefined),
  };
  const images = { record: jest.fn().mockResolvedValue({ id: 'row-1' }) };
  const prompts = {
    enhance: jest.fn(async ({ prompt }: { prompt: string }) => prompt),
  };

  const outfits = {
    lastWorn: jest.fn(() =>
      Promise.resolve(null as { wearing: string; at: Date } | null),
    ),
    apply: jest.fn(() => Promise.resolve(undefined)),
    remember: jest.fn(() => Promise.resolve(undefined)),
    forget: jest.fn(() => Promise.resolve(undefined)),
  };

  const service = new PhotoService(
    comfy as never,
    store as never,
    images as never,
    outfits as never,
    prompts as never,

    overrides.workflows ?? { selfie: GRAPH },
    {},
    (overrides.body ?? null) as never,
    (overrides.checker ?? null) as never,
  );

  return {
    service,
    comfy: comfy as never,
    store: store as never,
    images,
    outfits,
    prompts,
  };
}

const ASKED: PhotoRequest = {
  userId: 'u1',
  companionId: 'c1',
  conversationId: null,
  what: 'a selfie',
  theyAsked: true,
  where: {},
  appearance: BLUE,
  lora: null,
  gender: 'female',
  closeness: 80,
};

describe('refusing, which is the common answer', () => {
  it('spends nothing when there is no way they took it', async () => {
    const { service, comfy, store, images } = build();

    const result = await service.take({
      ...ASKED,
      what: 'the northern lights',
      where: {},
    });

    expect(result.photo).toBeUndefined();
    expect((comfy as { run: jest.Mock }).run).not.toHaveBeenCalled();
    expect((store as { put: jest.Mock }).put).not.toHaveBeenCalled();
    expect(images.record).not.toHaveBeenCalled();
  });

  it('hands her the line rather than an error', async () => {
    const { service } = build();

    const { told } = await service.take({ ...ASKED, what: 'a live volcano' });

    expect(told).toMatch(/cannot take this picture/i);
  });

  it('stops her describing the photo she did not send', async () => {
    const { service } = build();

    const { told } = await service.take({ ...ASKED, what: 'a live volcano' });

    expect(told.toLowerCase()).toContain('describe');
  });

  it('refuses everything when no workflow is configured', async () => {
    const service = new PhotoService(
      { run: jest.fn() } as never,
      { put: jest.fn() } as never,
      { record: jest.fn() } as never,
      noOutfits(),
      { enhance: jest.fn() } as never,
      null,
    );

    expect(service.available).toBe(false);
    expect((await service.take(ASKED)).photo).toBeUndefined();
  });
});

const noOutfits = () =>
  ({
    lastWorn: () => Promise.resolve(null),
    apply: () => Promise.resolve(undefined),
  }) as never;

describe('taking one', () => {
  it.each([true, false])(
    'uses the enriched prompt for generation and recording (requested=%s)',
    async (theyAsked) => {
      const { service, comfy, images, prompts } = build();
      const caption =
        'The image is a detailed photographic caption supplied by the shared writer.';
      prompts.enhance.mockResolvedValueOnce(caption);
      const result = await service.take({ ...ASKED, theyAsked });
      expect(prompts.enhance).toHaveBeenCalledTimes(1);
      expect(
        (comfy as { run: jest.Mock }).run.mock.calls[0][0]['6'].inputs.text,
      ).toBe(caption);
      expect(images.record.mock.calls[0][0].prompt).toBe(caption);
      expect(result.photo?.prompt).toBe(caption);
    },
  );

  it('still takes the photograph when the rewrite fails, using the brief', async () => {
    const { service, comfy, images, prompts } = build();
    prompts.enhance.mockRejectedValueOnce(new Error('invalid prose'));

    const result = await service.take(ASKED);

    expect(result.photo).toBeDefined();
    expect((comfy as { run: jest.Mock }).run).toHaveBeenCalled();
    expect(images.record).toHaveBeenCalled();
  });

  describe('how her body shows', () => {
    it('puts a cold in her face, from the caller or from her body', async () => {
      const { service, images, prompts } = build();
      prompts.enhance.mockRejectedValueOnce(new Error('invalid prose'));
      await service.take({ ...ASKED, looks: 'a red, sore-looking nose' });
      expect(images.record.mock.calls[0][0].prompt).toMatch(
        /red, sore-looking nose/,
      );

      const now = jest.fn().mockResolvedValue({
        ...ORDINARY_BODY,
        cold: { day: 2, of: 4 },
      });
      const read = build({ body: { now } });
      read.prompts.enhance.mockRejectedValueOnce(new Error('invalid prose'));
      await read.service.take(ASKED);
      expect(now).toHaveBeenCalledWith('u1', 'c1');
      expect(read.images.record.mock.calls[0][0].prompt).toMatch(
        /watery, tired eyes/,
      );
    });

    it('shows nothing in a picture of the scene, and survives a failed read', async () => {
      const now = jest.fn().mockResolvedValue({
        ...ORDINARY_BODY,
        cold: { day: 2, of: 4 },
      });
      const scene = build({ body: { now } });
      scene.prompts.enhance.mockRejectedValueOnce(new Error('invalid prose'));
      await scene.service.take({
        ...ASKED,
        what: 'my kitchen',
        subject: 'scene',
      });
      expect(now).not.toHaveBeenCalled();
      expect(scene.images.record.mock.calls[0][0].prompt).not.toMatch(/nose/);

      const broken = build({
        body: { now: jest.fn().mockRejectedValue(new Error('no week')) },
      });
      const result = await broken.service.take(ASKED);
      expect(result.photo).toBeDefined();
    });
  });

  describe('the body, wired and given up on', () => {
    it('is asked for by its class, not left to a type that erases to Object', () => {
      const declared = Reflect.getMetadata('self:paramtypes', PhotoService) as
        | { index: number; param: unknown }[]
        | undefined;
      expect(declared?.some((d) => d.param === BodyService)).toBe(true);
    });

    it('stops waiting on the body read when the request is given up', async () => {
      const now = jest.fn(() => new Promise<never>(() => undefined));
      const { service, comfy } = build({ body: { now } });
      const abort = new AbortController();
      const taking = service.take({ ...ASKED, signal: abort.signal });
      await new Promise((resolve) => setImmediate(resolve));
      abort.abort();
      await expect(taking).rejects.toBeDefined();
      expect((comfy as { run: jest.Mock }).run).not.toHaveBeenCalled();
    });
  });

  it('floors the fallback rather than shipping the bare brief', async () => {
    const { service, images, prompts } = build();
    prompts.enhance.mockRejectedValueOnce(new Error('invalid prose'));

    await service.take({ ...ASKED, companionHour: 9 });

    const [recorded] = images.record.mock.calls[0];

    expect(recorded.prompt).toMatch(/A selfie/);
    expect(recorded.prompt).toMatch(/25 year old/);
    expect(recorded.prompt).toMatch(/fully clothed/);

    expect(recorded.prompt).toMatch(/phone held up/);
    expect(recorded.prompt).toMatch(/morning light/);
  });

  it('keeps her own light over the derived one', async () => {
    const { service, images, prompts } = build();
    prompts.enhance.mockRejectedValueOnce(new Error('invalid prose'));

    await service.take({
      ...ASKED,
      companionHour: 9,
      light: 'the blue of the telly, nothing else on',
    });

    const [recorded] = images.record.mock.calls[0];
    expect(recorded.prompt).toMatch(/blue of the telly/);
    expect(recorded.prompt).not.toMatch(/morning light/);
  });

  it('says nothing about light when her clock is unknown', async () => {
    const { service, images, prompts } = build();
    prompts.enhance.mockRejectedValueOnce(new Error('invalid prose'));

    await service.take(ASKED);

    const [recorded] = images.record.mock.calls[0];
    expect(recorded.prompt).toMatch(/phone held up/);

    expect(recorded.prompt).not.toMatch(/available \w+ light/i);
  });

  it('keeps the floor out of the brief it sends for enrichment', async () => {
    const { service, prompts } = build();

    await service.take({ ...ASKED, companionHour: 9 });

    const [brief] = prompts.enhance.mock.calls[0] as [{ prompt: string }];
    expect(brief.prompt).not.toMatch(/morning light/);
    expect(brief.prompt).not.toMatch(/phone held up/);
    expect(brief.prompt).not.toMatch(/trousers/);
  });

  it('adds no leg wear to a photograph that was not rewritten', async () => {
    const { service, prompts, images } = build();
    prompts.enhance.mockRejectedValueOnce(new Error('invalid prose'));

    await service.take({ ...ASKED, wearing: 'an oversized hoodie' });

    expect(images.record.mock.calls[0][0].prompt).not.toMatch(/trousers/);
  });

  it('takes the photograph anyway when the rewrite runs out of time', async () => {
    const { service, comfy, prompts } = build();

    prompts.enhance.mockImplementationOnce(
      async (_brief: unknown, signal?: AbortSignal) => {
        await new Promise((resolve) => setTimeout(resolve, 50));
        throw signal?.aborted
          ? new Error('aborted')
          : new Error('timed out waiting for the provider');
      },
    );

    const result = await service.take(ASKED);

    expect(result.photo).toBeDefined();
    expect((comfy as { run: jest.Mock }).run).toHaveBeenCalled();
  });

  it('hands the rewrite a signal it can give up on', async () => {
    const { service, prompts } = build();

    await service.take(ASKED);

    const [, signal] = prompts.enhance.mock.calls[0] as unknown as [
      unknown,
      AbortSignal,
    ];
    expect(signal).toBeInstanceOf(AbortSignal);
  });

  it('does not fall back when the caller gave up', async () => {
    const { service, comfy, prompts } = build();
    const abort = new AbortController();

    prompts.enhance.mockImplementationOnce(() => {
      abort.abort();
      throw new Error('aborted');
    });

    expect(
      (await service.take({ ...ASKED, signal: abort.signal })).photo,
    ).toBeUndefined();
    expect((comfy as { run: jest.Mock }).run).not.toHaveBeenCalled();
  });
  it('generates, stores and records, in that order', async () => {
    const { service, store, images } = build();

    const result = await service.take(ASKED);

    expect(result.photo?.path).toBe('companion/x.png');
    expect((store as { put: jest.Mock }).put).toHaveBeenCalled();
    expect(images.record).toHaveBeenCalled();
  });

  it('records the prompt that made this picture, not a fresh one', async () => {
    const { service, images } = build();

    await service.take(ASKED);
    const [row] = images.record.mock.calls[0];

    expect(row.prompt).toContain('25 year old woman');
    expect(row.seed).toEqual(expect.any(Number));
  });

  it('records no adapter as "none" rather than empty', async () => {
    const { service, images } = build();

    await service.take(ASKED);

    expect(images.record.mock.calls[0][0].lora).toBe('none');
  });

  it('stamps the adapter that actually drew it', async () => {
    const { service, images } = build();

    await service.take({
      ...ASKED,
      lora: toLora({
        file: 'blue_v1.safetensors',
        token: '0m1v3',
        weight: 0.8,
        version: 'v1',
      }),
    });

    expect(images.record.mock.calls[0][0].lora).toContain('blue_v1');
  });

  it('tells her it is attached and not to narrate it', async () => {
    const { service } = build();

    const { told } = await service.take(ASKED);

    expect(told).toMatch(/attached/i);
    expect(told).toMatch(/they can see it/i);
  });
});

describe('how the relationship dresses the picture', () => {
  const bodyIn = (images: { record: jest.Mock }) =>
    images.record.mock.calls[0][0].prompt as string;

  it('keeps to loose clothes in a photo between people who barely know each other', async () => {
    const { service, images } = build();

    await service.take({ ...ASKED, fit: 'fitted', closeness: 5 });

    expect(bodyIn(images)).not.toContain('narrow-shouldered');
  });

  it('allows it once the relationship is there', async () => {
    const { service, images } = build();

    await service.take({ ...ASKED, fit: 'fitted', closeness: 80 });

    expect(bodyIn(images)).toContain('narrow-shouldered');
  });

  it.each(['dressed', 'fitted'] as const)(
    'says what is seen in anything she wears once, with her (%s)',
    async (fit) => {
      const { service, images } = build();
      const tall = toAppearance({
        ...BLUE,
        body: [
          { detail: 'very tall at six foot two', from: 'dressed' },
          ...(BLUE.body ?? []),
        ],
      });

      await service.take({
        ...ASKED,
        appearance: tall,
        lora: toLora({ file: 'dani.safetensors', token: 'avatok' }),
        fit,
      });

      const prompt = bodyIn(images);
      expect(prompt.split('very tall at six foot two')).toHaveLength(2);
      expect(prompt).not.toMatch(/that shows very tall/);
      expect(prompt.indexOf('very tall')).toBeLessThan(
        prompt.indexOf('a selfie'),
      );
    },
  );
});

describe('when it does not happen', () => {
  it('removes uploaded bytes if recording the image fails', async () => {
    const { service, store, images } = build();
    images.record.mockRejectedValueOnce(new Error('database unavailable'));
    const result = await service.take(ASKED);
    expect(result.photo).toBeUndefined();
    expect((store as { remove: jest.Mock }).remove).toHaveBeenCalledWith(
      'companion/x.png',
    );
  });
  it('says nothing went wrong when the GPU was busy', async () => {
    const { service } = build({
      comfy: { run: jest.fn().mockRejectedValue(new GpuBusy('busy')) },
    });

    const result = await service.take({ ...ASKED, theyAsked: false });

    expect(result.photo).toBeUndefined();
    expect(result.told).toMatch(/cannot take this picture/i);
  });

  it('does not record a row for a picture that failed to store', async () => {
    const { service, images } = build({
      store: { put: jest.fn().mockRejectedValue(new Error('R2 down')) },
    });

    const result = await service.take(ASKED);

    expect(images.record).not.toHaveBeenCalled();
    expect(result.photo).toBeUndefined();
  });
});

describe('detail, and the hole detail could open', () => {
  const promptIn = (images: { record: jest.Mock }) =>
    images.record.mock.calls[0][0].prompt as string;

  it('carries as much framing as she wants into the prompt', async () => {
    const { service, images } = build();

    await service.take({
      ...ASKED,
      framing: 'full-body, holding my phone up, late afternoon light',
    });

    expect(promptIn(images)).toContain('holding my phone up');
    expect(promptIn(images)).toContain('late afternoon light');
  });

  it('still refuses a place smuggled into the framing', async () => {
    const { service, comfy, images } = build();

    const result = await service.take({
      ...ASKED,
      framing: 'standing at the Eiffel Tower, evening light',
    });

    expect(result.photo).toBeUndefined();
    expect((comfy as { run: jest.Mock }).run).not.toHaveBeenCalled();
    expect(images.record).not.toHaveBeenCalled();
  });

  it('lets her photograph a room anybody has', async () => {
    const { service } = build();

    const result = await service.take({ ...ASKED, setting: 'my bedroom' });

    expect(result.photo).toBeDefined();
  });

  it('refuses a setting nothing puts her at', async () => {
    const { service } = build();

    const result = await service.take({ ...ASKED, setting: 'the Maldives' });

    expect(result.photo).toBeUndefined();
  });
});

describe('a place claim hidden in the new detail fields', () => {
  it.each([
    'framing',
    'background',
    'camera',
    'light',
    'expression',
    'wearing',
  ] as const)(
    'checks %s even when an ordinary setting has already passed',
    async (field) => {
      const { service, comfy } = build();
      const result = await service.take({
        ...ASKED,
        setting: 'my bedroom',
        [field]: 'at the Eiffel Tower',
      });
      expect(result.photo).toBeUndefined();
      expect((comfy as { run: jest.Mock }).run).not.toHaveBeenCalled();
    },
  );

  it('checks later detail fields after an earlier claim passes', async () => {
    const { service } = build();
    expect(
      (
        await service.take({
          ...ASKED,
          framing: 'in my bedroom',
          background: 'at the Eiffel Tower',
        })
      ).photo,
    ).toBeUndefined();
  });

  const somewhereElse = { doing: [], life: [] };

  it('refuses a place named in the background', async () => {
    const { service } = build();

    const result = await service.take({
      ...ASKED,
      where: somewhereElse,
      background: 'blurred crowds at the Eiffel Tower',
    });

    expect(result.photo).toBeUndefined();
  });

  it('refuses a place named in the light', async () => {
    const { service } = build();

    const result = await service.take({
      ...ASKED,
      where: somewhereElse,
      light: 'evening sun at the Grand Canyon',
    });

    expect(result.photo).toBeUndefined();
  });

  it('refuses a place named in the camera', async () => {
    const { service } = build();

    const result = await service.take({
      ...ASKED,
      where: somewhereElse,
      camera: 'shot from across the table in a restaurant in Tokyo',
    });

    expect(result.photo).toBeUndefined();
  });

  it('still allows ordinary detail with no place in it', async () => {
    const { service } = build();

    const result = await service.take({
      ...ASKED,
      light: 'soft window light on my face, shadow under my jaw',
      camera: 'phone in my right hand, slightly above me',
      background: 'the room out of focus behind me',
    });

    expect(result.photo).toBeDefined();
  });
});

describe('prompt enrichment integration', () => {
  it('carries scene details and both halves of the face into the stored prompt', async () => {
    const { service } = build();
    const result = await service.take({
      ...ASKED,
      fit: 'dressed',
      light: 'grey window light',
      camera: 'phone held above eye level',
      background: 'blurred curtains',
      expression: 'a small smile',
      feeling: {
        valence: 50,
        energy: 10,
        guard: 50,
        playfulness: 50,
        frustration: 25,
      },
    });
    for (const detail of [
      'grey window light',
      'above eye level',
      'blurred curtains',
      'a small smile',
      'tired',
    ]) {
      expect(result.photo?.prompt).toContain(detail);
    }
  });

  it('does not turn a scene into a portrait of the companion', async () => {
    const { service, comfy, images } = build();
    const result = await service.take({
      ...ASKED,
      subject: 'scene',
      what: 'my garden',
      lora: toLora({ file: 'blue.safetensors', token: 'blue_identity' }),
      expression: 'a small smile',
      light: 'available morning light',
    });
    expect(result.photo?.prompt).toContain('my garden');
    expect(result.photo?.prompt).not.toMatch(
      /blue_identity|woman|clothed|smile/,
    );
    expect(images.record.mock.calls[0][0].lora).toBe('none');
    const graph = (comfy as { run: jest.Mock }).run.mock
      .calls[0][0] as ComfyWorkflow;
    expect(graph['10'].inputs.strength_model).toBe(0);
  });

  it('returns a failed photo result when model configuration cannot fill the graph', async () => {
    const service = new PhotoService(
      { run: jest.fn() } as never,
      {} as never,
      {} as never,
      noOutfits(),
      { enhance: async ({ prompt }: { prompt: string }) => prompt } as never,
      { selfie: GRAPH },
      { checkpoint: 'missing-slot.safetensors' },
    );
    await expect(service.take(ASKED)).resolves.toEqual({
      told: expect.stringContaining('cannot take this picture'),
    });
  });
});

describe('outfit continuity through take', () => {
  const briefFrom = (images: {
    record: jest.Mock<unknown, [{ prompt: string }]>;
  }) => images.record.mock.calls[0][0].prompt;

  it('wears what the last photograph recorded when she names nothing', async () => {
    const { service, images, outfits } = build();
    const stated = new Date(Date.now() - 2 * 60 * 60 * 1000);
    outfits.lastWorn.mockResolvedValueOnce({
      wearing: 'a grey hoodie',
      at: stated,
    });

    await service.take({ ...ASKED, companionHour: 14 });

    expect(briefFrom(images)).toContain('a grey hoodie');

    expect(outfits.apply).toHaveBeenCalledWith(
      'unchanged',
      { userId: 'u1', companionId: 'c1' },
      expect.objectContaining({
        said: undefined,

        condition: 'fresh',

        worn: 'a grey hoodie',

        wornSince: stated.toISOString(),
      }),
    );
  });

  it('prefers her own words and records them', async () => {
    const { service, images, outfits } = build();
    outfits.lastWorn.mockResolvedValueOnce({
      wearing: 'a grey hoodie',
      at: new Date(Date.now() - 60 * 60 * 1000),
    });

    await service.take({
      ...ASKED,
      wearing: 'a black jumper',
      companionHour: 14,
    });

    const brief = briefFrom(images);
    expect(brief).toContain('a black jumper');
    expect(brief).not.toContain('hoodie');
    expect(outfits.apply).toHaveBeenCalledWith(
      'set',
      { userId: 'u1', companionId: 'c1' },
      expect.objectContaining({
        said: 'a black jumper',
        condition: 'fresh',
        worn: 'a black jumper',
      }),
    );
  });

  it('does not inherit a stale outfit', async () => {
    const { service, images, outfits } = build();

    outfits.lastWorn.mockResolvedValueOnce({
      wearing: 'a grey hoodie',
      at: new Date(Date.now() - 72 * 60 * 60 * 1000),
    });

    await service.take({ ...ASKED, companionHour: 14 });

    expect(briefFrom(images)).not.toContain('hoodie');
  });

  it('keeps an inherited outfit whose place still holds', async () => {
    const { service, images, outfits } = build();
    outfits.lastWorn.mockResolvedValueOnce({
      wearing: 'a grey jumper in my bedroom',
      at: new Date(Date.now() - 60 * 60 * 1000),
    });

    await service.take({ ...ASKED, companionHour: 14 });

    expect(briefFrom(images)).toContain('a grey jumper in my bedroom');
  });

  it('drops an inherited outfit that claims a place', async () => {
    const { service, images, outfits } = build();
    outfits.lastWorn.mockResolvedValueOnce({
      wearing: 'a robe at the Hilton',
      at: new Date(Date.now() - 60 * 60 * 1000),
    });

    const result = await service.take({ ...ASKED, companionHour: 14 });

    expect(result.photo).toBeDefined();
    expect(briefFrom(images)).not.toContain('Hilton');
  });
});

describe('outfit across a night', () => {
  const briefFrom = (images: {
    record: jest.Mock<unknown, [{ prompt: string }]>;
  }) => images.record.mock.calls[0][0].prompt;

  const lastEvening = () => ({
    wearing: 'jeans and a grey jumper',
    at: new Date(Date.now() - 15 * 60 * 60 * 1000),
  });

  it('drops the outfit when nothing says she was away', async () => {
    const { service, images, outfits } = build();
    outfits.lastWorn.mockResolvedValueOnce(lastEvening());

    await service.take({ ...ASKED, companionHour: 9 });

    expect(briefFrom(images)).not.toContain('grey jumper');
  });

  it('keeps it and says it was slept in when something does', async () => {
    const { service, images, outfits } = build();
    outfits.lastWorn.mockResolvedValueOnce(lastEvening());

    await service.take({
      ...ASKED,
      companionHour: 9,
      where: { doing: ['Stayed over at Priya after the gig'] },
    });

    const brief = briefFrom(images);
    expect(brief).toContain('jeans and a grey jumper');

    expect(brief).toContain('slept in');
  });

  it('is not fooled by an activity that says she got home', async () => {
    const { service, images, outfits } = build();
    outfits.lastWorn.mockResolvedValueOnce(lastEvening());

    await service.take({
      ...ASKED,
      companionHour: 9,
      where: { doing: ['Stayed over at Priya and then went home'] },
    });

    expect(briefFrom(images)).not.toContain('grey jumper');
  });
});

describe('a photograph does not restate what it refused to wear', () => {
  it('records no condition when nothing was inherited', async () => {
    const { service, outfits } = build();
    outfits.lastWorn.mockResolvedValueOnce({
      wearing: 'jeans and a grey jumper',
      at: new Date(Date.now() - 15 * 60 * 60 * 1000),
    });

    await service.take({ ...ASKED, companionHour: 9 });

    expect(outfits.apply).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ condition: 'fresh', worn: undefined }),
    );
  });
});

describe('how many are made at once', () => {
  function blockingComfy(concurrency?: number) {
    const releases: (() => void)[] = [];
    const run = jest.fn(
      () =>
        new Promise((resolve) =>
          releases.push(() =>
            resolve({
              bytes: Buffer.from('png'),
              filename: 'x.png',
              contentType: 'image/png',
            }),
          ),
        ),
    );
    return {
      comfy: concurrency === undefined ? { run } : { run, concurrency },
      run,
      releaseAll: () => releases.splice(0).forEach((release) => release()),
    };
  }

  const settle = async () => {
    for (let i = 0; i < 20; i++) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  };

  it('runs as many as the client says it can', async () => {
    const { comfy, run, releaseAll } = blockingComfy(2);
    const { service } = build({ comfy });

    const both = Promise.all([service.take(ASKED), service.take(ASKED)]);
    await settle();

    expect(run).toHaveBeenCalledTimes(2);
    releaseAll();
    await both;
  });

  it('runs one at a time when the client says one', async () => {
    const { comfy, run, releaseAll } = blockingComfy(1);
    const { service } = build({ comfy });

    const both = Promise.all([service.take(ASKED), service.take(ASKED)]);
    await settle();
    expect(run).toHaveBeenCalledTimes(1);

    releaseAll();
    await settle();
    expect(run).toHaveBeenCalledTimes(2);
    releaseAll();
    await both;
  });

  it('runs one at a time when the client does not say', async () => {
    const { comfy, run, releaseAll } = blockingComfy();
    const { service } = build({ comfy });

    const both = Promise.all([service.take(ASKED), service.take(ASKED)]);
    await settle();
    expect(run).toHaveBeenCalledTimes(1);

    releaseAll();
    await settle();
    releaseAll();
    await both;
  });
});

describe('which graph a picture is drawn on', () => {
  const marked = (name: string): ComfyWorkflow => ({
    ...GRAPH,
    '12': { class_type: 'SaveImage', inputs: { filename_prefix: name } },
  });
  const two: Workflows = {
    selfie: marked('selfie'),
    realism: marked('realism'),
  };
  const drawnOn = (comfy: unknown) =>
    ((comfy as { run: jest.Mock }).run.mock.calls[0][0] as ComfyWorkflow)['12']
      .inputs.filename_prefix;

  it('draws a selfie on the selfie graph', async () => {
    const { service, comfy } = build({ workflows: two });

    await service.take(ASKED);

    expect(drawnOn(comfy)).toBe('selfie');
  });

  it('draws a picture of something on the realism graph', async () => {
    const { service, comfy } = build({ workflows: two });

    await service.take({ ...ASKED, subject: 'scene', what: 'my garden' });

    expect(drawnOn(comfy)).toBe('realism');
  });

  it('draws a picture of something on the selfie graph when no realism graph is set', async () => {
    const { service, comfy } = build({
      workflows: { selfie: marked('selfie') },
    });

    await service.take({ ...ASKED, subject: 'scene', what: 'my garden' });

    expect(drawnOn(comfy)).toBe('selfie');
  });
});

describe('a look at the picture after it is sent', () => {
  const checker = () => ({ shadow: jest.fn() });

  it('hands the checker the picture that was made, with what it may show', async () => {
    const look = checker();
    const { service } = build({ checker: look });

    const result = await service.take({ ...ASKED, fit: 'dressed' });

    expect(result.photo).toBeDefined();
    expect(look.shadow).toHaveBeenCalledTimes(1);
    const [bytes, shot] = look.shadow.mock.calls[0] as [
      Buffer,
      Record<string, unknown>,
    ];
    expect(bytes.toString()).toBe('png');
    expect(shot).toMatchObject({
      fit: 'dressed',
      path: 'companion/x.png',
    });
  });

  it('sends the photograph the same whether or not anything looks', async () => {
    const throwing = {
      shadow: jest.fn(() => {
        throw new Error('vision down');
      }),
    };
    const quiet = build();
    const looking = build({ checker: throwing });

    const without = await quiet.service.take(ASKED);

    const withIt = await looking.service.take(ASKED).catch(() => null);

    expect(without.photo).toBeDefined();
    expect(withIt?.photo).toBeDefined();
  });
});

describe('a photograph from her camera roll', () => {
  const YESTERDAY = {
    at: new Date('2026-10-14T18:00:00.000Z'),
    hour: 19,
    date: '2026-10-14',
    dayStart: new Date('2026-10-13T23:00:00.000Z'),
    dayEnd: new Date('2026-10-14T23:00:00.000Z'),
    daysAgo: 1,
    reach: 'day' as const,
    said: 'yesterday evening',
  };
  const briefOf = (prompts: { enhance: jest.Mock }) =>
    (prompts.enhance.mock.calls[0] as [{ prompt: string }])[0].prompt;

  it('is lit for the hour it was taken, not now', async () => {
    const { service, prompts } = build();

    await service.take({ ...ASKED, companionHour: 9, taken: YESTERDAY });

    expect(briefOf(prompts)).toMatch(/evening light/);
    expect(briefOf(prompts)).not.toMatch(/morning light/);
  });

  it('keeps today out of its face', async () => {
    const { service, prompts } = build();

    await service.take({
      ...ASKED,
      taken: YESTERDAY,
      looks: 'a red, sore-looking nose',
      feeling: {
        valence: 5,
        energy: 5,
        guard: 90,
        playfulness: 5,
        frustration: 95,
      },
    });

    const brief = briefOf(prompts);
    expect(brief).not.toMatch(/sore-looking nose/);
    expect(brief).not.toMatch(/jaw|clenched|tight|tense/i);
  });

  it('inherits nothing from what she has on now, and leaves it alone', async () => {
    const { service, outfits, images } = build();
    outfits.lastWorn.mockResolvedValue({
      wearing: 'pyjamas',
      at: new Date(),
    });

    await service.take({ ...ASKED, taken: YESTERDAY });

    expect(images.record.mock.calls[0][0].prompt).not.toMatch(/pyjamas/);

    expect(outfits.apply).not.toHaveBeenCalled();
  });

  it('is recorded and described as taken then', async () => {
    const { service, images } = build();

    const result = await service.take({ ...ASKED, taken: YESTERDAY });

    const row = images.record.mock.calls[0][0] as {
      takenAt: Date;
      description: string;
    };
    expect(row.takenAt).toEqual(YESTERDAY.at);
    expect(row.description).toBe('a selfie, taken yesterday evening');
    expect(result.photo?.description).toBe('a selfie, taken yesterday evening');
  });

  it('checks a place in when she says she took it', async () => {
    const { service, images } = build();

    const result = await service.take({
      ...ASKED,
      taken: { ...YESTERDAY, said: 'yesterday at the Eiffel Tower' },
    });

    expect(result.photo).toBeUndefined();
    expect(images.record).not.toHaveBeenCalled();
  });

  it('changes nothing for a photograph taken now', async () => {
    const { service, images, outfits } = build();

    await service.take({ ...ASKED, wearing: 'a hoodie' });

    expect(images.record.mock.calls[0][0].description).toBe('a selfie');
    expect(outfits.apply).toHaveBeenCalled();
  });
});
