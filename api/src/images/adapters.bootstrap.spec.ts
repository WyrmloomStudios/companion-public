import { ConfigService } from '@nestjs/config';

import { AdapterCheck } from './adapters.bootstrap';
import { ComfyClient } from './comfy.client';

describe('AdapterCheck', () => {
  const flush = () => new Promise((resolve) => setImmediate(resolve));

  function build(isServerless: boolean) {
    const from = jest.fn().mockResolvedValue([]);
    const db = { select: jest.fn(() => ({ from })) };
    const config = {
      get: (key: string) =>
        key === 'COMFY_BASE_URL' ? 'http://pod.invalid:8188' : undefined,
    } as unknown as ConfigService;
    const comfy = { isServerless } as unknown as ComfyClient;

    return { check: new AdapterCheck(db as never, config, comfy), db };
  }

  it('reads the companions when there is a pod to ask', async () => {
    const { check, db } = build(false);

    check.onApplicationBootstrap();
    await flush();

    expect(db.select).toHaveBeenCalled();
  });

  it('stands down on serverless', async () => {
    const { check, db } = build(true);

    check.onApplicationBootstrap();
    await flush();

    expect(db.select).not.toHaveBeenCalled();
  });
});
