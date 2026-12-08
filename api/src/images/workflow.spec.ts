import {
  ComfyWorkflow,
  fillWorkflow,
  graphFor,
  nodeFor,
  SLOT,
  someSeed,
  WorkflowError,
} from './workflow';
import { failureIn, firstImageIn } from './comfy.client';
import { checkWorkflow } from './workflow.loader';

const TEMPLATE: ComfyWorkflow = {
  '3': {
    class_type: 'KSampler',
    inputs: { seed: 0, steps: 24, cfg: 3.5 },
    _meta: { title: 'Sampler' },
  },
  '6': {
    class_type: 'CLIPTextEncode',
    inputs: { text: 'placeholder', clip: ['10', 1] },
    _meta: { title: 'Positive Prompt' },
  },
  '7': {
    class_type: 'CLIPTextEncode',
    inputs: { text: 'placeholder', clip: ['10', 1] },
    _meta: { title: 'Negative Prompt' },
  },
  '10': {
    class_type: 'LoraLoader',

    inputs: {
      lora_name: 'placeholder.safetensors',
      strength_model: 1,
      strength_clip: 1,
    },
    _meta: { title: 'CharacterLora' },
  },
  '12': {
    class_type: 'SaveImage',
    inputs: { images: ['8', 0] },
    _meta: { title: 'Save' },
  },
};

const LORA = { file: 'blue_v1.safetensors', weight: 0.75 };

describe('putting a shot into a workflow', () => {
  it('writes the prompt where the title says', () => {
    const out = fillWorkflow(TEMPLATE, {
      prompt: 'a woman on a beach',
      seed: 1,
    });

    expect(out['6'].inputs.text).toBe('a woman on a beach');
  });

  it('loads the requested face at the requested weight', () => {
    const out = fillWorkflow(TEMPLATE, { prompt: 'x', lora: LORA, seed: 1 });

    expect(out['10'].inputs.lora_name).toBe('blue_v1.safetensors');
    expect(out['10'].inputs.strength_model).toBe(0.75);
    expect(out['10'].inputs.strength_clip).toBe(0.75);
  });

  it('turns off the adapter the graph came with, when none was asked for', () => {
    const out = fillWorkflow(TEMPLATE, { prompt: 'x', seed: 1 });

    expect(out['10'].inputs.strength_model).toBe(0);
    expect(out['10'].inputs.strength_clip).toBe(0);
  });

  it('keeps the adapter named, so ComfyUI can still validate the graph', () => {
    const out = fillWorkflow(TEMPLATE, { prompt: 'x', seed: 1 });

    expect(out['10'].inputs.lora_name).toBe('placeholder.safetensors');
  });

  it('sets the seed, because "that one again" is a real request', () => {
    expect(
      fillWorkflow(TEMPLATE, { prompt: 'x', seed: 4242 })['3'].inputs.seed,
    ).toBe(4242);
  });

  it('leaves the rest of somebody elses graph alone', () => {
    const out = fillWorkflow(TEMPLATE, { prompt: 'x', seed: 1 });

    expect(out['3'].inputs.steps).toBe(24);
    expect(out['3'].inputs.cfg).toBe(3.5);
    expect(out['12']).toEqual(TEMPLATE['12']);
    expect(out['6'].inputs.clip).toEqual(['10', 1]);
  });

  it('does not write into the template', () => {
    fillWorkflow(TEMPLATE, { prompt: 'first', lora: LORA, seed: 1 });
    const second = fillWorkflow(TEMPLATE, { prompt: 'second', seed: 2 });

    expect(TEMPLATE['6'].inputs.text).toBe('placeholder');
    expect(TEMPLATE['10'].inputs.lora_name).toBe('placeholder.safetensors');
    expect(second['6'].inputs.text).toBe('second');
  });
});

