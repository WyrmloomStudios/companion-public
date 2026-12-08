import { Logger } from '@nestjs/common';

import {
  installedAdapters,
  missingAdapters,
  reportMissingAdapters,
} from './adapters.check';

const LIST = {
  LoraLoader: {
    input: {
      required: {
        lora_name: [
          ['blue_v1.safetensors', 'dawn_v1.safetensors', 'Sap_V1.safetensors'],
        ],
      },
    },
  },
};

const pod = (body: unknown = LIST, ok = true): typeof fetch =>
  (async () => ({ ok, json: async () => body })) as unknown as typeof fetch;

const dead = (async () => {
  throw new Error('ECONNREFUSED');
}) as unknown as typeof fetch;

const asleep = (async () => ({
  ok: false,
  json: async () => {
    throw new Error('Unexpected end of JSON input');
  },
})) as unknown as typeof fetch;

const silent = () =>
  ({ log: jest.fn(), warn: jest.fn(), error: jest.fn() }) as unknown as Logger;

describe('reading which adapters the instance has', () => {
  it('lists them', async () => {
    expect(await installedAdapters('http://pod:8188', pod())).toEqual([
      'blue_v1.safetensors',
      'dawn_v1.safetensors',
      'Sap_V1.safetensors',
    ]);
  });

  it('says null rather than empty when the pod refuses the connection', async () => {
    expect(await installedAdapters('http://pod:8188', dead)).toBeNull();
  });

  it('says null rather than empty on the 404 a sleeping pod gives', async () => {
    expect(await installedAdapters('http://pod:8188', asleep)).toBeNull();
  });
});

describe('comparing companions against what is there', () => {
  const installed = ['blue_v1.safetensors', 'dawn_v1.safetensors'];

  it('finds an adapter that is not on the instance', () => {
    const missing = missingAdapters(
      [{ name: 'Sap', file: 'sap_v1.safetensors' }],
      installed,
    );

    expect(missing).toHaveLength(1);
    expect(missing[0]).toMatchObject({
      companion: 'Sap',
      file: 'sap_v1.safetensors',
    });
  });

  it('is case-sensitive, because ComfyUI is', () => {
    const missing = missingAdapters(
      [{ name: 'Sap', file: 'sap_v1.safetensors' }],
      ['Sap_V1.safetensors'],
    );

    expect(missing).toHaveLength(1);
  });

  it('is quiet when every adapter is present', () => {
    expect(
      missingAdapters(
        [
          { name: 'Blue', file: 'blue_v1.safetensors' },
          { name: 'Dawn', file: 'dawn_v1.safetensors' },
        ],
        installed,
      ),
    ).toEqual([]);
  });

  it('ignores a companion with no adapter at all', () => {
    expect(
      missingAdapters([{ name: 'Ember', file: '   ' }], installed),
    ).toEqual([]);
  });
});

describe('what it says at boot', () => {
  it('names the companion, not just the file', async () => {
    const logger = silent();

    await reportMissingAdapters(
      'http://pod:8188',
      [{ name: 'Sap', file: 'sap_v1.safetensors' }],
      logger,
      pod(),
    );

    const said = (logger.error as jest.Mock).mock.calls[0][0] as string;
    expect(said).toContain('Sap');
    expect(said).toContain('sap_v1.safetensors');
  });

  it('warns rather than accusing when the pod is unreachable', async () => {
    const logger = silent();

    const missing = await reportMissingAdapters(
      'http://pod:8188',
      [{ name: 'Blue', file: 'blue_v1.safetensors' }],
      logger,
      asleep,
    );

    expect(missing).toEqual([]);
    expect(logger.warn).toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('does nothing when no companion has an adapter', async () => {
    const logger = silent();

    expect(
      await reportMissingAdapters('http://pod:8188', [], logger, pod()),
    ).toEqual([]);
    expect(logger.log).not.toHaveBeenCalled();
  });
});
