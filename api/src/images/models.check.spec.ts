import { Logger } from '@nestjs/common';

import {
  installedModels,
  missingModels,
  reportMissingModels,
} from './models.check';
import { ComfyWorkflow, Workflows } from './workflow';

const OBJECT_INFO: Record<string, unknown> = {
  UNETLoader: {
    UNETLoader: {
      input: {
        required: {
          unet_name: [
            ['krea2_realism_bf16.safetensors', 'realism.safetensors'],
          ],
        },
      },
    },
  },
  CheckpointLoaderSimple: {
    CheckpointLoaderSimple: {
      input: {
        required: { ckpt_name: [['packaged_checkpoint.safetensors']] },
      },
    },
  },
  CLIPLoader: {
    CLIPLoader: {
      input: {
        required: { clip_name: [['krea2_text_encoder.safetensors']] },
      },
    },
  },
  VAELoader: {
    VAELoader: {
      input: {
        required: { vae_name: [['qwen_image_vae.safetensors']] },
      },
    },
  },
};

const pod = (info = OBJECT_INFO): typeof fetch =>
  (async (url: string | URL) => {
    const node = String(url).split('/object_info/')[1];
    const body = info[node];
    return body
      ? { ok: true, json: async () => body }
      : { ok: false, json: async () => ({}) };
  }) as unknown as typeof fetch;

const dead = (async () => {
  throw new Error('ECONNREFUSED');
}) as unknown as typeof fetch;

const silent = () =>
  ({
    log: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  }) as unknown as Logger;

const SPLIT: ComfyWorkflow = {
  '66': {
    class_type: 'UNETLoader',
    inputs: { unet_name: 'krea2_realism_bf16.safetensors' },
    _meta: { title: 'Load Diffusion Model' },
  },
  '62': {
    class_type: 'CLIPLoader',
    inputs: { clip_name: 'krea2_text_encoder.safetensors' },
    _meta: { title: 'Load CLIP' },
  },
  '63': {
    class_type: 'VAELoader',
    inputs: { vae_name: 'qwen_image_vae.safetensors' },
    _meta: { title: 'Load VAE' },
  },
};

const PACKAGED: ComfyWorkflow = {
  '1': {
    class_type: 'CheckpointLoaderSimple',
    inputs: { ckpt_name: 'packaged_checkpoint.safetensors' },
    _meta: { title: 'Load Checkpoint' },
  },
};

const both = (selfie: ComfyWorkflow, realism: ComfyWorkflow): Workflows => ({
  selfie,
  realism,
});

describe('reading what a ComfyUI instance has', () => {
  it('does not report success when a sleeping proxy returns 404 for every node', async () => {
    expect(await installedModels('http://pod:8188', pod({}))).toBeNull();
  });
  it('keeps each loader’s list separate', async () => {
    const installed = await installedModels('http://pod:8188', pod());

    expect(installed?.UNETLoader).toContain('krea2_realism_bf16.safetensors');
    expect(installed?.UNETLoader).not.toContain(
      'packaged_checkpoint.safetensors',
    );
    expect(installed?.CheckpointLoaderSimple).toEqual([
      'packaged_checkpoint.safetensors',
    ]);
  });

  it('is not troubled by a node type this build does not have', async () => {
    const only = { UNETLoader: OBJECT_INFO.UNETLoader };
    const installed = await installedModels('http://pod:8188', pod(only));

    expect(installed?.UNETLoader?.length).toBeGreaterThan(0);
    expect(installed?.CheckpointLoaderSimple).toBeUndefined();
  });

  it('says nothing at all when the instance cannot be reached', async () => {
    expect(await installedModels('http://pod:8188', dead)).toBeNull();
  });
});

describe('comparing the config against what the graph can load', () => {
  const installed = {
    UNETLoader: ['krea2_realism_bf16.safetensors'],
    CheckpointLoaderSimple: ['packaged_checkpoint.safetensors'],
    CLIPLoader: ['krea2_text_encoder.safetensors'],
    VAELoader: ['qwen_image_vae.safetensors'],
  };

  it('catches a file installed for the wrong loader', () => {
    const missing = missingModels(
      { checkpoint: 'packaged_checkpoint.safetensors' },
      installed,
      both(SPLIT, SPLIT),
    );

    expect(missing).toHaveLength(1);
    expect(missing[0]).toMatchObject({
      kind: 'checkpoint',
      wanted: 'packaged_checkpoint.safetensors',
      loader: 'UNETLoader',
    });
  });

  it('accepts the same file when the graph uses the matching loader', () => {
    const missing = missingModels(
      { checkpoint: 'packaged_checkpoint.safetensors' },
      installed,
      { selfie: PACKAGED },
    );

    expect(missing).toEqual([]);
  });

  it('is quiet when everything named is loadable', () => {
    const missing = missingModels(
      {
        checkpoint: 'krea2_realism_bf16.safetensors',
        clip: 'krea2_text_encoder.safetensors',
        vae: 'qwen_image_vae.safetensors',
      },
      installed,
      both(SPLIT, SPLIT),
    );

    expect(missing).toEqual([]);
  });

  it('ignores a kind the config does not name', () => {
    const missing = missingModels(
      { checkpoint: 'krea2_realism_bf16.safetensors' },
      installed,
      both(SPLIT, SPLIT),
    );

    expect(missing).toEqual([]);
  });

  it('checks both graphs, once per loader', () => {
    expect(
      missingModels({ checkpoint: 'missing_a.safetensors' }, installed, {
        selfie: SPLIT,
        realism: SPLIT,
      }).map((m) => m.loader),
    ).toEqual(['UNETLoader']);

    expect(
      missingModels({ checkpoint: 'missing_a.safetensors' }, installed, {
        selfie: SPLIT,
        realism: PACKAGED,
      }).map((m) => m.loader),
    ).toEqual(['UNETLoader', 'CheckpointLoaderSimple']);
  });
});

describe('what it says at boot', () => {
  it('names the kind, the loader and what that loader can load', async () => {
    const logger = silent();

    const missing = await reportMissingModels(
      'http://pod:8188',
      { checkpoint: 'packaged_checkpoint.safetensors' },
      both(SPLIT, SPLIT),
      logger,
      pod(),
    );

    expect(missing).toHaveLength(1);
    const said = (logger.error as jest.Mock).mock.calls[0][0] as string;
    expect(said).toContain('checkpoint: packaged_checkpoint.safetensors');
    expect(said).toContain('packaged_checkpoint.safetensors');
    expect(said).toContain('UNETLoader');
    expect(said).toContain('krea2_realism_bf16.safetensors');
  });

  it('warns rather than reporting findings when the pod is asleep', async () => {
    const logger = silent();

    const missing = await reportMissingModels(
      'http://pod:8188',
      { checkpoint: 'packaged_checkpoint.safetensors' },
      both(SPLIT, SPLIT),
      logger,
      dead,
    );

    expect(missing).toEqual([]);
    expect(logger.warn).toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('does nothing when there are no graphs', async () => {
    const logger = silent();

    expect(
      await reportMissingModels(
        'http://pod:8188',
        { checkpoint: 'x.safetensors' },
        null,
        logger,
        pod(),
      ),
    ).toEqual([]);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('does nothing when no models are configured', async () => {
    const logger = silent();

    expect(
      await reportMissingModels(
        'http://pod:8188',
        {},
        both(SPLIT, SPLIT),
        logger,
        pod(),
      ),
    ).toEqual([]);
    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
  });
});
