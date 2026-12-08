jest.mock('../cdb', () => ({ __esModule: true, default: {} }));

import { MemoryService } from './memory.service';

type Queried = { queryEmbeddings?: number[][]; queryTexts?: string[] };

function build(embed: jest.Mock) {
  const service = Object.create(MemoryService.prototype) as MemoryService;
  const queried: Queried[] = [];

  const collection = {
    query: (args: Queried) => {
      queried.push(args);
      return Promise.resolve({ documents: [[]] });
    },
  };

  Object.assign(service, {
    logger: { debug: () => undefined, warn: () => undefined },
    embedder: { generate: embed },
    episodeCollection: collection,
    factCollection: collection,
  });

  return { service, queried };
}

describe('embedding a retrieval query', () => {
  it('embeds once for both collections', async () => {
    const embed = jest.fn().mockResolvedValue([[0.1, 0.2, 0.3]]);
    const { service, queried } = build(embed);

    await service.retrieve({ userId: 'u', companionId: 'c' }, 'how was work', {
      maxResults: 4,
    });

    expect(embed).toHaveBeenCalledTimes(1);
    expect(queried).toHaveLength(2);
  });

  it('sends the vector rather than the text', async () => {
    const embed = jest.fn().mockResolvedValue([[0.1, 0.2, 0.3]]);
    const { service, queried } = build(embed);

    await service.retrieve({ userId: 'u', companionId: 'c' }, 'how was work', {
      maxResults: 4,
    });

    for (const call of queried) {
      expect(call.queryEmbeddings).toEqual([[0.1, 0.2, 0.3]]);
      expect(call.queryTexts).toBeUndefined();
    }
  });

  it('falls back to the text when embedding fails', async () => {
    const embed = jest.fn().mockRejectedValue(new Error('onnx is unhappy'));
    const { service, queried } = build(embed);

    await service.retrieve({ userId: 'u', companionId: 'c' }, 'how was work', {
      maxResults: 4,
    });

    for (const call of queried) {
      expect(call.queryTexts).toEqual(['how was work']);
      expect(call.queryEmbeddings).toBeUndefined();
    }
  });
});
