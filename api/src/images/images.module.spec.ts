import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { ImagesModule } from './images.module';
import { COMFY_WORKFLOW } from './workflow.provider';

const USABLE = JSON.stringify({
  '3': {
    class_type: 'KSampler',
    inputs: { seed: 0 },
    _meta: { title: 'Sampler' },
  },
  '6': {
    class_type: 'CLIPTextEncode',
    inputs: { text: '' },
    _meta: { title: 'Positive Prompt' },
  },
  '10': {
    class_type: 'LoraLoader',
    inputs: { lora_name: 'x.safetensors' },
    _meta: { title: 'CharacterLora' },
  },
});

function fileHolding(text: string): string {
  const path = join(mkdtempSync(join(tmpdir(), 'wf-')), 'graph.json');
  writeFileSync(path, text);
  return path;
}

async function boot(env: Record<string, string>) {
  return Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({
        ignoreEnvFile: true,
        ignoreEnvVars: true,
        skipProcessEnv: true,
        load: [() => env],
      }),
      ImagesModule,
    ],
  }).compile();
}

describe('what happens to the workflow when the app starts', () => {
  it('rejects model overrides whose loader is missing from the graph', async () => {
    await expect(
      boot({
        COMFY_WORKFLOW_PATH_SELFIE: fileHolding(USABLE),
        COMFY_MODELS_PATH: fileHolding(
          JSON.stringify({ checkpoint: 'model.safetensors' }),
        ),
      }),
    ).rejects.toThrow(/Checkpoint/);
  });
  it('starts with images off when nothing is configured', async () => {
    const app = await boot({});

    expect(app.get(COMFY_WORKFLOW)).toBeNull();
    await app.close();
  });

  it('loads and exposes the selfie graph when one is configured', async () => {
    const app = await boot({ COMFY_WORKFLOW_PATH_SELFIE: fileHolding(USABLE) });

    const workflows = app.get(COMFY_WORKFLOW);
    expect(Object.keys(workflows.selfie)).toHaveLength(3);
    await app.close();
  });

  it('loads the realism graph when it is configured, and leaves it out when not', async () => {
    const both = await boot({
      COMFY_WORKFLOW_PATH_SELFIE: fileHolding(USABLE),
      COMFY_WORKFLOW_PATH_REALISM: fileHolding(USABLE),
    });
    const workflows = both.get(COMFY_WORKFLOW);
    expect(workflows.realism).not.toBe(workflows.selfie);
    expect(Object.keys(workflows.realism)).toHaveLength(3);
    await both.close();

    const one = await boot({ COMFY_WORKFLOW_PATH_SELFIE: fileHolding(USABLE) });
    expect(one.get(COMFY_WORKFLOW).realism).toBeUndefined();
    await one.close();
  });

  it('refuses to start on the universal graph alone: it is gone', async () => {
    await expect(
      boot({
        COMFY_WORKFLOW_PATH: 'workflows/default_workflow_universal.json',
      }),
    ).rejects.toThrow(/COMFY_WORKFLOW_PATH_SELFIE/);
  });

  it('ignores the universal graph beside a selfie graph', async () => {
    const app = await boot({
      COMFY_WORKFLOW_PATH: 'workflows/default_workflow_universal.json',
      COMFY_WORKFLOW_PATH_SELFIE: fileHolding(USABLE),
    });

    expect(Object.keys(app.get(COMFY_WORKFLOW).selfie)).toHaveLength(3);
    await app.close();
  });

  it('refuses to start on a broken realism graph', async () => {
    await expect(
      boot({
        COMFY_WORKFLOW_PATH_SELFIE: fileHolding(USABLE),
        COMFY_WORKFLOW_PATH_REALISM: 'workflows/does-not-exist.json',
      }),
    ).rejects.toThrow(/Cannot read workflow/);
  });

  it('checks the model overrides against every graph that draws with them', async () => {
    const withLoader = JSON.stringify({
      ...JSON.parse(USABLE),
      '12': { class_type: 'UNETLoader', inputs: { unet_name: 'x' } },
    });

    await expect(
      boot({
        COMFY_WORKFLOW_PATH_SELFIE: fileHolding(withLoader),
        COMFY_WORKFLOW_PATH_REALISM: fileHolding(USABLE),
        COMFY_MODELS_PATH: fileHolding(
          JSON.stringify({ checkpoint: 'model.safetensors' }),
        ),
      }),
    ).rejects.toThrow(/Checkpoint/);
  });

  it('refuses to start on a configured path that does not exist', async () => {
    await expect(
      boot({ COMFY_WORKFLOW_PATH_SELFIE: 'workflows/does-not-exist.json' }),
    ).rejects.toThrow(/Cannot read workflow/);
  });

  it('refuses to start on a graph missing a slot it needs', async () => {
    const noPrompt = JSON.stringify({
      '1': { class_type: 'SaveImage', inputs: {} },
    });

    await expect(
      boot({ COMFY_WORKFLOW_PATH_SELFIE: fileHolding(noPrompt) }),
    ).rejects.toThrow(/not usable/);
  });

  it('names the editor format, which is the likely mistake', async () => {
    const editorFormat = JSON.stringify({ nodes: [], links: [] });

    await expect(
      boot({ COMFY_WORKFLOW_PATH_SELFIE: fileHolding(editorFormat) }),
    ).rejects.toThrow(/Save \(API format\)/);
  });
});

describe('checking models at boot', () => {
  const WITH_CHECKPOINT = JSON.stringify({
    ...JSON.parse(USABLE),
    '12': {
      class_type: 'UNETLoader',
      inputs: { unet_name: 'exported.safetensors' },
      _meta: { title: 'Checkpoint' },
    },
  });

  const configured = () => ({
    COMFY_BASE_URL: 'http://pod.invalid:8188',
    COMFY_WORKFLOW_PATH_SELFIE: fileHolding(WITH_CHECKPOINT),
    COMFY_MODELS_PATH: fileHolding(
      JSON.stringify({ checkpoint: 'model.safetensors' }),
    ),
  });

  const askedThePod = (spy: jest.SpyInstance) =>
    spy.mock.calls.some(([url]) =>
      String(url).startsWith('http://pod.invalid'),
    );

  afterEach(() => jest.restoreAllMocks());

  it('asks the pod when there is one', async () => {
    const spy = jest
      .spyOn(global, 'fetch')
      .mockRejectedValue(new Error('unreachable'));

    const app = await boot(configured());
    await new Promise((resolve) => setImmediate(resolve));

    expect(askedThePod(spy)).toBe(true);
    await app.close();
  });

  it('does not ask on serverless', async () => {
    const spy = jest
      .spyOn(global, 'fetch')
      .mockRejectedValue(new Error('unreachable'));

    const app = await boot({
      ...configured(),
      RUNPOD_ENDPOINT_ID: 'abc123',
      RUNPOD_API_KEY: 'k',
    });
    await new Promise((resolve) => setImmediate(resolve));

    expect(askedThePod(spy)).toBe(false);
    await app.close();
  });
});
