jest.mock('../cdb', () => ({ __esModule: true, default: {} }));

import { InitiationService } from './initiation.service';
import { MessageAttachment } from '../database/message.repository';

describe('spontaneous photo delivery', () => {
  it('includes the attachment on the first live message only', async () => {
    const sendToPair = jest.fn();
    const notifyAway = jest.fn(async () => undefined);
    const service = Object.create(InitiationService.prototype) as {
      deliver: (
        user: string,
        companion: string,
        burst: { text: string; typingMs: number }[],
        seqs: number[],
        attachment: MessageAttachment | null,
      ) => Promise<void>;
    };
    Object.assign(service, {
      gateway: { isPairConnected: () => false, sendToPair },
      push: { notifyAway },
    });
    await service.deliver(
      'u',
      'c',
      [
        { text: 'look', typingMs: 0 },
        { text: 'finally', typingMs: 0 },
      ],
      [1, 2],

      {
        url: '/dev/files/companion/garden.png',
        name: 'garden.png',
        size: 12,
        isImage: true,
        isVideo: false,
      },
    );
    const chunks = sendToPair.mock.calls
      .filter((call) => call[2] === 'response:chunk')
      .map((call) => call[3]);
    expect(chunks[0]).toEqual(
      expect.objectContaining({
        seq: 1,
        attachments: [
          expect.objectContaining({
            name: 'garden.png',
            size: 12,
            isImage: true,
          }),
        ],
      }),
    );
    expect(chunks[1]).toEqual({ content: 'finally', seq: 2 });

    expect(notifyAway).toHaveBeenCalledTimes(1);
    expect(notifyAway).toHaveBeenCalledWith('u', 'c', {
      messages: ['look', 'finally'],
      photo: true,
    });
  });

  it('sends a link the same way, and does not call it a photograph', async () => {
    const sendToPair = jest.fn();
    const notifyAway = jest.fn(async () => undefined);
    const service = Object.create(InitiationService.prototype) as {
      deliver: (
        user: string,
        companion: string,
        burst: { text: string; typingMs: number }[],
        seqs: number[],
        attachment: MessageAttachment | null,
      ) => Promise<void>;
    };
    Object.assign(service, {
      gateway: { isPairConnected: () => false, sendToPair },
      push: { notifyAway },
    });
    const link: MessageAttachment = {
      kind: 'link',
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      name: 'Lighthouse (Live)',
      size: 0,
      isImage: false,
      isVideo: false,
      title: 'Lighthouse (Live)',
      provider: 'youtube',
      embedId: 'dQw4w9WgXcQ',
    };
    await service.deliver('u', 'c', [{ text: 'this', typingMs: 0 }], [7], link);
    const [chunk] = sendToPair.mock.calls
      .filter((call) => call[2] === 'response:chunk')
      .map((call) => call[3]);
    expect(chunk).toEqual({ content: 'this', seq: 7, attachments: [link] });
    expect(notifyAway).toHaveBeenCalledWith('u', 'c', {
      messages: ['this'],
      photo: false,
    });
  });
});
