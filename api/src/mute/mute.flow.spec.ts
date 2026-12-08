import {
  breaksMute,
  decideSilence,
  isStruggling,
  receiptFor,
} from '../chat/silence';
import {
  DEFAULT_EMOTION_CONFIG,
  initialState,
} from '../emotion/emotion.engine';
import { EmotionSignals } from '../emotion/emotion.signals';
import { TEMPERAMENTS } from '../emotion/temperament';
import { blockedBy, InitiationInput } from '../initiation/initiation.decide';
import { RedisService } from '../redis/redis.service';
import { mayMute, muteHours } from './mute';
import { MuteService } from './mute.service';

class MemoryRedis {
  private store = new Map<string, { value: unknown; until: number }>();

  get<T>(key: string): Promise<T | null> {
    const hit = this.store.get(key);
    if (!hit || hit.until <= Date.now()) {
      this.store.delete(key);
      return Promise.resolve(null);
    }
    return Promise.resolve(hit.value as T);
  }

  set(key: string, value: unknown, opts?: { ex?: number }): Promise<'OK'> {
    const until = opts?.ex ? Date.now() + opts.ex * 1000 : Infinity;
    this.store.set(key, { value, until });
    return Promise.resolve('OK');
  }

  del(key: string): Promise<number> {
    return Promise.resolve(this.store.delete(key) ? 1 : 0);
  }
}

const U = 'user-1';
const C = 'sap';

const done = {
  ...initialState(DEFAULT_EMOTION_CONFIG),
  trustScore: 0,
  interactionCount: 60,
  guard: 95,
  warmth: 5,
  frustration: 85,
};

const signals = (over: Partial<EmotionSignals> = {}): EmotionSignals =>
  ({
    hostility: 0,
    distress: 0,
    contrition: 0,
    affection: 0,
    levity: 0,
    desire: 0,
    engagement: 50,
    directedAsk: 0,
    disclosure: 0,
    observed: true,
    ...over,
  }) as EmotionSignals;

async function receive(mutes: MuteService, s: EmotionSignals) {
  let muted = await mutes.isMuted(U, C);
  if (muted && isStruggling(s)) {
    await mutes.unmute(U, C);
    muted = false;
  }
  const quiet = decideSilence({
    muted,
    state: done,
    signals: s,
    appraisal: { bid: 'none', ask: 'none' } as never,
    temperament: TEMPERAMENTS.Sap,
    consecutiveSilences: 5,

    roll: 0.99,
  });
  const receipt = receiptFor({
    drowsiness: 0,
    muted: muted && !breaksMute({ signals: s }),
  });
  return { quiet, receipt, stillMuted: await mutes.isMuted(U, C) };
}

async function initiationBlocked(mutes: MuteService) {
  const reason = blockedBy({
    muted: await mutes.isMuted(U, C),
  } as InitiationInput);
  return reason === 'the companion has them muted';
}

describe('a mute, end to end', () => {
  let mutes: MuteService;

  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-10-05T12:00:00Z').getTime() });
    mutes = new MuteService(new MemoryRedis() as unknown as RedisService);
  });

  afterEach(() => jest.useRealTimers());

  it('is only offered when she has reason, and clamps what she asks for', () => {
    expect(mayMute(done, signals())).toBe(true);
    expect(mayMute(initialState(DEFAULT_EMOTION_CONFIG), signals())).toBe(
      false,
    );
    expect(muteHours(72)).toBe(24);
  });

  it('silences them, leaves it at sent, and stops her texting first', async () => {
    await mutes.mute(U, C, 3);

    const turn = await receive(mutes, signals({ hostility: 50 }));
    expect(turn.quiet).toBe('the companion has them muted');
    expect(turn.receipt).toBe('sent');
    expect(await initiationBlocked(mutes)).toBe(true);
  });

  it('lets somebody struggling through, and that lifts it', async () => {
    await mutes.mute(U, C, 3);

    const turn = await receive(mutes, signals({ distress: 60 }));
    expect(turn.quiet).toBeNull();
    expect(turn.receipt).toBe('read');
    expect(turn.stillMuted).toBe(false);
    expect(await initiationBlocked(mutes)).toBe(false);
  });

  it('answers a turn it could not read, without lifting the mute', async () => {
    await mutes.mute(U, C, 3);

    const turn = await receive(mutes, signals({ observed: false }));
    expect(turn.quiet).toBeNull();
    expect(turn.stillMuted).toBe(true);
  });

  it('ends by itself when the hours are up', async () => {
    await mutes.mute(U, C, 3);

    jest.advanceTimersByTime(3 * 60 * 60 * 1000 - 1000);
    expect(await mutes.isMuted(U, C)).toBe(true);

    jest.advanceTimersByTime(2000);
    expect(await mutes.isMuted(U, C)).toBe(false);
    expect((await receive(mutes, signals())).quiet).not.toBe(
      'the companion has them muted',
    );
    expect(await initiationBlocked(mutes)).toBe(false);
  });

  it('is per pair: muting one companion mutes nobody else', async () => {
    await mutes.mute(U, C, 3);
    expect(await mutes.isMuted(U, 'dawn')).toBe(false);
    expect(await mutes.isMuted('user-2', C)).toBe(false);
  });
});
