import { LlmService } from './llm.service';
import { RequestGate } from './llm.gate';
import { MOST_TOOL_CALLS_PER_TURN } from '../search/search-budget';

const tools: any[] = ['look_up_lore', 'look_up_fact'].map((name) => ({
  type: 'function',
  function: { name },
}));
const reply = (content: string): any => ({
  choices: [{ message: { role: 'assistant', content } }],
});
const call = (id: string, name: string, args = '{}'): any => ({
  id,
  type: 'function',
  function: { name, arguments: args },
});
const requests = (...calls: any[]): any => ({
  choices: [
    {
      message: {
        role: 'assistant',
        content: '',
        tool_calls: calls,
      },
    },
  ],
});

function fixture() {
  const service: any = Object.create(LlmService.prototype);
  const create = jest.fn().mockResolvedValue(reply('Here is what I found.'));
  service.endpoints = {
    chat: { model: 'test', client: { chat: { completions: { create } } } },
  };
  service.gate = new RequestGate(1);
  service.gates = new Map();
  service.logger = {
    log: jest.fn(),
    debug: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  };
  return { service: service as LlmService, create };
}

describe('dependent tool rounds', () => {
  it('lets a lore result inform a web lookup and retains both results in order', async () => {
    const { service, create } = fixture();
    create.mockResolvedValueOnce(
      requests(call('r1', 'look_up_lore', '{"query":"encouragement"}')),
    );
    create.mockImplementationOnce(async (body) => {
      expect(body.tools).toEqual(tools);
      expect(body.messages.at(-1)).toEqual({
        role: 'tool',
        tool_call_id: 'r1',
        content: 'lore: drawing reflection',
      });
      return requests(
        call('r2', 'look_up_fact', '{"query":"drawing reflection exercises"}'),
      );
    });
    const execute = jest.fn(async (name) =>
      name === 'look_up_lore'
        ? 'lore: drawing reflection'
        : 'web: source and exercise',
    );
    const result = await service.chatWithTools('system', [], tools, execute);
    expect(result).toBe('Here is what I found.');
    expect(execute.mock.calls).toEqual([
      ['look_up_lore', { query: 'encouragement' }],
      ['look_up_fact', { query: 'drawing reflection exercises' }],
    ]);
    expect(create.mock.calls[0][0].messages).toHaveLength(1);
    expect(
      create.mock.calls[2][0].messages
        .filter((m) => m.role === 'tool')
        .map((m) => m.tool_call_id),
    ).toEqual(['r1', 'r2']);
  });

  it('bounds repeated rounds and ends with a tool-free request', async () => {
    const { service, create } = fixture();
    for (let i = 0; i < MOST_TOOL_CALLS_PER_TURN; i++) {
      create.mockResolvedValueOnce(requests(call(String(i), 'look_up_lore')));
    }
    const execute = jest.fn(async () => 'result');
    await service.chatWithTools('system', [], tools, execute);
    expect(execute).toHaveBeenCalledTimes(MOST_TOOL_CALLS_PER_TURN);
    expect(create).toHaveBeenCalledTimes(MOST_TOOL_CALLS_PER_TURN + 1);
    expect(create.mock.calls.at(-1)[0].tools).toBeUndefined();
  });

  it('accounts for every result ID while refusing calls beyond a parallel batch cap', async () => {
    const { service, create } = fixture();
    const calls = Array.from({ length: MOST_TOOL_CALLS_PER_TURN + 2 }, (_, i) =>
      call(String(i), 'look_up_fact'),
    );
    create.mockResolvedValueOnce(requests(...calls));
    const execute = jest.fn(async () => 'result');
    await service.chatWithTools('system', [], tools, execute);
    expect(execute).toHaveBeenCalledTimes(MOST_TOOL_CALLS_PER_TURN);
    const results = create.mock.calls[1][0].messages.filter(
      (m) => m.role === 'tool',
    );
    expect(results.map((m) => m.tool_call_id)).toEqual(calls.map((c) => c.id));
    expect(results.at(-1).content).toContain('limit reached');
  });

  it('counts malformed and unoffered calls without executing them', async () => {
    const { service, create } = fixture();
    create.mockResolvedValueOnce(
      requests(
        call('1', 'look_up_lore', 'null'),
        call('2', 'look_up_lore', '[]'),
        call('3', 'look_up_lore', '{'),
        call('4', 'not_offered'),
      ),
    );
    const execute = jest.fn();
    await service.chatWithTools('system', [], tools, execute);
    expect(execute).not.toHaveBeenCalled();
    expect(create.mock.calls[1][0].tools).toBeUndefined();
  });

  it('never replays completed tools when a follow-up model request fails', async () => {
    const { service, create } = fixture();
    create.mockResolvedValueOnce(requests(call('1', 'look_up_lore')));
    create.mockRejectedValueOnce(new Error('provider unavailable'));
    const execute = jest.fn(async () => 'result');
    await expect(
      service.chatWithTools('system', [], tools, execute),
    ).rejects.toThrow('provider unavailable');
    expect(execute).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('honors cancellation when a later tool response arrives', async () => {
    const { service, create } = fixture();
    const controller = new AbortController();
    create.mockResolvedValueOnce(requests(call('1', 'look_up_lore')));
    create.mockImplementationOnce(async () => {
      controller.abort();
      return requests(call('2', 'look_up_fact'));
    });
    const execute = jest.fn(async () => 'result');
    await expect(
      service.chatWithTools('system', [], tools, execute, {
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('does not execute tool calls in a provider response to the final tool-free request', async () => {
    const { service, create } = fixture();
    create.mockResolvedValue(requests(call('1', 'look_up_fact')));
    const execute = jest.fn(async () => 'result');
    expect(await service.chatWithTools('system', [], tools, execute)).toBe('');
    expect(execute).toHaveBeenCalledTimes(MOST_TOOL_CALLS_PER_TURN);
    expect(create).toHaveBeenCalledTimes(MOST_TOOL_CALLS_PER_TURN + 1);
  });
});

describe('a tool call leaked into the reply text', () => {
  const leaked = reply(
    'look_up_factisktsearch has been replaced. Documents found: doc-98212 ...',
  );

  it('retries once, cooler, and returns the clean reply', async () => {
    const { service, create } = fixture();
    create.mockResolvedValueOnce(leaked);
    create.mockResolvedValueOnce(reply('urban outfitters on the mall, duh'));
    const result = await service.chatWithTools('system', [], tools, jest.fn());
    expect(result).toBe('urban outfitters on the mall, duh');
    expect(create.mock.calls[1][0].temperature).toBe(0.3);
    expect(create.mock.calls[1][0].tools).toEqual(tools);
  });

  it('answers without tools rather than send a second leak', async () => {
    const { service, create } = fixture();
    create.mockResolvedValueOnce(leaked);
    create.mockResolvedValueOnce(leaked);
    create.mockResolvedValueOnce(reply('i work at a store downtown'));
    const result = await service.chatWithTools('system', [], tools, jest.fn());
    expect(result).toBe('i work at a store downtown');
    expect(create.mock.calls[2][0].tools).toBeUndefined();
  });

  it('never sends a leaked line as something she said first', async () => {
    const { service, create } = fixture();
    create.mockResolvedValueOnce({
      choices: [
        {
          message: {
            role: 'assistant',
            content: '<tool_call>look_up_lore',
            tool_calls: [call('r1', 'look_up_lore', '{"query":"x"}')],
          },
        },
      ],
    });
    const onToolCall = jest.fn(async () => undefined);
    await service.chatWithTools(
      'system',
      [],
      tools,
      jest.fn(async () => 'ok'),
      {
        onToolCall,
      },
    );
    expect(onToolCall).not.toHaveBeenCalled();
  });
});

describe('not saying it twice', () => {
  const settleTools: any[] = ['settle_life_detail', 'look_up_fact'].map(
    (name) => ({ type: 'function', function: { name } }),
  );
  const spokeAndCalled = (content: string, ...calls: any[]): any => ({
    choices: [{ message: { role: 'assistant', content, tool_calls: calls } }],
  });

  it('drops the repeat when she answered and only wrote something down', async () => {
    const { service, create } = fixture();
    create.mockResolvedValueOnce(
      spokeAndCalled(
        'ohhh Marty, he retired two months ago',
        call('s1', 'settle_life_detail'),
      ),
    );
    create.mockResolvedValueOnce(requests(call('s2', 'settle_life_detail')));
    create.mockResolvedValueOnce(
      reply('ohhh Marty yeah, retired like two months ago'),
    );
    const onToolCall = jest.fn(async () => undefined);

    const text = await service.chatWithTools(
      'system',
      [],
      settleTools,
      jest.fn(async () => 'Settled.'),
      {
        onToolCall,
      },
    );

    expect(onToolCall).toHaveBeenCalledWith(
      'ohhh Marty, he retired two months ago',
      ['settle_life_detail'],
    );
    expect(text).toBe('');
  });

  it('keeps the reply when she needed a result to give it', async () => {
    const { service, create } = fixture();
    create.mockResolvedValueOnce(
      spokeAndCalled('hold on lemme think', call('f1', 'look_up_fact')),
    );
    create.mockResolvedValueOnce(reply('ok so it opens at 9'));

    const text = await service.chatWithTools(
      'system',
      [],
      settleTools,
      jest.fn(async () => 'opens 9am'),
      {
        onToolCall: jest.fn(async () => undefined),
      },
    );

    expect(text).toBe('ok so it opens at 9');
  });

  it('keeps the reply when bookkeeping came with nothing said first', async () => {
    const { service, create } = fixture();
    create.mockResolvedValueOnce(requests(call('s1', 'settle_life_detail')));
    create.mockResolvedValueOnce(reply('I sell clothes at Reformation'));

    const text = await service.chatWithTools(
      'system',
      [],
      settleTools,
      jest.fn(async () => 'Settled.'),
      {
        onToolCall: jest.fn(async () => undefined),
      },
    );

    expect(text).toBe('I sell clothes at Reformation');
  });
});

describe('timing each request', () => {
  it('reports every round, so a slow follow-up after a tool is visible', async () => {
    const { service, create } = fixture();
    create.mockResolvedValueOnce(requests(call('f1', 'look_up_fact')));
    create.mockResolvedValueOnce(reply('it opens at 9'));
    const rounds: number[] = [];

    await service.chatWithTools(
      'system',
      [],
      tools,
      jest.fn(async () => 'opens 9am'),
      {
        onRound: (round) => rounds.push(round),
      },
    );

    expect(rounds).toEqual([1, 2]);
  });
});

describe('streaming, as a voice call would', () => {
  async function* chunks(...deltas: object[]) {
    for (const delta of deltas) yield { choices: [{ delta }] };
  }

  it('sends the reasoning effort, and says when thinking began', async () => {
    const { service, create } = fixture();
    create.mockResolvedValueOnce(
      chunks(
        { reasoning_content: 'they said hi' },
        { reasoning_content: ', so say hi' },
        { content: 'hey ' },
        { content: 'you' },
      ),
    );
    const thinking = jest.fn();

    const pieces: string[] = [];
    for await (const piece of service.chatStream('system', [], {
      reasoning: 'minimal',
      onThinking: thinking,
    })) {
      pieces.push(piece);
    }

    expect(pieces).toEqual(['hey ', 'you']);
    expect(thinking).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0]).toMatchObject({
      stream: true,
      reasoning_effort: 'minimal',
    });
  });

  it('defaults to the same effort as every other call', async () => {
    const { service, create } = fixture();
    create.mockResolvedValueOnce(chunks({ content: 'hi' }));
    for await (const piece of service.chatStream('system', [])) void piece;
    expect(create.mock.calls[0][0]).toMatchObject({ reasoning_effort: 'low' });
  });

  it('keeps content that arrives in the same chunk as reasoning', async () => {
    const { service, create } = fixture();
    create.mockResolvedValueOnce(
      chunks(
        { reasoning_content: 'they said hi', content: 'hey ' },
        { content: 'you' },
      ),
    );
    const thinking = jest.fn();

    const pieces: string[] = [];
    for await (const piece of service.chatStream('system', [], {
      onThinking: thinking,
    })) {
      pieces.push(piece);
    }

    expect(pieces).toEqual(['hey ', 'you']);
    expect(thinking).toHaveBeenCalledTimes(1);
  });
});
