jest.mock('../cdb', () => ({ __esModule: true, default: {} }));

import { Channel, ChannelsService } from './channels.service';

function channel(platform: string, release: Channel['release']): Channel {
  return { platform, deliver: jest.fn(async () => undefined), release };
}

describe('releasing a pair on every platform', () => {
  it('asks each platform, and one refusing stops neither the others nor the caller', async () => {
    const service = new ChannelsService({ onPair: jest.fn() } as never);
    const telegram = jest.fn(async () => undefined);
    const discord = jest.fn(async () => {
      throw new Error('gateway hung');
    });
    service.register(channel('telegram', telegram));
    service.register(channel('discord', discord));

    await expect(service.release('u1', 'c1')).resolves.toBeUndefined();
    expect(telegram).toHaveBeenCalledWith('u1', 'c1');
    expect(discord).toHaveBeenCalledWith('u1', 'c1');
  });

  it('is nothing to do with no platform running', async () => {
    const service = new ChannelsService({ onPair: jest.fn() } as never);
    await expect(service.release('u1', 'c1')).resolves.toBeUndefined();
    expect(service.available()).toEqual([]);
  });
});
