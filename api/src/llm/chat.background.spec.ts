import { GateBusy, LlmService } from './llm.service';
import { RequestGate } from './llm.gate';

interface Internals {
  endpoints: unknown;
  gate: RequestGate;
  gates: Map<string, RequestGate>;
  logger: unknown;
}

function fixture() {
  const service = Object.create(LlmService.prototype) as LlmService;
  const internals = service as unknown as Internals;
  const create = jest
    .fn()
    .mockResolvedValue({ choices: [{ message: { content: '{"ok":true}' } }] });
  const endpoint = {
    model: 'test',
    describe: 'test',
    client: { chat: { completions: { create } } },
  };
  internals.endpoints = { chat: endpoint, appraisal: endpoint };
  internals.gate = new RequestGate(1);
  internals.gates = new Map();
  internals.logger = { debug: jest.fn(), warn: jest.fn(), log: jest.fn() };
  return { service, create, gate: internals.gate };
}

describe('a chat call in the background', () => {
  it('gives up rather than queue when the only slot is taken', async () => {
    const { service, create, gate } = fixture();
    const release = gate.tryHold();

    await expect(
      service.chat('judge this', [], { background: true, max_tokens: 10 }),
    ).rejects.toBeInstanceOf(GateBusy);
    expect(create).not.toHaveBeenCalled();

    release?.();
  });

  it('runs when a slot is free', async () => {
    const { service, create } = fixture();

    await expect(
      service.chat('judge this', [], { background: true, max_tokens: 10 }),
    ).resolves.toBe('{"ok":true}');
    expect(create).toHaveBeenCalledTimes(1);
  });
});