describe('what it refuses to guess at', () => {
  const without = (id: string): ComfyWorkflow => {
    const copy = structuredClone(TEMPLATE);
    delete copy[id];
    return copy;
  };

  it('refuses a LoRA it has nowhere to load', () => {
    expect(() =>
      fillWorkflow(without('10'), { prompt: 'x', lora: LORA, seed: 1 }),
    ).toThrow(WorkflowError);
  });

  it('names the file it was asked to load, so the log is useful', () => {
    expect(() =>
      fillWorkflow(without('10'), { prompt: 'x', lora: LORA, seed: 1 }),
    ).toThrow(/blue_v1\.safetensors/);
  });

  it('refuses a graph with nowhere to put the prompt', () => {
    expect(() => fillWorkflow(without('6'), { prompt: 'x', seed: 1 })).toThrow(
      WorkflowError,
    );
  });

  it('tells you which title to add', () => {
    expect(() => fillWorkflow(without('6'), { prompt: 'x', seed: 1 })).toThrow(
      new RegExp(SLOT.positive),
    );
  });

  it('will not choose between two nodes with the same title', () => {
    const twice = structuredClone(TEMPLATE);
    twice['99'] = {
      class_type: 'LoraLoader',
      inputs: {},
      _meta: { title: 'CharacterLora' },
    };

    expect(() =>
      fillWorkflow(twice, { prompt: 'x', lora: LORA, seed: 1 }),
    ).toThrow(WorkflowError);
  });
});

describe('what it works out for itself', () => {
  it('finds an untitled node when there is only one of its kind', () => {
    const bare: ComfyWorkflow = {
      '1': { class_type: 'CLIPTextEncode', inputs: { text: 'placeholder' } },
      '2': { class_type: 'KSampler', inputs: { seed: 0 } },
    };

    const out = fillWorkflow(bare, { prompt: 'a cat', seed: 9 });

    expect(out['1'].inputs.text).toBe('a cat');
    expect(out['2'].inputs.seed).toBe(9);
  });

  it('will not guess between two untitled text nodes', () => {
    const ambiguous: ComfyWorkflow = {
      '1': { class_type: 'CLIPTextEncode', inputs: { text: '' } },
      '2': { class_type: 'CLIPTextEncode', inputs: { text: '' } },
    };

    expect(() => fillWorkflow(ambiguous, { prompt: 'x', seed: 1 })).toThrow(
      WorkflowError,
    );
  });

  it('gets on with it when a workflow has no negative prompt', () => {
    const out = fillWorkflow(without7(), {
      prompt: 'x',
      negative: 'blurry',
      seed: 1,
    });

    expect(out['6'].inputs.text).toBe('x');
  });

  function without7(): ComfyWorkflow {
    const copy = structuredClone(TEMPLATE);
    delete copy['7'];
    return copy;
  }

  it('does not put the negative into the positive node', () => {
    const out = fillWorkflow(without7(), {
      prompt: 'a woman on a beach',
      negative: 'blurry, extra fingers',
      seed: 1,
    });

    expect(out['6'].inputs.text).toBe('a woman on a beach');
  });
});

describe('where the seed goes on a graph with no KSampler', () => {
  const FLUXISH: ComfyWorkflow = {
    '6': {
      class_type: 'CLIPTextEncode',
      inputs: { text: '' },
      _meta: { title: 'Positive Prompt' },
    },
    '2688': {
      class_type: 'RandomNoise',
      inputs: { noise_seed: 264812570226449 },
    },
    '2685': {
      class_type: 'SamplerCustomAdvanced',
      inputs: { noise: ['2688', 0] },
    },
  };

  it('finds the noise node without being told', () => {
    const out = fillWorkflow(FLUXISH, { prompt: 'x', seed: 99 });

    expect(out['2688'].inputs.noise_seed).toBe(99);
  });

  it('does not invent a seed input the node does not have', () => {
    const out = fillWorkflow(FLUXISH, { prompt: 'x', seed: 99 });

    expect(out['2688'].inputs.seed).toBeUndefined();
  });

  it('still prefers seed on a node that has both', () => {
    const both: ComfyWorkflow = {
      ...FLUXISH,
      '2688': {
        class_type: 'KSampler',
        inputs: { seed: 0, noise_seed: 0 },
        _meta: { title: 'Sampler' },
      },
    };

    expect(
      fillWorkflow(both, { prompt: 'x', seed: 7 })['2688'].inputs.seed,
    ).toBe(7);
  });

  it('reports a titled sampler that keeps its seed somewhere unknown', () => {
    const odd: ComfyWorkflow = {
      '6': {
        class_type: 'CLIPTextEncode',
        inputs: { text: '' },
        _meta: { title: 'Positive Prompt' },
      },
      '9': {
        class_type: 'LoraLoader',
        inputs: { lora_name: 'x' },
        _meta: { title: 'CharacterLora' },
      },
      '1': {
        class_type: 'LCSampler',
        inputs: { rng: 4 },
        _meta: { title: 'Sampler' },
      },
    };

    const [problem] = checkWorkflow(odd);

    expect(problem.slot).toBe(SLOT.sampler);
    expect(problem.detail).toContain('LCSampler');
  });
});

