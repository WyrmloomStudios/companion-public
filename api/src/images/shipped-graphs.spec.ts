import { resolve } from 'path';

import { fillWorkflow, nodeFor, SLOT } from './workflow';
import { loadWorkflow } from './workflow.loader';
import { modelsFrom } from './workflow.provider';

const DIR = resolve(__dirname, '..', '..', 'workflows');
const graph = (name: string) => loadWorkflow(resolve(DIR, name));
const models = modelsFrom(resolve(DIR, 'models.json'));

describe.each(['selfie.json', 'realism.json'])('%s', (file) => {
  const template = graph(file);

  it('resolves every slot the app writes to', () => {
    expect(nodeFor(template, SLOT.positive)?.class_type).toBe('CLIPTextEncode');
    expect(nodeFor(template, SLOT.negative)?.class_type).toBe('CLIPTextEncode');
    expect(nodeFor(template, SLOT.lora)?.class_type).toBe(
      'LoraLoaderModelOnly',
    );

    expect(nodeFor(template, SLOT.sampler)?.class_type).toBe('SeedGenerator');
    expect(nodeFor(template, SLOT.checkpoint)?.class_type).toBe('UNETLoader');
  });

  it('wires every link to a node that exists', () => {
    for (const [id, node] of Object.entries(template)) {
      for (const [input, value] of Object.entries(node.inputs)) {
        if (!Array.isArray(value)) continue;
        const [from] = value as [string, number];
        if (!template[from]) {
          throw new Error(
            `${id}.${input} points at node ${from}, which is not in the graph`,
          );
        }
      }
    }
  });

  it('fills with the configured models and puts the seed on the generator', () => {
    const filled = fillWorkflow(template, {
      prompt: 'p',
      negative: 'n',
      lora: { file: 'x.safetensors', weight: 0.7 },
      models,
      seed: 42,
    });

    expect(nodeFor(filled, SLOT.sampler)?.inputs.seed).toBe(42);
    expect(nodeFor(filled, SLOT.checkpoint)?.inputs.unet_name).toBe(
      models.checkpoint,
    );
    expect(nodeFor(filled, SLOT.vae)?.inputs.vae_name).toBe(models.vae);
    expect(nodeFor(filled, SLOT.lora)?.inputs).toMatchObject({
      lora_name: 'x.safetensors',
      strength_model: 0.7,
    });
  });
});

describe('the selfie graph', () => {
  const template = graph('selfie.json');

  it('keeps the hi-res refine out of the seed slot', () => {
    const refine = Object.values(template).find(
      (n) => n.class_type === 'KSampler',
    );
    expect(refine?.inputs.seed).toBe(4242);

    const filled = fillWorkflow(template, { prompt: '', seed: 7 });
    expect(
      Object.values(filled).find((n) => n.class_type === 'KSampler')?.inputs
        .seed,
    ).toBe(4242);
  });

  it('feeds both samplers from the generator', () => {
    const samplers = Object.values(template).filter(
      (n) => n.class_type === 'ClownsharKSampler_Beta',
    );
    expect(samplers).toHaveLength(2);
    for (const sampler of samplers) {
      expect(sampler.inputs.seed).toEqual(['433', 0]);
    }
  });

  it('is the selfie size and keeps the character adapter in the refine', () => {
    expect(template['422'].inputs).toMatchObject({ width: 1088, height: 1360 });
    expect(template['505'].inputs.model).toEqual(['459', 0]);
    expect(template['501'].inputs.model_name).toBe(
      '4xNomosWebPhoto_RealPLKSR.pth',
    );
  });
});

describe('the realism graph', () => {
  const template = graph('realism.json');

  it('runs the character adapter rather than bypassing it', () => {
    expect(template['459'].class_type).toBe('LoraLoaderModelOnly');
    for (const id of ['426', '427']) {
      expect(template[id].inputs.model).toEqual(['459', 0]);
    }
  });

  it('ends in film grain, from the pack the worker image has', () => {
    expect(template['500']).toMatchObject({
      class_type: 'Film Grain',
      inputs: {
        density: 1,
        intensity: 0.05,
        highlights: 1,
        supersample_factor: 4,
        repeats: 1,
      },
    });
    expect(template['410'].inputs.images).toEqual(['500', 0]);
  });

  it('is the portrait size', () => {
    expect(template['422'].inputs).toMatchObject({ width: 1088, height: 1440 });
  });
});

describe('the two graphs together', () => {
  it('name the shared slider adapters the same way', () => {
    const sliders = (file: string) =>
      Object.values(graph(file))
        .filter((n) => n.class_type === 'Power Lora Loader (rgthree)')
        .flatMap((n) =>
          Object.entries(n.inputs)
            .filter(([key]) => key.startsWith('lora_'))
            .map(([, v]) => (v as { lora: string }).lora),
        )
        .filter((name) => /WeightSlider|lenovo/i.test(name))
        .sort();

    const selfie = sliders('selfie.json');
    expect(selfie).toEqual([
      'WeightSlider_Krea2_v2.safetensors',
      'lenovo_Krea2.safetensors',
    ]);
    expect(sliders('realism.json')).toEqual(selfie);
  });
});
