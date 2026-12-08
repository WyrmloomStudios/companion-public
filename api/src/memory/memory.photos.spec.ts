jest.mock('../cdb', () => ({ __esModule: true, default: {} }));

import { MemoryService } from './memory.service';

describe('a photograph in the batch memory reads', () => {
  function service() {
    const prompts: string[] = [];
    const llm = {
      chat: jest.fn(
        async (
          _system: string,
          messages: { role: string; content: string }[],
        ) => {
          prompts.push(messages.map((m) => m.content).join('\n'));
          return '[]';
        },
      ),
    };
    return { memory: new MemoryService(llm as never), prompts };
  }

  const at = new Date('2026-10-10T12:00:00Z');
  const photo = {
    url: 'https://example.test/a.png',
    name: 'a.png',
    size: 9,
    isImage: true,
    isVideo: false,
  };

  const batch = [
    { role: 'user', content: 'send me one?', timestamp: at },
    {
      role: 'assistant',
      content: '',
      attachments: [{ ...photo, description: 'a selfie at my desk' }],
      timestamp: at,
    },
    {
      role: 'user',
      content: 'this is mine',
      attachments: [{ ...photo, description: 'a ginger cat on a windowsill' }],
      timestamp: at,
    },
  ];

  it('shows every reader what was sent, and by whom', async () => {
    const { memory, prompts } = service();

    await memory.compress(batch).catch(() => undefined);

    expect(prompts.length).toBeGreaterThan(1);
    for (const prompt of prompts) {
      expect(prompt).toContain(
        'Companion: (sent a photo: a selfie at my desk)',
      );
      expect(prompt).toContain(
        'User: this is mine (sent a photo: a ginger cat on a windowsill)',
      );
    }
  });

  it('leaves a batch without photographs as it was', async () => {
    const { memory, prompts } = service();

    await memory
      .compress([{ role: 'user', content: 'just talking', timestamp: at }])
      .catch(() => undefined);

    expect(prompts.some((p) => p.includes('User: just talking'))).toBe(true);
    expect(prompts.some((p) => p.includes('(sent a'))).toBe(false);
  });
});