describe('the seed', () => {
  it('stays inside what survives a round trip through JSON', () => {
    for (let i = 0; i < 200; i += 1) {
      const seed = someSeed();

      expect(Number.isInteger(seed)).toBe(true);
      expect(seed).toBeGreaterThanOrEqual(0);
      expect(seed).toBeLessThan(Number.MAX_SAFE_INTEGER);
      expect(JSON.parse(JSON.stringify(seed))).toBe(seed);
    }
  });
});

describe('reading what ComfyUI says came back', () => {
  it('finds the saved image in a finished job', () => {
    expect(
      firstImageIn({
        outputs: {
          '12': {
            images: [
              { filename: 'blue_00001_.png', subfolder: '', type: 'output' },
            ],
          },
        },
      }),
    ).toEqual({ filename: 'blue_00001_.png', subfolder: '', type: 'output' });
  });

  it('looks past nodes that saved nothing', () => {
    expect(
      firstImageIn({
        outputs: {
          '8': { latents: [{}] },
          '11': {},
          '12': {
            images: [{ filename: 'a.png', subfolder: 'x', type: 'temp' }],
          },
        },
      })?.filename,
    ).toBe('a.png');
  });

  it('says nothing rather than throwing, on anything it does not recognise', () => {
    for (const bad of [
      null,
      undefined,
      {},
      'a string',
      42,
      { outputs: null },
      { outputs: 'text' },
      { outputs: { '1': null } },
      { outputs: { '1': { images: 'not an array' } } },
      { outputs: { '1': { images: [] } } },
      { outputs: { '1': { images: [{}] } } },
      { outputs: { '1': { images: [{ filename: '' }] } } },
      { outputs: { '1': { images: [{ filename: 7 }] } } },
    ]) {
      expect(() => firstImageIn(bad)).not.toThrow();
      expect(firstImageIn(bad)).toBeNull();
    }
  });

  it('fills in what the entry left out', () => {
    expect(
      firstImageIn({ outputs: { '1': { images: [{ filename: 'a.png' }] } } }),
    ).toEqual({ filename: 'a.png', subfolder: '', type: 'output' });
  });
});

describe('why a run produced nothing', () => {
  const CORRUPT_ADAPTER = {
    status: {
      completed: false,
      status_str: 'error',
      messages: [
        ['execution_start', {}],
        [
          'execution_error',
          {
            node_id: '74',
            node_type: 'LoraLoader',
            exception_type: 'json.decoder.JSONDecodeError',
            exception_message: 'Expecting value: line 1 column 1 (char 0)',
          },
        ],
      ],
    },
    outputs: {},
  };

  it('names the node and the exception', () => {
    const said = failureIn(CORRUPT_ADAPTER);

    expect(said).toContain('LoraLoader 74');
    expect(said).toContain('JSONDecodeError');
  });

  it('says nothing about a run that simply saved nothing', () => {
    expect(failureIn({ status: { messages: [] }, outputs: {} })).toBeNull();
  });

  it('survives the shapes a history entry can arrive in', () => {
    for (const bad of [null, undefined, {}, { status: {} }, 'nonsense', 42]) {
      expect(() => failureIn(bad)).not.toThrow();
      expect(failureIn(bad)).toBeNull();
    }
  });
});

