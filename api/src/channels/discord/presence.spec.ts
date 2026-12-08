import { presencePayload } from './discord.gateway';
import { presenceFor } from './presence';

describe('how a bot appears from her day', () => {
  it('is away while she rests, says the block while she is in one, and plain online otherwise', () => {
    expect(presenceFor({ resting: true, activity: 'Sleep' })).toEqual({
      status: 'idle',
    });
    expect(presenceFor({ resting: false, activity: 'at the gym' })).toEqual({
      status: 'online',
      activity: 'at the gym',
    });
    expect(presenceFor({ resting: false, activity: null })).toEqual({
      status: 'online',
    });
    expect(presenceFor({ resting: false, activity: '   ' })).toEqual({
      status: 'online',
    });
    expect(presenceFor(null)).toEqual({ status: 'online' });
  });

  it('keeps a status short', () => {
    const long = presenceFor({ resting: false, activity: 'x'.repeat(200) });
    expect(long.activity).toHaveLength(60);
  });

  it('is the shape the gateway takes, with a custom status only when there is one', () => {
    expect(presencePayload({ status: 'idle' })).toEqual({
      since: null,
      status: 'idle',
      afk: false,
      activities: [],
    });
    expect(presencePayload({ status: 'online', activity: 'at work' })).toEqual({
      since: null,
      status: 'online',
      afk: false,
      activities: [{ name: 'Custom Status', type: 4, state: 'at work' }],
    });
  });
});
