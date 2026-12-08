import { LlmService } from './llm.service';
import { RequestGate } from './llm.gate';

const completion = (content: string) => ({
  choices: [{ message: { content }, finish_reason: 'stop' }],
  usage: { total_tokens: 1 },
});

function client(baseURL: string, content: string) {
  const create = jest.fn(async () => completion(content));
  return { baseURL, chat: { completions: { create } }, create };
}

const SAW = 'A woman in a yellow top.';

function fixture(visionHost: string) {
  const service: any = Object.create(LlmService.prototype);
  const chat = client('https://api.z.ai/api/coding/paas/v4', 'said');
  const vision = client(`https://${visionHost}/v2/abc/openai/v1`, SAW);
  service.endpoints = {
    chat: { model: 'chat', client: chat },
    vision: { model: 'glm-4.6v-flash', client: vision },
  };
  service.gate = new RequestGate(1);
  service.gates = new Map([['api.z.ai', service.gate]]);
  if (visionHost !== 'api.z.ai') {
    service.gates.set(visionHost, new RequestGate(1));
  }
  service.logger = {
    log: jest.fn(),
    debug: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  };
  return { service: service as LlmService, chat, vision };
}

const picture = { bytes: Buffer.from([0xff, 0xd8]), mime: 'image/jpeg' };

const outcome = (work: Promise<unknown>) =>
  Promise.race([
    work,
    new Promise((resolve) => setTimeout(() => resolve('still queued'), 50)),
  ]);

describe('gates by host', () => {
  it('lets a look on another host through while the chat host is full', async () => {
    const f = fixture('api.runpod.ai');
    const release = await (f.service as any).gate.hold();
    try {
      await expect(
        outcome(f.service.see('what is this', [picture])),
      ).resolves.toBe(SAW);
      expect(f.vision.create).toHaveBeenCalledTimes(1);
    } finally {
      release();
    }
  });

  it('queues a look behind chat when they share a host', async () => {
    const f = fixture('api.z.ai');
    const release = await (f.service as any).gate.hold();
    const look = f.service.see('what is this', [picture]);
    await expect(outcome(look)).resolves.toBe('still queued');
    release();
    await expect(look).resolves.toBe(SAW);
  });

  it('builds one gate per distinct host from the settings', () => {
    const settings: Record<string, string> = {
      LLM_BASE_URL: 'https://api.z.ai/api/coding/paas/v4',
      LLM_API_KEY: 'k',
      LLM_MODEL: 'glm',
      VISION_BASE_URL: 'https://api.runpod.ai/v2/abc/openai/v1',
      VISION_API_KEY: 'k2',
      VISION_MODEL: 'glm-4.6v-flash',
      LLM_MAX_PARALLEL: '2',
    };
    const config = {
      get: (name: string, fallback?: unknown) => settings[name] ?? fallback,
    };
    const service: any = new LlmService(config as never);
    expect(service.gates.size).toBe(2);
    expect(service.gateFor(service.endpoints.appraisal.client)).toBe(
      service.gate,
    );
    expect(service.gateFor(service.endpoints.vision.client)).not.toBe(
      service.gate,
    );

    expect(service.gateFor({ baseURL: 'https://elsewhere.test/v1' })).toBe(
      service.gate,
    );
  });
});
