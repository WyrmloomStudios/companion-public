jest.mock('../cdb', () => ({ __esModule: true, default: {} }));

import { MemoryService } from '../memory/memory.service';
import { BetweenItem } from './between';

describe('reading what is between them in a batch', () => {
  const BETWEEN = 'the shared language growing between the two of them';

  function service(between: string | Error) {
    const prompts: string[] = [];
    const llm = {
      chat: jest.fn(
        async (_s: string, messages: { role: string; content: string }[]) => {
          const prompt = messages.map((m) => m.content).join('\n');
          prompts.push(prompt);
          if (prompt.includes(BETWEEN)) {
            if (between instanceof Error) throw between;
            return between;
          }
          return prompt.includes('fiction') ? '{}' : '[]';
        },
      ),
    };
    return { memory: new MemoryService(llm as never), prompts };
  }

  const at = (minute: number) => new Date(Date.UTC(2026, 9, 16, 20, minute));
  const batch = [
    { role: 'user', content: 'goodnight bee', timestamp: at(1), seq: 11 },
    { role: 'assistant', content: 'night, trouble', timestamp: at(2), seq: 12 },
    { role: 'user', content: 'the goose though', timestamp: at(3), seq: 13 },
    { role: 'assistant', content: 'never again', timestamp: at(4), seq: 14 },
  ];
  const known: BetweenItem[] = [
    {
      id: 'goose',
      kind: 'joke',
      words: 'the goose',
      about: 'a goose chased the user',
      coinedBy: 'user',
      take: null,
      uses: [],
    },
    {
      id: 'bee',
      kind: 'name_for_companion',
      words: 'bee',
      about: null,
      coinedBy: 'user',
      take: null,
      uses: [],
    },
  ];
  const input = { known, userName: 'Robin', companionName: 'Ember' };

  it('places each finding on its line, and names rows by id', async () => {
    const { memory } = service(
      JSON.stringify({
        used: [
          { item: 1, line: 3 },
          { item: 2, line: 1 },
        ],
        new: [{ kind: 'name_for_user', line: 2, words: 'trouble' }],
        take: [{ item: 2, take: 'likes' }],
      }),
    );

    const out = await memory.compress(batch, [], '', [], [], [], input);

    expect(out.between).toEqual({
      used: [
        { itemId: 'goose', at: at(3), seq: 13 },
        { itemId: 'bee', at: at(1), seq: 11 },
      ],
      added: [
        {
          kind: 'name_for_user',
          words: 'trouble',
          about: null,
          coinedBy: 'companion',
          take: null,
          at: at(2),
          seq: 12,
        },
      ],
      takes: [{ itemId: 'bee', take: 'likes' }],
    });
  });

  it('shows the extractor the known list and their names', async () => {
    const { memory, prompts } = service('{}');
    await memory.compress(batch, [], '', [], [], [], input);
    const prompt = prompts.find((p) => p.includes(BETWEEN))!;
    expect(prompt).toContain('[1] joke: "the goose"');
    expect(prompt).toContain("The user's name: Robin");
    expect(prompt).toContain('3. User: the goose though');
  });

  it('does not run when not asked', async () => {
    const { memory, prompts } = service('{}');
    const out = await memory.compress(batch);
    expect(prompts.some((p) => p.includes(BETWEEN))).toBe(false);
    expect(out.between).toBeNull();
  });

  it('loses only itself when it fails: the batch still compresses', async () => {
    const { memory } = service(new Error('provider down'));
    const out = await memory.compress(batch, [], '', [], [], [], input);
    expect(out.between).toBeNull();
    expect(out.facts).toEqual([]);
  });
});