describe('swapping the model files', () => {
  const MODELS: ComfyWorkflow = {
    '66': {
      class_type: 'UNETLoader',
      inputs: { unet_name: 'krea2_raw.safetensors', weight_dtype: 'default' },
      _meta: { title: 'Load Diffusion Model' },
    },
    '62': {
      class_type: 'CLIPLoader',
      inputs: { clip_name: 'stock_qwen.safetensors', type: 'krea2' },
      _meta: { title: 'Load CLIP' },
    },
    '63': {
      class_type: 'VAELoader',
      inputs: { vae_name: 'stock_vae.safetensors' },
      _meta: { title: 'Load VAE' },
    },
    '6': {
      class_type: 'CLIPTextEncode',
      inputs: { text: '' },
      _meta: { title: 'Positive Prompt' },
    },
  };

  it('resolves the loaders by class, without ComfyUI titles being changed', () => {
    const filled = fillWorkflow(MODELS, {
      prompt: 'x',
      seed: 1,
      models: {
        checkpoint: 'tuned_checkpoint.safetensors',
        clip: 'tuned_txt.safetensors',
        vae: 'tuned_vae.safetensors',
      },
    });

    expect(filled['66'].inputs.unet_name).toBe('tuned_checkpoint.safetensors');
    expect(filled['62'].inputs.clip_name).toBe('tuned_txt.safetensors');
    expect(filled['63'].inputs.vae_name).toBe('tuned_vae.safetensors');
  });

  it('leaves a loader alone when the config does not name it', () => {
    const filled = fillWorkflow(MODELS, {
      prompt: 'x',
      seed: 1,
      models: { checkpoint: 'tuned_checkpoint.safetensors' },
    });

    expect(filled['66'].inputs.unet_name).toBe('tuned_checkpoint.safetensors');
    expect(filled['62'].inputs.clip_name).toBe('stock_qwen.safetensors');
    expect(filled['63'].inputs.vae_name).toBe('stock_vae.safetensors');
  });

  it('leaves every loader alone when nothing is configured', () => {
    const filled = fillWorkflow(MODELS, { prompt: 'x', seed: 1 });

    expect(filled['66'].inputs.unet_name).toBe('krea2_raw.safetensors');
    expect(filled['62'].inputs.clip_name).toBe('stock_qwen.safetensors');
    expect(filled['63'].inputs.vae_name).toBe('stock_vae.safetensors');
  });

  it('writes ckpt_name on a packaged checkpoint loader', () => {
    const packaged: ComfyWorkflow = {
      '1': {
        class_type: 'CheckpointLoaderSimple',
        inputs: { ckpt_name: 'old.safetensors' },
        _meta: { title: 'Load Checkpoint' },
      },
      '6': {
        class_type: 'CLIPTextEncode',
        inputs: { text: '' },
        _meta: { title: 'Positive Prompt' },
      },
    };

    const filled = fillWorkflow(packaged, {
      prompt: 'x',
      seed: 1,
      models: { checkpoint: 'new.safetensors' },
    });

    expect(filled['1'].inputs.ckpt_name).toBe('new.safetensors');
  });

  it('refuses when the slot it was told to set is not there', () => {
    const noLoader: ComfyWorkflow = {
      '6': {
        class_type: 'CLIPTextEncode',
        inputs: { text: '' },
        _meta: { title: 'Positive Prompt' },
      },
    };

    expect(() =>
      fillWorkflow(noLoader, {
        prompt: 'x',
        seed: 1,
        models: { checkpoint: 'tuned_checkpoint.safetensors' },
      }),
    ).toThrow(/tuned_checkpoint/);
  });

  it('refuses when the loader has no input it recognises', () => {
    const odd: ComfyWorkflow = {
      '1': {
        class_type: 'UNETLoader',
        inputs: { model_path: 'old.safetensors' },
        _meta: { title: 'Checkpoint' },
      },
      '6': {
        class_type: 'CLIPTextEncode',
        inputs: { text: '' },
        _meta: { title: 'Positive Prompt' },
      },
    };

    expect(() =>
      fillWorkflow(odd, {
        prompt: 'x',
        seed: 1,
        models: { checkpoint: 'new.safetensors' },
      }),
    ).toThrow(/no unet_name or ckpt_name input/);
  });
});

describe('a graph with stock ComfyUI titles', () => {
  const stock = (): ComfyWorkflow => ({
    '1': {
      class_type: 'CLIPTextEncode',
      inputs: { text: 'placeholder', clip: ['4', 1] },
      _meta: { title: 'CLIP Text Encode (Prompt)' },
    },
    '2': {
      class_type: 'CLIPTextEncode',
      inputs: { text: '', clip: ['4', 1] },
      _meta: { title: 'CLIP Text Encode (Negative Prompt)' },
    },
    '3': {
      class_type: 'SeedGenerator',
      inputs: { seed: 1 },
      _meta: { title: 'SeedGenerator' },
    },
    '4': {
      class_type: 'LoraLoaderModelOnly',
      inputs: { lora_name: 'placeholder.safetensors', strength_model: 0 },
      _meta: { title: 'LOAD CHARACTER LORA' },
    },
    '5': {
      class_type: 'UNETLoader',
      inputs: { unet_name: 'a.safetensors' },
      _meta: { title: 'Load Diffusion Model' },
    },
    '6': {
      class_type: 'SaveImage',
      inputs: { images: ['3', 0] },
      _meta: { title: 'Save Image' },
    },
  });

  it.each([
    ['positive', SLOT.positive, '1'],
    ['negative', SLOT.negative, '2'],
    ['sampler', SLOT.sampler, '3'],
    ['lora', SLOT.lora, '4'],
    ['checkpoint', SLOT.checkpoint, '5'],
  ])('resolves the %s slot', (_why, slot, id) => {
    const workflow = stock();
    expect(nodeFor(workflow, slot)).toBe(workflow[id]);
  });

  it.each([
    'Load Character Lora',
    'load character lora',
    'LOAD CHARACTER LORA',
  ])('matches a title regardless of case: %s', (title) => {
    const workflow = stock();
    workflow['4']._meta = { title };
    expect(nodeFor(workflow, SLOT.lora)).toBe(workflow['4']);
  });

  it('prefers a slot-titled node over a stock one', () => {
    const workflow = stock();
    workflow['7'] = {
      class_type: 'CLIPTextEncode',
      inputs: { text: 'the real one', clip: ['4', 1] },
      _meta: { title: SLOT.positive },
    };

    expect(nodeFor(workflow, SLOT.positive)).toBe(workflow['7']);
  });

  it('still refuses a duplicated stock title', () => {
    const workflow = stock();
    workflow['8'] = {
      class_type: 'CLIPTextEncode',
      inputs: { text: '' },
      _meta: { title: 'CLIP Text Encode (Prompt)' },
    };

    expect(nodeFor(workflow, SLOT.positive)).toBeNull();
  });

  it('fills it end to end', () => {
    const out = fillWorkflow(stock(), {
      prompt: 'a kitchen',
      negative: 'blurry',
      seed: 99,
      lora: { file: 'dawn_v1.safetensors', weight: 0.8 },
    });

    expect(out['1'].inputs.text).toBe('a kitchen');
    expect(out['2'].inputs.text).toBe('blurry');
    expect(out['3'].inputs.seed).toBe(99);
    expect(out['4'].inputs.lora_name).toBe('dawn_v1.safetensors');
    expect(out['4'].inputs.strength_model).toBe(0.8);
  });
});

describe('a LoRA loader with no CLIP side', () => {
  const modelOnly = (): ComfyWorkflow => ({
    '1': {
      class_type: 'LoraLoaderModelOnly',
      inputs: { lora_name: 'placeholder.safetensors', strength_model: 0 },
      _meta: { title: SLOT.lora },
    },
    '2': {
      class_type: 'CLIPTextEncode',
      inputs: { text: 'placeholder' },
      _meta: { title: SLOT.positive },
    },
    '3': {
      class_type: 'KSampler',
      inputs: { seed: 1 },
      _meta: { title: SLOT.sampler },
    },
  });

  it('does not invent a clip strength', () => {
    const out = fillWorkflow(modelOnly(), {
      prompt: 'x',
      seed: 1,
      lora: { file: 'dawn_v1.safetensors', weight: 0.7 },
    });

    expect(out['1'].inputs.strength_model).toBe(0.7);
    expect('strength_clip' in out['1'].inputs).toBe(false);
  });

  it('still turns the adapter off when no face was asked for', () => {
    const bare = modelOnly();
    delete bare['1'].inputs.strength_model;

    const out = fillWorkflow(bare, {
      prompt: 'x',
      seed: 1,
    });

    expect(out['1'].inputs.strength_model).toBe(0);
  });
});

describe('which graph takes the picture', () => {
  const marked = (name: string): ComfyWorkflow => ({
    '1': { class_type: 'SaveImage', inputs: { filename_prefix: name } },
  });
  const subjects = { selfie: marked('selfie'), realism: marked('realism') };
  const chosen = (
    workflows: Parameters<typeof graphFor>[0],
    shot: Parameters<typeof graphFor>[1],
  ) => graphFor(workflows, shot)['1'].inputs.filename_prefix;

  it('sends a selfie to the selfie graph', () => {
    expect(chosen(subjects, { subject: 'self' })).toBe('selfie');
  });

  it('treats no subject as a selfie, which is what callers that leave it out mean', () => {
    expect(chosen(subjects, {})).toBe('selfie');
    expect(chosen(subjects, { subject: null })).toBe('selfie');
  });

  it('sends a picture of something to the realism graph', () => {
    expect(chosen(subjects, { subject: 'scene' })).toBe('realism');
  });

  it('sends a picture of her somebody else took to the realism graph', () => {
    expect(chosen(subjects, { subject: 'self', heldBy: 'other' })).toBe(
      'realism',
    );
    expect(chosen(subjects, { subject: 'self', heldBy: 'self' })).toBe(
      'selfie',
    );
  });

  it('falls back to the selfie graph where no realism graph is set', () => {
    const one = { selfie: marked('selfie') };

    expect(chosen(one, { subject: 'scene' })).toBe('selfie');
  });
});
