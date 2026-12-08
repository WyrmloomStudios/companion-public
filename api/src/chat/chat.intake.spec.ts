jest.mock('../cdb', () => ({ __esModule: true, default: {} }));

jest.mock('../links/oembed', () => ({
  oembedFor: jest.fn(async () => null),
}));
jest.mock('./silence', () => ({
  ...jest.requireActual('./silence'),
  decideSilence: jest.fn(() => null),
}));
jest.mock('./burst', () => ({
  MAX_BURST_MS: 1000,

  splitIntoBurst: (text: string) =>
    text.split('|').map((part) => ({ text: part, typingMs: 0 })),
}));

import { ChatHandlerService } from './chat.service';
import { DEFAULT_EMOTION_CONFIG } from '../emotion/emotion.engine';
import { rowToEmotionState } from '../emotion/emotion.utils';
import { neutralResult } from '../sentiment/sentiment.math';
import { deriveSignals } from '../emotion/emotion.signals';
import { unappraised } from '../appraisal/appraisal.types';
import { NO_INTRUSION } from '../emotion/intrusion';
import { decideSilence } from './silence';
import { ALREADY_TAKING_ONE } from './held-photo.told';
import { oembedFor } from '../links/oembed';
import {
  ALREADY_SENDING_ONE,
  LOOKED_ALREADY,
  NOTHING_WORTH_SENDING,
} from './send-link.told';
import type { FoundSeed } from '../found/found.repository';
import { CODEX_WORLD } from '../config/codex.config';
import type { GroupToolContext } from '../groups/group.tools';

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
async function until(predicate: () => boolean) {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return;
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  throw new Error('Expected progress did not occur');
}

const SAVEPOINT = { savepoint: 'inside the one saving the message' };

const TX = {
  transaction: async (work: (tx: unknown) => Promise<unknown>) =>
    work(SAVEPOINT),
};

function fixture() {
  const service = new (ChatHandlerService as unknown as new (
    ...args: unknown[]
  ) => ChatHandlerService)(
    ...(Array(ChatHandlerService.length).fill(undefined) as unknown[]),
  ) as any;
  const session = {
    userId: 'u',
    companionId: 'c',
    conversationId: 'conversation',
    ready: Promise.resolve(),
    turnChain: Promise.resolve(),
    intakeChain: Promise.resolve(),
    inbox: [],
    recent: [],
    pending: [],
    sockets: new Set(),
    inFlightTurns: 0,
    pendingIntakes: 0,
    caughtUpThrough: 0,

    generating: null as { abort: AbortController; committed: boolean } | null,
    discarded: false,
  };
  let seq = 0;
  const rows: any[] = [];
  const drafts: any[] = [];
  const state = rowToEmotionState({
    ...DEFAULT_EMOTION_CONFIG.baseline,
    closeness: 20,
    trustScore: 0.5,
    familiarity: 0,
    interactionCount: 0,
    userEmotionProfile: {},
    recentBids: [],
    updatedAt: new Date(),
  } as any);
  const sentiment = neutralResult();
  const emotionResult = {
    state,
    prev: state,
    sentiment,
    intrusion: NO_INTRUSION,
    appraisal: unappraised('skipped'),
    signals: deriveSignals(sentiment, 'hello'),
  };
  Object.assign(service, {
    mute: { isMuted: jest.fn(async () => false), unmute: jest.fn() },
    getSession: () => session,
    push: { notifyAway: jest.fn(async () => undefined) },

    exa: { available: false },
    maybeFinalize: jest.fn(async () => undefined),
    pause: jest.fn(async () => undefined),
    whatSheHasAround: jest.fn(async () => ({})),
    emotion: {
      prepareMessage: jest.fn(async () => {
        const draft = {
          value: emotionResult,
          commit: jest.fn(async () => undefined),
          discard: jest.fn(async () => undefined),
        };
        drafts.push(draft);
        return draft;
      }),
      getConfig: jest.fn(async () => DEFAULT_EMOTION_CONFIG),
    },
    messageRepo: {
      insertMany: jest.fn(
        async (
          messages: any[],
          _hooks?: unknown,
          alongside?: (
            tx: unknown,
            inserted: { id: string; seq: number }[],
          ) => Promise<void>,
        ) => {
          const before = rows.length;
          const seqs = messages.map((message) => {
            seq += 1;
            rows.push({ ...message, id: `id-${seq}`, seq });
            return seq;
          });

          if (alongside) {
            try {
              await alongside(
                TX,
                rows.slice(before).map((row) => ({ id: row.id, seq: row.seq })),
              );
            } catch (err) {
              rows.splice(before);
              throw err;
            }
          }
          return seqs;
        },
      ),
      markRead: jest.fn(async (_id, _at, through) =>
        rows
          .filter((row) => row.role === 'user' && row.seq <= through)
          .map((row) => row.seq),
      ),
    },
    memory: { retrieve: jest.fn(async () => []) },
    companions: {
      findById: jest.fn(async () => ({ name: 'Blue', interests: [] })),
    },
    storyDirector: { evaluateArcTriggers: jest.fn(async () => undefined) },
    prompt: {
      assemble: jest.fn(async () => ({
        prompt: 'system',
        offeredEventIds: [],
      })),
    },
    photos: { available: false },
    concerns: {
      mentionable: jest.fn(async () => []),
      markMentioned: jest.fn(async () => undefined),
    },
    llm: { chatWithTools: jest.fn(async () => 'hello') },
    config: { get: () => undefined },
  });
  const client: any = { id: 'socket', connected: true, emit: jest.fn() };
  const send = (
    content: string,
    id = content,
    socket = client,
    attachments: any[] = [],
  ) =>
    service.handleMessage(
      'u',
      'c',
      content,
      socket,
      attachments,
      undefined,
      id,
    );
  return { service, session, rows, drafts, client, send };
}

describe('durable burst intake', () => {
  it('marks what she held in full once something was said, and not before', async () => {
    const f = fixture();
    const markShown = jest.fn(async () => undefined);
    f.service.grudges = { markShown };
    f.service.prompt.assemble = jest.fn(async () => ({
      prompt: 'system',
      offeredEventIds: [],
      grudgesShown: ['row-1'],
    }));

    const error = new Error('provider aborted its request');
    error.name = 'AbortError';
    f.service.llm.chatWithTools.mockRejectedValueOnce(error);
    await f.send('first');
    expect(markShown).not.toHaveBeenCalled();

    await f.send('second');
    expect(markShown).toHaveBeenCalledWith(
      'u',
      'c',
      ['row-1'],
      expect.any(Date),
    );
  });

  it('settles a life detail into her life, once', async () => {
    const f = fixture();
    const applied: any[] = [];
    f.service.life = {
      load: jest.fn(async () => ({ version: 2, facts: [], applied: [] })),
      apply: jest.fn(async (_u: string, _c: string, change: any) => {
        applied.push(change);
        return { ok: true, life: {} };
      }),
    };
    let result = '';
    f.service.llm.chatWithTools.mockImplementationOnce(
      async (_p, _h, tools, execute) => {
        expect(
          tools.some((tool) => tool.function?.name === 'settle_life_detail'),
        ).toBe(true);
        result = await execute('settle_life_detail', {
          subject: 'employer',
          detail: 'You work at Urban Outfitters on the 16th Street Mall.',
        });
        return 'urban outfitters on the mall, duh';
      },
    );
    await f.send('which store do you work at');

    expect(result).toMatch(/^Settled/);
    expect(applied).toHaveLength(1);
    expect(applied[0]).toEqual(
      expect.objectContaining({ source: 'filled', basedOnVersion: 2 }),
    );

    expect(f.service.life.apply.mock.calls[0][3]).toEqual({
      most: Number.MAX_SAFE_INTEGER,
      windowMs: 1,
    });
  });

  beforeEach(() => jest.mocked(decideSilence).mockReturnValue(null));

  describe('taking a photograph', () => {
    const plan = { what: 'a selfie', seed: 1 };

    function withPhotos(f: ReturnType<typeof fixture>) {
      f.service.photos = {
        available: true,
        prepare: jest.fn(async () => ({ plan })),
      };
      f.service.pendingPhotos = {
        start: jest.fn(async () => 'held-1'),
        announce: jest.fn(async () => undefined),
        withhold: jest.fn(async () => 'a selfie'),
        forPrompt: jest.fn(async () => [] as string[]),
      };
      f.service.life = { load: jest.fn(async () => []) };

      f.service.schedule = {
        restingNow: jest.fn(async () => ({
          localHour: 14,
          resting: false,
          unknown: false,
        })),
      };
      return f;
    }

    const asked = {
      what: 'a selfie',
      subject: 'self',
      light: 'window light',
      camera: 'phone held high',
      background: 'curtains',
      framing: 'looking at the lens',
    };

    it('decides in the turn and attaches nothing to her reply', async () => {
      const f = withPhotos(fixture());
      let told = '';
      f.service.llm.chatWithTools.mockImplementationOnce(
        async (_p, _h, _t, execute) => {
          told = await execute('send_photo', asked);
          return 'hang on';
        },
      );

      await f.send('send a photo');

      expect(f.service.photos.prepare).toHaveBeenCalledWith(
        expect.objectContaining({
          subject: 'self',
          light: 'window light',
          camera: 'phone held high',
          background: 'curtains',
          feeling: expect.objectContaining({ energy: expect.any(Number) }),
        }),
      );
      expect(f.service.pendingPhotos.start).toHaveBeenCalledWith(
        expect.objectContaining({ plan, conversationId: 'conversation' }),
      );

      const reply = f.rows.find((row) => row.role === 'assistant');
      expect(reply.attachments).toBeUndefined();

      expect(told).toContain('not in what you are writing now');
    });

    it('sends what she said while taking it, and not the follow-up', async () => {
      const f = withPhotos(fixture());
      f.service.llm.chatWithTools.mockImplementationOnce(
        async (_p, _h, _t, execute, options) => {
          await options.onToolCall('hang on, one sec');
          await execute('send_photo', asked);
          return 'There you go, the whole setup on the counter';
        },
      );

      await f.send('send a photo');

      const hers = f.rows.filter((row) => row.role === 'assistant');
      expect(hers).toHaveLength(1);
      expect(String(hers[0].content)).not.toMatch(/you go/i);
    });

    it('still sends her answer when the photograph was declined', async () => {
      const f = withPhotos(fixture());
      f.service.photos.prepare = jest.fn(async () => ({
        declined: 'You cannot take this picture.',
      }));
      f.service.llm.chatWithTools.mockImplementationOnce(
        async (_p, _h, _t, execute, options) => {
          await options.onToolCall('hang on, one sec');
          await execute('send_photo', asked);
          return 'actually I am not anywhere near it, another time';
        },
      );

      await f.send('send a photo');

      expect(
        f.rows.filter((row) => row.role === 'assistant').length,
      ).toBeGreaterThan(1);
    });

    it('announces it with her reply, in the same transaction', async () => {
      const f = withPhotos(fixture());
      const order: string[] = [];
      f.service.messageRepo.insertMany.mockImplementation(
        async (
          messages: any[],
          _hooks?: unknown,
          alongside?: (tx: unknown) => Promise<void>,
        ) => {
          const seqs = messages.map((message) => {
            order.push(`saved:${message.role}`);
            f.rows.push({ ...message, seq: f.rows.length + 1 });
            return f.rows.length;
          });
          if (alongside) await alongside(TX);
          return seqs;
        },
      );
      f.service.pendingPhotos.announce.mockImplementation(async () => {
        order.push('announced');
      });
      f.service.llm.chatWithTools.mockImplementationOnce(
        async (_p, _h, _t, execute) => {
          await execute('send_photo', asked);
          return 'hang on';
        },
      );

      await f.send('send a photo');

      expect(f.service.pendingPhotos.announce).toHaveBeenCalledTimes(1);
      expect(f.service.pendingPhotos.announce).toHaveBeenCalledWith(
        ['held-1'],
        expect.any(Date),
        TX,
      );
      expect(order.indexOf('announced')).toBeGreaterThan(
        order.lastIndexOf('saved:assistant'),
      );
    });

    it('is promised as soon as her first message is saved', async () => {
      const f = withPhotos(fixture());
      let assistantSaves = 0;
      f.service.messageRepo.insertMany.mockImplementation(
        async (
          messages: any[],
          _hooks?: unknown,
          alongside?: (tx: unknown) => Promise<void>,
        ) => {
          if (messages.some((message) => message.role === 'assistant')) {
            assistantSaves += 1;
            if (assistantSaves === 2) throw new Error('database went away');
          }
          const seqs = messages.map((message) => {
            f.rows.push({ ...message, seq: f.rows.length + 1 });
            return f.rows.length;
          });
          if (alongside) await alongside(TX);
          return seqs;
        },
      );
      f.service.llm.chatWithTools.mockImplementationOnce(
        async (_p, _h, _t, execute) => {
          await execute('send_photo', asked);
          return 'hang on|taking it now';
        },
      );

      await f.send('send a photo');

      expect(f.service.pendingPhotos.announce).toHaveBeenCalledTimes(1);
      expect(f.service.pendingPhotos.announce).toHaveBeenCalledWith(
        ['held-1'],
        expect.any(Date),
        TX,
      );
    });

    it('is created promised when she already spoke before the tool', async () => {
      const f = withPhotos(fixture());
      f.service.llm.chatWithTools.mockImplementationOnce(
        async (_p, _h, _t, execute, options) => {
          await options.onToolCall('hang on, I will take one');
          await execute('send_photo', asked);
          throw new Error('the model went away mid-turn');
        },
      );

      await f.send('send a photo');

      expect(f.service.pendingPhotos.start).toHaveBeenCalledWith(
        expect.objectContaining({ announced: true }),
      );
      expect(f.service.pendingPhotos.announce).not.toHaveBeenCalled();
    });

    it('still takes one per turn when the first was created promised', async () => {
      const f = withPhotos(fixture());
      let second = '';
      f.service.llm.chatWithTools.mockImplementationOnce(
        async (_p, _h, _t, execute, options) => {
          await options.onToolCall('hang on, I will take one');
          await execute('send_photo', asked);
          second = await execute('send_photo', asked);
          return 'there';
        },
      );

      await f.send('send a photo');

      expect(f.service.pendingPhotos.start).toHaveBeenCalledTimes(1);
      expect(second).toBe(ALREADY_TAKING_ONE);
    });

    it('takes the reply with it when the announcement cannot be written', async () => {
      const f = withPhotos(fixture());
      f.service.pendingPhotos.announce.mockRejectedValueOnce(
        new Error('connection reset'),
      );
      f.service.llm.chatWithTools.mockImplementationOnce(
        async (_p, _h, _t, execute) => {
          await execute('send_photo', asked);
          return 'hang on';
        },
      );

      await f.send('send a photo');

      expect(f.service.pendingPhotos.announce).toHaveBeenCalledTimes(1);
      expect(f.rows.filter((row) => row.role === 'assistant')).toEqual([]);
    });

    it('still announces it when she writes nothing at all', async () => {
      const f = withPhotos(fixture());
      f.service.llm.chatWithTools.mockImplementationOnce(
        async (_p, _h, _t, execute) => {
          await execute('send_photo', asked);
          return '';
        },
      );

      await f.send('send a photo');

      expect(f.service.pendingPhotos.announce).toHaveBeenCalledWith(['held-1']);
    });

    it('does not announce from a turn that was torn down', async () => {
      const f = withPhotos(fixture());
      f.service.llm.chatWithTools.mockImplementationOnce(
        async (_p, _h, _t, execute) => {
          await execute('send_photo', asked);
          f.session.discarded = true;
          return 'hang on';
        },
      );

      await f.send('send a photo');

      expect(f.service.pendingPhotos.start).toHaveBeenCalledTimes(1);
      expect(f.service.pendingPhotos.announce).not.toHaveBeenCalled();
    });

    it('does not promise from a message saved after the turn was torn down', async () => {
      const f = withPhotos(fixture());
      f.service.llm.chatWithTools.mockImplementationOnce(
        async (_p, _h, _t, execute, options) => {
          await execute('send_photo', asked);
          f.session.discarded = true;
          await options.onToolCall('one more thing');
          return '';
        },
      );

      await f.send('send a photo');

      expect(f.service.pendingPhotos.announce).not.toHaveBeenCalled();
    });

    it('still promises from a message saved while the server shuts down', async () => {
      const f = withPhotos(fixture());
      f.service.llm.chatWithTools.mockImplementationOnce(
        async (_p, _h, _t, execute, options) => {
          await execute('send_photo', asked);
          f.service.shuttingDown = true;
          await options.onToolCall('taking your photo now');
          return '';
        },
      );

      await f.send('send a photo');

      expect(f.service.pendingPhotos.announce).toHaveBeenCalledWith(
        ['held-1'],
        expect.any(Date),
        TX,
      );
    });

    it('says a refusal in the turn and starts nothing', async () => {
      const f = withPhotos(fixture());
      f.service.photos.prepare.mockResolvedValueOnce({
        declined: 'not something you would send yet',
      });
      let told = '';
      f.service.llm.chatWithTools.mockImplementationOnce(
        async (_p, _h, _t, execute) => {
          told = await execute('send_photo', asked);
          return 'maybe later';
        },
      );

      await f.send('send a photo');

      expect(told).toBe('not something you would send yet');
      expect(f.service.pendingPhotos.start).not.toHaveBeenCalled();
      expect(f.service.pendingPhotos.announce).not.toHaveBeenCalled();
    });

    it('takes only one per turn', async () => {
      const f = withPhotos(fixture());
      let second = '';
      f.service.llm.chatWithTools.mockImplementationOnce(
        async (_p, _h, _t, execute) => {
          await execute('send_photo', asked);
          second = await execute('send_photo', asked);
          return 'hang on';
        },
      );

      await f.send('send two photos');

      expect(f.service.pendingPhotos.start).toHaveBeenCalledTimes(1);
      expect(second).toContain('already taking a photo');
    });

    it('passes on when she chose to send it', async () => {
      const f = withPhotos(fixture());
      f.service.llm.chatWithTools.mockImplementationOnce(
        async (_p, _h, _t, execute) => {
          await execute('send_photo', { ...asked, send_in_minutes: 5 });
          return 'give me a few';
        },
      );

      await f.send('send a photo');

      expect(f.service.pendingPhotos.start).toHaveBeenCalledWith(
        expect.objectContaining({ sendInMinutes: 5 }),
      );
    });

    it('lets her change her mind', async () => {
      const f = withPhotos(fixture());
      let told = '';
      f.service.llm.chatWithTools.mockImplementationOnce(
        async (_p, _h, _t, execute) => {
          told = await execute('withhold_photo', {});
          return 'actually, never mind';
        },
      );

      await f.send('where is the photo');

      expect(f.service.pendingPhotos.withhold).toHaveBeenCalledWith(
        'u',
        'c',
        expect.any(Date),

        null,
      );
      expect(told).toContain('will not arrive');
    });

    it('tells her about photographs she is taking', async () => {
      const f = withPhotos(fixture());
      f.service.pendingPhotos.forPrompt.mockResolvedValueOnce([
        'You are taking a photo of a selfie.',
      ]);

      await f.send('hey');

      const [prompt] = f.service.llm.chatWithTools.mock.calls[0];
      expect(prompt).toContain('## Photos you are taking');
      expect(prompt).toContain('You are taking a photo of a selfie.');
    });
  });

  it('shows typing only after text is ready and clears it before saving', async () => {
    const f = fixture();
    const reply = deferred<string>();
    f.service.llm.chatWithTools.mockReturnValueOnce(reply.promise);
    const sending = f.send('hey');
    await until(() => f.service.llm.chatWithTools.mock.calls.length === 1);
    expect(f.client.emit).not.toHaveBeenCalledWith(
      'companion:activity',
      expect.objectContaining({ state: 'composing' }),
    );
    reply.resolve('hey');
    await sending;
    const states = f.client.emit.mock.calls
      .filter(([event]) => event === 'companion:activity')
      .map(([, payload]) => payload.state);
    expect(states).toEqual(['composing', 'idle']);
    expect(f.service.pause).toHaveBeenCalledWith(3000);
  });

  it('keeps the follow-up generation quiet after a tool finishes', async () => {
    const f = fixture();
    const reply = deferred<string>();
    let toolFinished = false;
    f.service.executeTool = jest.fn(async (_name, _args, activity) => {
      activity('searching');
      return 'found it';
    });
    f.service.llm.chatWithTools.mockImplementationOnce(
      async (_p, _h, _t, execute) => {
        await execute('look_up_fact', {});
        toolFinished = true;
        return reply.promise;
      },
    );
    const sending = f.send('look it up');
    await until(() => toolFinished);
    expect(
      f.client.emit.mock.calls
        .filter(([event]) => event === 'companion:activity')
        .map(([, payload]) => payload.state),
    ).toEqual(['searching', 'idle']);
    reply.resolve('found it');
    await sending;
  });

  it('cancels on arrival even when the new message is still saving', async () => {
    const f = fixture();
    const reply = deferred<string>();
    const save = deferred();
    let saving = false;
    let signal!: AbortSignal;
    const original = f.service.messageRepo.insertMany.getMockImplementation();
    f.service.messageRepo.insertMany.mockImplementation(async (rows) => {
      if (rows[0].role === 'user' && rows[0].content === 'second') {
        saving = true;
        await save.promise;
      }
      return original(rows);
    });
    f.service.llm.chatWithTools.mockImplementationOnce(
      (_p, _h, _t, _e, options) => {
        signal = options.signal;

        return reply.promise;
      },
    );
    const first = f.send('first');
    await until(() => !!signal);
    const second = f.send('second');
    await until(() => saving);
    const canceledBeforeSave = signal.aborted;
    reply.resolve('obsolete answer');
    await until(() =>
      signal.aborted
        ? f.session.generating === null
        : f.session.generating?.committed === true,
    );
    save.resolve();
    await Promise.all([first, second]);
    expect(canceledBeforeSave).toBe(true);
    expect(
      f.service.emotion.prepareMessage.mock.calls.map((call) => call[2]),
    ).toEqual(['first', 'first\nsecond']);
    expect(f.rows.filter((row) => row.role === 'assistant')).toHaveLength(1);
    expect(f.session.pendingIntakes).toBe(0);
  });

  it('retries the original intake when the canceling message fails to save', async () => {
    const f = fixture();
    let signal!: AbortSignal;
    const original = f.service.messageRepo.insertMany.getMockImplementation();
    f.service.messageRepo.insertMany.mockImplementation(async (rows) => {
      if (rows[0].role === 'user' && rows[0].content === 'second') {
        throw new Error('save failed');
      }
      return original(rows);
    });
    f.service.llm.chatWithTools.mockImplementationOnce(
      (_p, _h, _t, _e, options) => {
        signal = options.signal;
        return new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), {
            once: true,
          });
        });
      },
    );
    const first = f.send('first');
    await until(() => !!signal);
    await Promise.all([first, f.send('second')]);
    expect(signal.aborted).toBe(true);
    expect(
      f.service.emotion.prepareMessage.mock.calls.map((call) => call[2]),
    ).toEqual(['first', 'first']);
    expect(f.rows.map((row) => row.content)).toEqual(['first', 'hello']);
    expect(f.client.emit).toHaveBeenCalledWith(
      'error',
      expect.objectContaining({ clientMessageId: 'second' }),
    );
    expect(f.drafts[0].commit).not.toHaveBeenCalled();
    expect(f.drafts[1].commit).toHaveBeenCalledTimes(1);
    expect(f.session.pendingIntakes).toBe(0);
    expect(f.session.inFlightTurns).toBe(0);
  });

  it('releases completed intake capacity while a later reply is still running', async () => {
    const f = fixture();
    const firstReply = deferred<string>();
    const nextReply = deferred<string>();
    f.service.llm.chatWithTools.mockImplementationOnce(
      async (_p, _h, _t, _e, options) => {
        await options.onToolCall('already speaking');
        return firstReply.promise;
      },
    );
    f.service.llm.chatWithTools.mockImplementationOnce(
      async (_p, _h, _t, _e, options) => {
        await options.onToolCall('answering the fifth');
        return nextReply.promise;
      },
    );
    const firstFour = Array.from({ length: 4 }, (_, i) =>
      f.send(`initial ${i}`),
    );
    await until(() => f.rows.some((row) => row.role === 'assistant'));
    const fifth = f.send('fifth');
    await until(() => f.rows.filter((row) => row.role === 'user').length === 5);
    firstReply.resolve('first batch done');
    await until(() => f.service.llm.chatWithTools.mock.calls.length === 2);
    const sixth = f.send('sixth');
    nextReply.resolve('done');
    await Promise.all([...firstFour, fifth, sixth]);
    expect(
      f.client.emit.mock.calls.filter(
        ([event, payload]) =>
          event === 'error' && payload.clientMessageId === 'sixth',
      ),
    ).toHaveLength(0);
    expect(f.rows.filter((row) => row.role === 'user')).toHaveLength(6);
    expect(f.session.pendingIntakes).toBe(0);
    expect(f.session.inFlightTurns).toBe(0);
  });

  it('reports genuine provider abort errors instead of silently abandoning the batch', async () => {
    const f = fixture();
    const error = new Error('provider aborted its request');
    error.name = 'AbortError';
    f.service.llm.chatWithTools.mockRejectedValueOnce(error);
    await Promise.all([f.send('one'), f.send('two')]);
    expect(f.client.emit).toHaveBeenCalledWith(
      'error',
      expect.objectContaining({ throughSeq: 2 }),
    );
    expect(f.drafts[0].commit).not.toHaveBeenCalled();
    expect(f.drafts[0].discard).toHaveBeenCalled();
    await f.send('next');
    expect(f.rows.filter((row) => row.role === 'assistant')).toHaveLength(1);
  });

  it('correlates queue overflow to the rejected bubble without canceling admitted work', async () => {
    const f = fixture();
    const admitted = Array.from({ length: 5 }, (_, i) =>
      f.send(`message ${i}`),
    );
    await f.send('overflow', 'overflow-id');
    await Promise.all(admitted);
    expect(f.client.emit).toHaveBeenCalledWith(
      'error',
      expect.objectContaining({
        clientMessageId: 'overflow-id',
        retryable: true,
      }),
    );
    expect(f.rows.filter((row) => row.role === 'user')).toHaveLength(5);
    expect(f.service.llm.chatWithTools).toHaveBeenCalledTimes(1);
  });

  it('commits before a tool effect even when the model supplies no pre-message', async () => {
    const f = fixture();
    const toolFinished = deferred<string>();
    let toolStarted = false;
    let signal!: AbortSignal;
    f.service.executeTool = jest.fn(async () => {
      toolStarted = true;
      return toolFinished.promise;
    });
    f.service.llm.chatWithTools.mockImplementationOnce(
      async (_p, _h, _t, execute, options) => {
        signal = options.signal;
        await execute('look_up_fact', {});
        return 'found it';
      },
    );
    const first = f.send('look it up');
    await until(() => toolStarted);
    expect(f.drafts[0].commit).toHaveBeenCalledTimes(1);
    const second = f.send('also this');
    await until(() => f.rows.filter((row) => row.role === 'user').length === 2);
    expect(signal.aborted).toBe(false);
    toolFinished.resolve('result');
    await Promise.all([first, second]);
    expect(f.service.executeTool).toHaveBeenCalledTimes(1);
  });

  it('keeps three durable bubbles but appraises and answers one intake', async () => {
    const f = fixture();
    await Promise.all([f.send('hey'), f.send('how r u'), f.send('tonight')]);
    expect(
      f.rows.filter((row) => row.role === 'user').map((row) => row.content),
    ).toEqual(['hey', 'how r u', 'tonight']);
    expect(f.service.emotion.prepareMessage).toHaveBeenCalledTimes(1);
    expect(f.service.emotion.prepareMessage.mock.calls[0][2]).toBe(
      'hey\nhow r u\ntonight',
    );
    expect(f.service.llm.chatWithTools).toHaveBeenCalledTimes(1);
    expect(f.service.llm.chatWithTools.mock.calls[0][1]).toEqual([
      { role: 'user', content: 'hey\nhow r u\ntonight' },
    ]);
    expect(f.client.emit).toHaveBeenCalledWith(
      'response:end',
      expect.objectContaining({ throughSeq: 3 }),
    );
    expect(f.session.inFlightTurns).toBe(0);
  });

  it('receipts the next message while generation is blocked, aborts, and recombines', async () => {
    const f = fixture();
    let signal!: AbortSignal;
    f.service.llm.chatWithTools.mockImplementationOnce(
      (_p, _h, _t, _e, options) => {
        signal = options.signal;
        return new Promise((_resolve, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason), {
            once: true,
          }),
        );
      },
    );
    const first = f.send('hey');
    await until(() => !!signal);
    const second = f.send('how r u');
    await Promise.all([first, second]);
    expect(signal.aborted).toBe(true);
    expect(f.client.emit).toHaveBeenCalledWith(
      'message:receipt',
      expect.objectContaining({
        clientMessageId: 'how r u',
        state: 'sent',
        seq: 2,
      }),
    );
    expect(f.drafts[0].commit).not.toHaveBeenCalled();
    expect(f.drafts[0].discard).toHaveBeenCalled();
    expect(f.drafts[1].commit).toHaveBeenCalledTimes(1);
    expect(f.service.emotion.prepareMessage.mock.calls[1][2]).toBe(
      'hey\nhow r u',
    );
    expect(
      f.client.emit.mock.calls.filter(([event]) => event === 'error'),
    ).toHaveLength(0);
    expect(f.rows.filter((row) => row.role === 'assistant')).toHaveLength(1);
  });

  it('cancels appraisal before starting obsolete generation', async () => {
    const f = fixture();
    let signal!: AbortSignal;
    f.service.emotion.prepareMessage.mockImplementationOnce(
      (_u, _c, _text, _history, abortSignal) => {
        signal = abortSignal;
        return new Promise((_resolve, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason), {
            once: true,
          }),
        );
      },
    );
    const first = f.send('hey');
    await until(() => !!signal);
    const second = f.send('tonight');
    await Promise.all([first, second]);
    expect(signal.aborted).toBe(true);
    expect(f.service.llm.chatWithTools).toHaveBeenCalledTimes(1);
  });

  it('finishes a committed reply and includes it in the next intake history', async () => {
    const f = fixture();
    const release = deferred<string>();
    let signal!: AbortSignal;
    f.service.llm.chatWithTools.mockImplementationOnce(
      async (_p, _h, _t, _e, options) => {
        signal = options.signal;
        await options.onToolCall('one moment');
        return release.promise;
      },
    );
    const first = f.send('first');
    await until(() => f.rows.some((row) => row.role === 'assistant'));
    const second = f.send('second');
    await until(() => f.rows.filter((row) => row.role === 'user').length === 2);
    expect(signal.aborted).toBe(false);
    release.resolve('finished');
    await Promise.all([first, second]);
    expect(f.service.emotion.prepareMessage.mock.calls[1][2]).toBe('second');
    const history = f.service.llm.chatWithTools.mock.calls[1][1];
    expect(
      history.some(
        (message) =>
          message.role === 'assistant' && message.content.includes('finished'),
      ),
    ).toBe(true);
    expect(history.at(-1)).toEqual({ role: 'user', content: 'second' });
  });

  it('claims the reply before its first insert yields', async () => {
    const f = fixture();
    const blocked = deferred();
    const original = f.service.messageRepo.insertMany.getMockImplementation();
    let writing = false;
    f.service.messageRepo.insertMany.mockImplementation(async (rows) => {
      if (rows[0].role === 'assistant' && !writing) {
        writing = true;
        await blocked.promise;
      }
      return original(rows);
    });
    const first = f.send('first');
    await until(() => writing);
    const second = f.send('second');
    expect(f.session.inFlightTurns).toBe(2);
    expect(f.session.generating!.committed).toBe(true);
    blocked.resolve();
    await Promise.all([first, second]);
    expect(
      f.service.emotion.prepareMessage.mock.calls.map((call) => call[2]),
    ).toEqual(['first', 'second']);
  });

  it('reports a failed save by client id and still handles later intake', async () => {
    const f = fixture();
    f.service.messageRepo.insertMany.mockRejectedValueOnce(
      new Error('database down'),
    );
    await Promise.all([f.send('lost', 'a'), f.send('saved', 'b')]);
    expect(f.client.emit).toHaveBeenCalledWith(
      'error',
      expect.objectContaining({ clientMessageId: 'a' }),
    );
    expect(f.service.emotion.prepareMessage.mock.calls[0][2]).toBe('saved');
    expect(f.rows.filter((row) => row.role === 'user')).toHaveLength(1);
  });

  it('logs where a turn spent its time, once, however it ended', async () => {
    const f = fixture();
    const log = jest.spyOn(f.service.logger, 'log');
    await f.send('hey');
    const lines = log.mock.calls
      .map(([line]) => String(line))
      .filter((line) => line.startsWith('Turn timing'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(
      /^Turn timing \(replied\): wait .* · appraise .* · context .* · decide .* · prompt .* · model .* · deliver .* · first shown .* · total /,
    );

    log.mockClear();
    jest.mocked(decideSilence).mockReturnValue('asleep' as any);
    await f.send('you there');
    expect(
      log.mock.calls
        .map(([line]) => String(line))
        .filter((l) => l.startsWith('Turn timing')),
    ).toEqual([expect.stringMatching(/^Turn timing \(silent\): /)]);
  });

  it('remembers the person a settled detail is about', async () => {
    const f = fixture();
    f.service.life = {
      load: jest.fn(async () => ({ version: 0, facts: [], applied: [] })),
      apply: jest.fn(async () => ({ ok: true, life: {} })),
    };
    f.service.people = { remember: jest.fn(() => Promise.resolve()) };
    f.service.llm.chatWithTools.mockImplementationOnce(
      async (_p, _h, _t, execute) => {
        await execute('settle_life_detail', {
          subject: 'ex',
          detail: 'You dated Jordan for two years; it ended over a move.',
          person: { name: 'Jordan', relation: 'ex' },
        });
        return 'jordan. long story';
      },
    );
    await f.send('who was your last ex');
    expect(f.service.people.remember).toHaveBeenCalledWith(
      'u',
      'c',
      [
        {
          name: 'Jordan',
          relation: 'ex',
          about: 'You dated Jordan for two years; it ended over a move.',
        },
      ],
      'chat',
    );
  });

  it('mutes them through the real tool', async () => {
    const f = fixture();
    f.service.mute.mute = jest.fn(async () => new Date());
    let result = '';
    f.service.llm.chatWithTools.mockImplementationOnce(
      async (_p, _h, _t, execute) => {
        result = await execute('mute_them', { hours: 3 });
        return 'and muted';
      },
    );
    await f.send('whatever');
    expect(result).toMatch(/^Muted for 3 hours/);
    expect(f.service.mute.mute).toHaveBeenCalledWith('u', 'c', 3);
  });

  it('hands a mute to the silence decision and leaves the message at sent', async () => {
    const f = fixture();
    f.service.mute.isMuted = jest.fn(async () => true);
    jest
      .mocked(decideSilence)
      .mockReturnValue('the companion has them muted' as any);
    await f.send('u there?');
    expect(decideSilence).toHaveBeenCalledWith(
      expect.objectContaining({ muted: true }),
    );
    expect(f.client.emit).toHaveBeenCalledWith(
      'message:receipt',
      expect.objectContaining({ state: 'sent' }),
    );
    expect(f.service.llm.chatWithTools).not.toHaveBeenCalled();
    expect(f.service.mute.unmute).not.toHaveBeenCalled();
  });

  it('lifts the mute for somebody who is struggling', async () => {
    const f = fixture();
    f.service.mute.isMuted = jest.fn(async () => true);
    const prepare = f.service.emotion.prepareMessage.getMockImplementation();
    f.service.emotion.prepareMessage.mockImplementationOnce(
      async (...args: unknown[]) => {
        const draft = await prepare(...args);
        draft.value = {
          ...draft.value,
          signals: { ...draft.value.signals, observed: true, distress: 60 },
        };
        return draft;
      },
    );
    await f.send('i really cant do this anymore');
    expect(f.service.mute.unmute).toHaveBeenCalledWith('u', 'c');
    expect(decideSilence).toHaveBeenCalledWith(
      expect.objectContaining({ muted: false }),
    );
  });

  it('settles every sender in a silent batch', async () => {
    const f = fixture();
    jest.mocked(decideSilence).mockReturnValue('asleep' as any);
    const other = { id: 'other', connected: true, emit: jest.fn() };
    await Promise.all([f.send('one'), f.send('two', 'two', other)]);
    for (const socket of [f.client, other]) {
      expect(socket.emit).toHaveBeenCalledWith('response:end', {
        silent: true,
        throughSeq: 2,
      });
    }
    expect(f.drafts[0].commit).toHaveBeenCalledTimes(1);
    expect(f.service.llm.chatWithTools).not.toHaveBeenCalled();

    expect(f.service.push.notifyAway).not.toHaveBeenCalled();
  });
});

describe('expectation reading cannot break intake', () => {
  it('survives the dependency being absent entirely', async () => {
    const f = fixture();

    await f.send('can you make dinner tomorrow at 7:30');

    expect(f.rows.some((row) => row.role === 'user')).toBe(true);
    expect(f.client.emit.mock.calls.some(([event]) => event === 'error')).toBe(
      false,
    );
  });

  it('survives a drain that throws synchronously', async () => {
    const f = fixture();
    f.service.expectations = {
      drain: () => {
        throw new Error('no database');
      },
    };

    await f.send('can you make dinner tomorrow at 7:30');

    expect(f.rows.some((row) => row.role === 'user')).toBe(true);
    expect(f.client.emit.mock.calls.some(([event]) => event === 'error')).toBe(
      false,
    );
  });

  it('survives working out what to raise throwing synchronously', async () => {
    const f = fixture();
    f.service.expectations = {
      drain: () =>
        Promise.resolve({
          examined: 0,
          asked: 0,
          applied: 0,
          skipped: 0,
          stopped: null,
        }),
      toRaise: () => {
        throw new Error('no database');
      },
    };

    await f.send('can you make dinner tomorrow at 7:30');

    expect(f.rows.some((row) => row.role === 'user')).toBe(true);
    expect(f.client.emit.mock.calls.some(([event]) => event === 'error')).toBe(
      false,
    );
  });

  it('survives working out what to raise rejecting', async () => {
    const f = fixture();
    f.service.expectations = {
      drain: () =>
        Promise.resolve({
          examined: 0,
          asked: 0,
          applied: 0,
          skipped: 0,
          stopped: null,
        }),
      toRaise: () => Promise.reject(new Error('provider is down')),
    };

    await f.send('can you make dinner tomorrow at 7:30');

    expect(f.rows.some((row) => row.role === 'user')).toBe(true);
    expect(f.client.emit.mock.calls.some(([event]) => event === 'error')).toBe(
      false,
    );
  });

  it('survives a drain that rejects', async () => {
    const f = fixture();
    f.service.expectations = {
      drain: () => Promise.reject(new Error('provider is down')),
    };

    await f.send('can you make dinner tomorrow at 7:30');

    expect(f.rows.some((row) => row.role === 'user')).toBe(true);
    expect(f.client.emit.mock.calls.some(([event]) => event === 'error')).toBe(
      false,
    );
  });

  it('and does kick the drain for the conversation it just wrote to', async () => {
    const f = fixture();
    const kicked: string[] = [];
    f.service.expectations = {
      drain: (conversationId: string) => {
        kicked.push(conversationId);
        return Promise.resolve({
          examined: 0,
          asked: 0,
          applied: 0,
          skipped: 0,
          stopped: null,
        });
      },
    };

    await f.send('can you make dinner tomorrow at 7:30');

    expect(kicked).toEqual(['conversation']);
  });
});

describe('reading before replying', () => {
  beforeEach(() => jest.mocked(decideSilence).mockReturnValue(null));

  function recorded() {
    const order: string[] = [];
    const f = fixture();

    const appraise = f.service.emotion.prepareMessage;
    f.service.emotion = {
      ...f.service.emotion,
      prepareMessage: jest.fn(async (...args: unknown[]) => {
        order.push('appraised');
        return appraise(...args);
      }),
    };

    return { f, order };
  }

  it('starts the read before paying for the appraisal', async () => {
    const { f, order } = recorded();
    f.service.expectations = {
      drain: async () => ({}),
      readNow: jest.fn(async () => {
        order.push('reading started');
        return 'read';
      }),
    };

    await f.send('can you make dinner tomorrow at 7:30');

    expect(order).toEqual(['reading started', 'appraised']);
  });

  it('waits for it before the reply is sent', async () => {
    const { f, order } = recorded();
    let release = () => {};
    const held = new Promise<'read'>((resolve) => {
      release = () => resolve('read');
    });

    f.service.expectations = {
      drain: async () => ({}),
      readNow: jest.fn(() => {
        order.push('reading started');
        return held.then((got) => {
          order.push('reading finished');
          return got;
        });
      }),
    };

    const sent = f.send('can you make dinner tomorrow at 7:30');

    await until(() => order.includes('appraised'));
    expect(f.rows.some((row) => row.role === 'assistant')).toBe(false);

    release();
    await sent;

    expect(f.rows.some((row) => row.role === 'assistant')).toBe(true);
    expect(order.indexOf('reading finished')).toBeLessThan(order.length);
  });

  it('replies anyway when the read gives up', async () => {
    const { f } = recorded();
    f.service.expectations = {
      drain: async () => ({}),
      readNow: jest.fn(async () => 'still reading'),
    };

    await f.send('can you make dinner tomorrow at 7:30');

    expect(f.rows.some((row) => row.role === 'assistant')).toBe(true);
    expect(f.client.emit.mock.calls.some(([event]) => event === 'error')).toBe(
      false,
    );
  });

  it('replies anyway when starting the read throws', async () => {
    const { f } = recorded();
    f.service.expectations = {
      drain: async () => ({}),
      readNow: () => {
        throw new Error('no database');
      },
    };

    await f.send('can you make dinner tomorrow at 7:30');

    expect(f.rows.some((row) => row.role === 'assistant')).toBe(true);
    expect(f.client.emit.mock.calls.some(([event]) => event === 'error')).toBe(
      false,
    );
  });
});

describe('deleting a conversation with photographs on their way', () => {
  it('stops them before listing images to remove', async () => {
    const f = fixture();
    const order: string[] = [];
    f.service.pendingPhotos = {
      abandonFor: jest.fn(async () => {
        order.push('abandoned');
        return 1;
      }),
    };
    f.service.images = {
      pathsFor: jest.fn(async () => {
        order.push('listed images');
        return [] as string[];
      }),
    };
    f.service.messageRepo.findConversationId = jest.fn(async () => null);
    f.service.emotion.forgetConversation = jest.fn(async () => undefined);

    await f.service.deleteConversationData('u', 'c', async () => {
      order.push('deleted rows');
    });

    expect(order).toEqual(['abandoned', 'listed images', 'deleted rows']);
    expect(f.service.pendingPhotos.abandonFor).toHaveBeenCalledWith('u', 'c');
  });

  it('carries on when stopping them fails', async () => {
    const f = fixture();
    let deleted = false;
    f.service.pendingPhotos = {
      abandonFor: () => {
        throw new Error('no database');
      },
    };
    f.service.images = { pathsFor: jest.fn(async () => [] as string[]) };
    f.service.messageRepo.findConversationId = jest.fn(async () => null);
    f.service.emotion.forgetConversation = jest.fn(async () => undefined);

    await f.service.deleteConversationData('u', 'c', async () => {
      deleted = true;
    });

    expect(deleted).toBe(true);
  });
});

describe('a picture gets looked at whether or not she replies', () => {
  const photo = {
    url: 'http://localhost:3000/dev/files/a.jpg',
    name: 'a.jpg',
    size: 1024,
    isImage: true,
    isVideo: false,
  };

  function watching(f: ReturnType<typeof fixture>) {
    const glanced: unknown[] = [];
    f.service.glance = jest.fn(async (session: unknown) => {
      glanced.push(session);
    });
    return glanced;
  }

  beforeEach(() => jest.mocked(decideSilence).mockReturnValue(null));

  it('starts looking when the message arrives', async () => {
    const f = fixture();
    const glanced = watching(f);

    await f.send('look at this', 'm1', f.client, [photo]);
    await until(() => glanced.length > 0);

    expect(glanced).toEqual([f.session]);
  });

  it('starts looking even when she says nothing back', async () => {
    const f = fixture();
    const glanced = watching(f);
    jest.mocked(decideSilence).mockReturnValue('asleep' as any);

    await f.send('look at this', 'm1', f.client, [photo]);
    await until(() => glanced.length > 0);

    expect(glanced).toEqual([f.session]);

    expect(f.rows.some((row) => row.role === 'assistant')).toBe(false);
  });

  it('starts looking before the model is asked for a reply', async () => {
    const f = fixture();
    const order: string[] = [];
    f.service.glance = jest.fn(async () => {
      order.push('glance');
    });
    f.service.llm.chatWithTools.mockImplementationOnce(async () => {
      order.push('model');
      return 'nice photo';
    });

    await f.send('look at this', 'm1', f.client, [photo]);
    await until(() => order.includes('glance') && order.includes('model'));

    expect(order[0]).toBe('glance');
  });

  it('has the message in the buffer before it looks', async () => {
    const f = fixture();
    const held: unknown[] = [];
    f.service.glance = jest.fn(async (session: any) => {
      held.push(JSON.parse(JSON.stringify(session.recent)));
    });

    await f.send('look at this', 'm1', f.client, [photo]);
    await until(() => held.length > 0);

    expect((held[0] as any[])[0]).toMatchObject({
      role: 'user',
      attachments: [photo],
    });
  });

  it('survives a glance that rejects', async () => {
    const f = fixture();
    f.service.glance = jest.fn(() => Promise.reject(new Error('overloaded')));

    await f.send('look at this', 'm1', f.client, [photo]);

    expect(f.rows.some((row) => row.role === 'user')).toBe(true);
    expect(f.client.emit.mock.calls.some(([event]) => event === 'error')).toBe(
      false,
    );
  });

  it('survives the vision dependency being absent entirely', async () => {
    const f = fixture();

    await f.send('look at this', 'm1', f.client, [photo]);

    expect(f.rows.some((row) => row.role === 'user')).toBe(true);
    expect(f.client.emit.mock.calls.some(([event]) => event === 'error')).toBe(
      false,
    );
  });

  it('looks at nothing when no picture arrived', async () => {
    const f = fixture();
    const glanced = watching(f);

    await f.send('just talking');

    expect(glanced).toEqual([f.session]);

    expect(f.service.glance).toHaveBeenCalledTimes(1);
  });
});

describe('sending a link mid-reply', () => {
  const SEED: FoundSeed = {
    link: {
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      provider: 'youtube',
      embedId: 'dQw4w9WgXcQ',
      host: 'youtube.com',
    },
    title: 'Weightless (Marconi Union)',
    thumbnail: null,
    why: 'They said the week was loud.',
  };
  const ASK = {
    looking_for: 'weightless marconi union',
    kind: 'song',
    why: 'They said the week was loud.',
  };

  function sharing(seed: FoundSeed | null = SEED) {
    const f = fixture();
    f.service.exa = { available: true };
    f.service.finder = {
      lookFor: jest.fn(async () =>
        seed ? { seed } : { seed: null, why: 'nothing shareable' },
      ),
    };
    f.service.found = { record: jest.fn(async () => true) };
    return f;
  }

  const assistantRows = (f: ReturnType<typeof fixture>) =>
    f.rows.filter((row) => row.role === 'assistant');

  it('is offered with a search', async () => {
    const f = sharing();
    let offered: any;
    f.service.llm.chatWithTools.mockImplementationOnce(
      async (_p: unknown, _h: unknown, tools: any[]) => {
        offered = tools.find((tool) => tool.function?.name === 'send_link');
        return 'ok';
      },
    );
    await f.send('hello');
    expect(offered).toBeDefined();
    expect(Object.keys(offered.function.parameters.properties)).toEqual([
      'looking_for',
      'kind',
      'why',
    ]);
  });

  it('is not offered without a search', async () => {
    const f = fixture();
    let names: string[] = [];
    f.service.llm.chatWithTools.mockImplementationOnce(
      async (_p: unknown, _h: unknown, tools: any[]) => {
        names = tools.map((tool) => tool.function?.name);
        return 'ok';
      },
    );
    await f.send('hello');
    expect(names).not.toContain('send_link');
  });

  it('puts the link on the first message said after it, records it with that row, and charges asked', async () => {
    const f = sharing();
    let told = '';
    f.service.llm.chatWithTools.mockImplementationOnce(
      async (_p: unknown, _h: unknown, _t: unknown, execute: any) => {
        told = await execute('send_link', ASK);
        return 'this one|the bit at two minutes';
      },
    );
    await f.send('my week has been so loud');

    expect(told).toMatch(/You are sending them "Weightless/);
    expect(told).toMatch(/plays right there/);
    expect(f.service.finder.lookFor).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'u',
        companionId: 'c',
        why: 'They said the week was loud.',
        query: expect.objectContaining({
          query: 'weightless marconi union',
          kind: 'song',
        }),
        charge: { kind: 'asked', tool: 'send_link' },
      }),
    );

    const [first, second] = assistantRows(f);
    expect(first.attachments).toEqual([
      expect.objectContaining({
        kind: 'link',
        url: SEED.link.url,
        title: SEED.title,
        provider: 'youtube',
        embedId: 'dQw4w9WgXcQ',
        size: 0,
      }),
    ]);
    expect(second.attachments).toBeUndefined();

    expect(f.service.found.record).toHaveBeenCalledWith(
      SAVEPOINT,
      { userId: 'u', companionId: 'c' },
      SEED,
      first.id,
    );

    const chunk = f.client.emit.mock.calls.find(
      ([event, payload]: [string, any]) =>
        event === 'response:chunk' && payload.attachments,
    );
    expect(chunk?.[1].seq).toBe(first.seq);
    expect(f.service.push.notifyAway).toHaveBeenCalledWith(
      'u',
      'c',
      expect.objectContaining({ link: true, photo: false }),
    );
  });

  it('rides on a pre-message when that is the first thing said after it', async () => {
    const f = sharing();
    f.service.llm.chatWithTools.mockImplementationOnce(
      async (
        _p: unknown,
        _h: unknown,
        _t: unknown,
        execute: any,
        options: any,
      ) => {
        await options.onToolCall('oh wait I know one', ['send_link']);
        await execute('send_link', ASK);
        await options.onToolCall('hang on', ['look_up_fact']);
        return 'there';
      },
    );
    await f.send('something slow');
    const said = assistantRows(f);
    expect(said).toHaveLength(3);
    expect(said[0].attachments).toBeUndefined();
    expect(said[1].attachments).toHaveLength(1);
    expect(said[2].attachments).toBeUndefined();
    expect(f.service.found.record).toHaveBeenCalledTimes(1);
    expect(f.service.found.record).toHaveBeenCalledWith(
      SAVEPOINT,
      { userId: 'u', companionId: 'c' },
      SEED,
      said[1].id,
    );
  });

  it('goes as a message of its own when the link was found and nothing was said', async () => {
    const f = sharing();
    f.service.llm.chatWithTools.mockImplementationOnce(
      async (_p: unknown, _h: unknown, _t: unknown, execute: any) => {
        await execute('send_link', ASK);
        return '';
      },
    );
    await f.send('send me something');
    const said = assistantRows(f);
    expect(said).toHaveLength(1);
    expect(said[0].content).toBe('');
    expect(said[0].attachments).toHaveLength(1);
    expect(f.service.found.record).toHaveBeenCalledWith(
      SAVEPOINT,
      { userId: 'u', companionId: 'c' },
      SEED,
      said[0].id,
    );
    expect(
      f.client.emit.mock.calls.some(
        ([event, payload]: [string, any]) =>
          event === 'response:chunk' &&
          payload.content === '' &&
          payload.attachments?.length === 1,
      ),
    ).toBe(true);
  });

  it('is one link per message, and one look', async () => {
    const f = sharing();
    const told: string[] = [];
    f.service.llm.chatWithTools.mockImplementationOnce(
      async (_p: unknown, _h: unknown, _t: unknown, execute: any) => {
        told.push(await execute('send_link', ASK));
        told.push(await execute('send_link', ASK));
        return 'this';
      },
    );
    await f.send('hello');
    expect(told[1]).toBe(ALREADY_SENDING_ONE);
    expect(f.service.finder.lookFor).toHaveBeenCalledTimes(1);

    const g = sharing(null);
    const toldNothing: string[] = [];
    g.service.llm.chatWithTools.mockImplementationOnce(
      async (_p: unknown, _h: unknown, _t: unknown, execute: any) => {
        toldNothing.push(await execute('send_link', ASK));
        toldNothing.push(await execute('send_link', ASK));
        return 'never mind';
      },
    );
    await g.send('hello');
    expect(toldNothing).toEqual([NOTHING_WORTH_SENDING, LOOKED_ALREADY]);
    expect(g.service.finder.lookFor).toHaveBeenCalledTimes(1);
    expect(assistantRows(g)[0].attachments).toBeUndefined();
    expect(g.service.found.record).not.toHaveBeenCalled();
  });

  it('leaves out links already in the conversation', async () => {
    const f = sharing();
    (f.session.recent as any[]).push({
      role: 'user',
      content: 'this one https://youtu.be/dQw4w9WgXcQ',
      attachments: [{ kind: 'link', url: SEED.link.url, name: 'x', size: 0 }],
      seq: 0,
      timestamp: new Date(),
    });
    f.service.llm.chatWithTools.mockImplementationOnce(
      async (_p: unknown, _h: unknown, _t: unknown, execute: any) => {
        await execute('send_link', ASK);
        return 'ok';
      },
    );
    await f.send('hello');
    expect(f.service.finder.lookFor).toHaveBeenCalledWith(
      expect.objectContaining({ alsoKnown: [SEED.link.url] }),
    );
  });
});

describe('showing her work', () => {
  const DRAFT = {
    id: 'session-1',
    body: 'Mole negro, the way abuela does it\n- 6 chilhuacles, toasted till they smell like smoke, not burnt\n- a fistful of sesame',
  };

  function working(
    making: { sessionId: string; tool: boolean; offer: boolean } | null,
    draft: typeof DRAFT | null = DRAFT,
  ) {
    const f = fixture();
    f.service.prompt.assemble.mockImplementation(async () => ({
      prompt: 'system',
      offeredEventIds: [],
      making,
    }));
    f.service.making = {
      showable: jest.fn(async () => draft),
      markShown: jest.fn(async () => undefined),
      markOffered: jest.fn(async () => undefined),
    };
    return f;
  }

  const assistantRows = (f: ReturnType<typeof fixture>) =>
    f.rows.filter((row) => row.role === 'assistant');

  const offeredNames = async (f: ReturnType<typeof fixture>) => {
    let names: string[] = [];
    f.service.llm.chatWithTools.mockImplementationOnce(
      async (_p: unknown, _h: unknown, tools: any[]) => {
        names = tools.map((tool) => tool.function?.name);
        return 'ok';
      },
    );
    await f.send('hello');
    return names;
  };

  it('is offered only when her prompt says she may show it', async () => {
    expect(
      await offeredNames(working({ sessionId: 's', tool: true, offer: false })),
    ).toContain('show_your_work');
    expect(
      await offeredNames(
        working({ sessionId: 's', tool: false, offer: false }),
      ),
    ).not.toContain('show_your_work');
    expect(await offeredNames(working(null))).not.toContain('show_your_work');
  });

  it('sends the draft word for word, after what she says, marked shown with it', async () => {
    const f = working({ sessionId: 'session-1', tool: true, offer: false });
    let told = '';
    f.service.llm.chatWithTools.mockImplementationOnce(
      async (_p: unknown, _h: unknown, _t: unknown, execute: any) => {
        told = await execute('show_your_work', {});
        return 'ok dont laugh';
      },
    );
    await f.send('can I see the recipe?');

    expect(told).toMatch(/its own message/);
    const said = assistantRows(f);
    expect(said.map((row) => row.content)).toEqual([
      'ok dont laugh',
      DRAFT.body,
    ]);
    expect(f.service.making.showable).toHaveBeenCalledWith(
      { userId: 'u', companionId: 'c' },
      'session-1',
      expect.any(Date),
    );

    expect(f.service.making.markShown).toHaveBeenCalledWith(
      TX,
      'session-1',
      expect.any(Date),
    );
    expect(
      f.client.emit.mock.calls.some(
        ([event, payload]: [string, any]) =>
          event === 'response:chunk' && payload.content === DRAFT.body,
      ),
    ).toBe(true);
  });

  it('goes once a turn, and not at all when there is nothing to show', async () => {
    const twice = working({ sessionId: 'session-1', tool: true, offer: false });
    const answers: string[] = [];
    twice.service.llm.chatWithTools.mockImplementationOnce(
      async (_p: unknown, _h: unknown, _t: unknown, execute: any) => {
        answers.push(await execute('show_your_work', {}));
        answers.push(await execute('show_your_work', {}));
        return 'here';
      },
    );
    await twice.send('show me');
    expect(answers[1]).toMatch(/already going/);
    expect(assistantRows(twice)).toHaveLength(2);

    const none = working(
      { sessionId: 'session-1', tool: true, offer: false },
      null,
    );
    let told = '';
    none.service.llm.chatWithTools.mockImplementationOnce(
      async (_p: unknown, _h: unknown, _t: unknown, execute: any) => {
        told = await execute('show_your_work', {});
        return 'hm';
      },
    );
    await none.send('show me');
    expect(told).toMatch(/nothing of yours to show/);
    expect(assistantRows(none).map((row) => row.content)).toEqual(['hm']);
    expect(none.service.making.markShown).not.toHaveBeenCalled();
  });

  it('spends her wanting them to see it once a reply under it spoke', async () => {
    const offered = working({
      sessionId: 'session-1',
      tool: true,
      offer: true,
    });
    await offered.send('hey');
    expect(offered.service.making.markOffered).toHaveBeenCalledWith(
      'session-1',
      expect.any(Date),
    );

    const plain = working({ sessionId: 'session-1', tool: true, offer: false });
    await plain.send('hey');
    expect(plain.service.making.markOffered).not.toHaveBeenCalled();
  });
});

describe('links they paste', () => {
  it('become link attachments the companion can see, and the page is told', async () => {
    const f = fixture();
    (oembedFor as jest.Mock).mockResolvedValueOnce({
      title: 'Weightless (Marconi Union)',
      thumbnail: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
    });
    await f.send('listen to this https://youtu.be/dQw4w9WgXcQ');

    const [theirs] = f.rows;
    expect(theirs.role).toBe('user');
    expect(theirs.attachments).toEqual([
      {
        kind: 'link',
        url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        name: 'Weightless (Marconi Union)',
        size: 0,
        isImage: false,
        isVideo: false,
        title: 'Weightless (Marconi Union)',
        thumbnail: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
        provider: 'youtube',
        embedId: 'dQw4w9WgXcQ',
      },
    ]);
    const receipt = f.client.emit.mock.calls.find(
      ([event]: [string]) => event === 'message:receipt',
    );
    expect(receipt?.[1].attachments).toEqual(theirs.attachments);

    expect((f.session.recent as any[])[0].attachments).toEqual(
      theirs.attachments,
    );
  });

  it('leaves a message without a link exactly as it was', async () => {
    const f = fixture();
    (oembedFor as jest.Mock).mockClear();
    await f.send('no links here');
    expect(f.rows[0].attachments).toEqual([]);
    const receipt = f.client.emit.mock.calls.find(
      ([event]: [string]) => event === 'message:receipt',
    );
    expect(receipt?.[1]).not.toHaveProperty('attachments');
    expect(oembedFor).not.toHaveBeenCalled();
  });
});

describe("a picture's receipt waits for her to see it", () => {
  const photo = () => ({
    url: 'http://localhost:3000/dev/files/a.jpg',
    name: 'a.jpg',
    size: 1024,
    isImage: true,
    isVideo: false,
  });

  beforeEach(() => jest.mocked(decideSilence).mockReturnValue(null));

  function reading(f: ReturnType<typeof fixture>) {
    f.service.messageRepo.markRead = jest.fn(async (_id, _at, through) =>
      f.rows
        .filter(
          (row) =>
            row.role === 'user' &&
            row.seq <= through &&
            !(row.attachments ?? []).some(
              (a: { isImage?: boolean; description?: string }) =>
                a.isImage && !a.description,
            ),
        )
        .map((row) => row.seq),
    );
    const seen: unknown[] = [];
    f.service.messageRepo.markSeen = jest.fn(
      async (_c: string, seq: number, how: { by: string }) => {
        seen.push([seq, how.by]);
        return true;
      },
    );
    f.service.messageRepo.caughtUpTo = jest.fn(async () => false);
    f.service.messageRepo.idOfSeq = jest.fn(async () => 'id-1');
    f.service.messageRepo.describeAttachment = jest.fn(async () => undefined);
    f.service.uploads = {
      source: () => ({
        local: {
          resolveFilePath: (name: string) => ({
            path: name,
            contentType: 'image/jpeg',
          }),
          read: () => Buffer.from([1, 2, 3]),
        },
      }),
    };
    const reads = () =>
      f.client.emit.mock.calls
        .filter(
          ([event, payload]) =>
            event === 'message:receipt' &&
            (payload as { state?: string }).state === 'read',
        )
        .map(([, payload]) => payload as { seq: number; state: string });
    return { seen, reads };
  }

  it('is read by the glance once described, not by the turn that read the thread', async () => {
    const f = fixture();
    const { seen, reads } = reading(f);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    f.service.llm.see = jest.fn(async () => {
      await held;
      return 'a dog on a sofa';
    });

    await f.send('look at this', 'm1', f.client, [photo()]);
    const photoSeq = f.rows.find((row) => row.role === 'user')!.seq;
    await until(() => f.session.caughtUpThrough === photoSeq);

    expect(reads()).toEqual([]);
    expect(seen).toEqual([]);

    release();
    await until(() => reads().length > 0);

    expect(seen).toEqual([[photoSeq, 'glance']]);
    expect(reads()).toEqual([
      expect.objectContaining({ seq: photoSeq, state: 'read' }),
    ]);
  });

  it('is read by the glance when she caught up to it somewhere this session did not see', async () => {
    const f = fixture();
    const { seen, reads } = reading(f);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    f.service.llm.see = jest.fn(async () => {
      await held;
      return 'a dog on a sofa';
    });

    await f.send('look at this', 'm1', f.client, [photo()]);
    const photoSeq = f.rows.find((row) => row.role === 'user')!.seq;
    await until(() => f.session.caughtUpThrough === photoSeq);

    f.session.caughtUpThrough = 0;
    f.service.messageRepo.caughtUpTo = jest.fn(async () => true);

    release();
    await until(() => reads().length > 0);

    expect(f.service.messageRepo.caughtUpTo).toHaveBeenCalledWith(
      'conversation',
      photoSeq,
    );
    expect(seen).toEqual([[photoSeq, 'glance']]);
  });

  it('leaves a picture described before any catch-up for the next read', async () => {
    const f = fixture();
    const { seen, reads } = reading(f);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    f.service.llm.see = jest.fn(async () => {
      await held;
      return 'a dog on a sofa';
    });

    await f.send('look at this', 'm1', f.client, [photo()]);
    const photoSeq = f.rows.find((row) => row.role === 'user')!.seq;
    await until(() => f.session.caughtUpThrough === photoSeq);
    f.session.caughtUpThrough = 0;

    release();
    await until(
      () =>
        (f.service.messageRepo.caughtUpTo as jest.Mock).mock.calls.length > 0,
    );
    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(seen).toEqual([]);
    expect(reads()).toEqual([]);
  });
});

describe('her tools in a room', () => {
  const ctx = (over: Partial<GroupToolContext> = {}): GroupToolContext => ({
    userId: 'u',
    companionId: 'c',
    groupId: 'g',
    state: { closeness: 20 } as never,
    photo: { started: 0, held: [] },
    interests: [],
    worldId: null,
    privacy: 'realistic',
    companionName: 'Blue',
    held: { link: null, tries: 0 },
    knownLinks: [],
    heard: [],
    emitActivity: () => undefined,
    ...over,
  });
  const seed: FoundSeed = {
    link: {
      url: 'https://youtu.be/x',
      provider: 'youtube',
      embedId: 'x',
      host: 'youtu.be',
    },
    title: 'Weightless (live)',
    thumbnail: null,
    why: 'they cannot sleep',
  };
  const names = async (f: ReturnType<typeof fixture>, c: GroupToolContext) =>
    (await f.service.groupTools().offered(c)).map(
      (t: { function: { name: string } }) => t.function.name,
    );

  it('is handed to the group service when the module starts', () => {
    const f = fixture();
    const attachTools = jest.fn();
    f.service.groupChat = { attachTools };
    f.service.onModuleInit();
    clearInterval(f.service.sweepTimer);

    expect(attachTools).toHaveBeenCalledWith(
      expect.objectContaining({
        offered: expect.any(Function),
        run: expect.any(Function),
      }),
    );
  });

  it('offers the look-ups, gated as one-to-one', async () => {
    const f = fixture();

    expect(await names(f, ctx())).toEqual(['look_up_fact']);
    expect(await names(f, ctx({ interests: ['football'] }))).toContain(
      'look_up_current',
    );
    f.service.prompt.getWorld = jest.fn(async () => ({ name: CODEX_WORLD }));
    expect(await names(f, ctx({ worldId: 'w' }))).toContain('look_up_lore');
  });

  it('charges a fact look-up to her pair and shows her busy', async () => {
    const f = fixture();
    f.service.exa = {
      available: true,
      search: jest.fn(async () => [{ title: 't' }]),
      formatResults: () => 'found it',
    };
    f.service.budget = {
      reserve: jest.fn(async () => ({ id: 'r' })),
      settle: jest.fn(async () => undefined),
    };
    const activity: string[] = [];

    const said = await f.service.groupTools().run(
      'look_up_fact',
      { query: 'how far is the moon' },
      ctx({
        userId: 'u2',
        companionId: 'c2',
        emitActivity: (state) => activity.push(state),
      }),
    );

    expect(said).toBe('found it');
    expect(f.service.budget.reserve).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'u2',
        companionId: 'c2',
        tool: 'look_up_fact',
      }),
    );
    expect(activity).toEqual(['searching']);
  });

  it('refuses a current look-up she has no way of knowing about, without spending', async () => {
    const f = fixture();
    f.service.budget = { reserve: jest.fn() };

    const said = await f.service
      .groupTools()
      .run('look_up_current', { query: 'the score last night' }, ctx());

    expect(f.service.budget.reserve).not.toHaveBeenCalled();
    expect(f.service.whatSheHasAround).toHaveBeenCalledWith('u', 'c', []);
    expect(typeof said).toBe('string');
  });

  it('runs only what a room allows, whatever the model asks for', async () => {
    const f = fixture();
    f.service.mute.mute = jest.fn();

    const said = await f.service
      .groupTools()
      .run('mute_them', { hours: 2 }, ctx());

    expect(said).toBe('That is not something you can do here.');
    expect(f.service.mute.mute).not.toHaveBeenCalled();
  });

  it('offers the photo tools when photographs can be made', async () => {
    const f = fixture();
    expect(await names(f, ctx())).not.toContain('send_photo');

    f.service.photos = { available: true };
    const offered = await names(f, ctx());

    expect(offered).toContain('send_photo');
    expect(offered).toContain('withhold_photo');
  });

  it('takes a photograph for the room: dressed, landing in the group, promised by her first line', async () => {
    const f = fixture();
    f.service.photos = {
      available: true,
      prepare: jest.fn(async (request: { what: string }) => ({
        plan: { what: request.what },
      })),
    };
    f.service.pendingPhotos = {
      start: jest.fn(async () => 'photo-1'),
      announce: jest.fn(async () => undefined),
    };
    f.service.companions.findById = jest.fn(async () => ({
      name: 'Blue',
      interests: [],
      gender: 'female',
      appearance: null,
      lora: null,
    }));
    f.service.life = {
      load: jest.fn(async () => {
        throw new Error('no life yet');
      }),
    };
    f.service.schedule = {
      restingNow: jest.fn(async () => ({ unknown: true })),
    };
    const c = ctx();

    const said = await f.service.groupTools().run(
      'send_photo',
      {
        subject: 'self',
        what: 'my desk',
        framing: 'phone up',
        fit: 'fitted',
      },
      c,
    );

    expect(said).toContain('You are taking the photo of my desk');
    expect(f.service.photos.prepare).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: null,
        groupId: 'g',
        fit: 'dressed',
        closeness: 20,
        theyAsked: true,
      }),
    );
    expect(f.service.pendingPhotos.start).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'u',
        companionId: 'c',
        conversationId: null,
        groupId: 'g',
        announced: false,
      }),
    );
    expect(c.photo).toEqual({ started: 1, held: ['photo-1'] });

    expect(
      await f.service.groupTools().run('send_photo', { what: 'again' }, c),
    ).toBe(ALREADY_TAKING_ONE);
    expect(f.service.pendingPhotos.start).toHaveBeenCalledTimes(1);

    await f.service.groupTools().announcePhotos(c, TX);
    expect(f.service.pendingPhotos.announce).toHaveBeenCalledWith(
      ['photo-1'],
      expect.any(Date),
      TX,
    );

    await f.service.groupTools().announcePhotos(ctx(), TX);
    expect(f.service.pendingPhotos.announce).toHaveBeenCalledTimes(1);
  });

  it("stops the room's photograph, not one-to-one's, and lists only the room's", async () => {
    const f = fixture();
    f.service.photos = { available: true };
    f.service.pendingPhotos = {
      withhold: jest.fn(async () => 'my desk'),
      forPrompt: jest.fn(async () => ['You are taking a photo of my desk.']),
    };
    f.service.companions.findById = jest.fn(async () => ({ name: 'Blue' }));
    f.service.life = {
      load: jest.fn(async () => {
        throw new Error('no life yet');
      }),
    };
    const c = ctx();

    const said = await f.service.groupTools().run('withhold_photo', {}, c);

    expect(said).toContain('decided not to send the photo of my desk');
    expect(f.service.pendingPhotos.withhold).toHaveBeenCalledWith(
      'u',
      'c',
      expect.any(Date),
      'g',
    );
    expect(await f.service.groupTools().heldPhotoLines(c)).toEqual([
      'You are taking a photo of my desk.',
    ]);
    expect(f.service.pendingPhotos.forPrompt).toHaveBeenCalledWith(
      'u',
      'c',
      expect.any(Date),
      'g',
    );
  });

  it("keeps what they told her one-to-one out of a private room's gate", async () => {
    const f = fixture();
    f.service.whatSheHasAround = jest.fn(async () => ({
      known: ['the bridge on fifth'],
    }));
    f.service.exa = {
      available: true,
      search: jest.fn(async () => []),
      formatResults: () => 'nothing much',
    };
    f.service.budget = {
      reserve: jest.fn(async () => ({ id: 'r' })),
      settle: jest.fn(async () => undefined),
    };
    const ask = (privacy: 'realistic' | 'private') =>
      f.service
        .groupTools()
        .run(
          'look_up_current',
          { query: 'is the bridge open' },
          ctx({ privacy }),
        );

    await ask('realistic');
    expect(f.service.budget.reserve).toHaveBeenCalledTimes(1);
    await ask('private');
    expect(f.service.budget.reserve).toHaveBeenCalledTimes(1);
  });

  it('offers send_link in a room when there is a search', async () => {
    const f = fixture();
    expect(await names(f, ctx())).not.toContain('send_link');

    f.service.exa = { available: true };
    const offered = await f.service.groupTools().offered(ctx());
    const link = offered.find(
      (t: { function: { name: string } }) => t.function.name === 'send_link',
    );

    expect(link).toBeDefined();
  });

  it('finds a link for the room and holds it for her first line', async () => {
    const f = fixture();
    f.service.exa = { available: true };
    f.service.finder = { lookFor: jest.fn(async () => ({ seed })) };
    const held = { link: null, tries: 0 };
    const c = ctx({ held, knownLinks: ['https://x/old'] });
    const args = {
      looking_for: 'weightless live',
      kind: 'song',
      why: 'because',
    };

    const said = await f.service.groupTools().run('send_link', args, c);

    expect(said).toContain(seed.title);
    expect(held.link).toBe(seed);
    expect(f.service.finder.lookFor).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'u',
        companionId: 'c',
        alsoKnown: ['https://x/old'],
      }),
    );

    expect(await f.service.groupTools().run('send_link', args, c)).toBe(
      ALREADY_SENDING_ONE,
    );
  });

  it('lets a room look-up go by what was said there', async () => {
    const f = fixture();
    f.service.exa = {
      available: true,
      search: jest.fn(async () => []),
      formatResults: () => 'nothing much',
    };
    f.service.budget = {
      reserve: jest.fn(async () => ({ id: 'r' })),
      settle: jest.fn(async () => undefined),
    };
    const ask = (heard: string[]) =>
      f.service
        .groupTools()
        .run(
          'look_up_current',
          { query: 'did the Dodgers win' },
          ctx({ heard }),
        );

    expect(await ask([])).toMatch(/nobody has told you/);
    expect(f.service.budget.reserve).not.toHaveBeenCalled();
    await ask(['ugh the Dodgers got smoked last night']);
    expect(f.service.budget.reserve).toHaveBeenCalledTimes(1);
  });

  it('tells her, in a room, that what came up here counts and what others did is theirs', async () => {
    const f = fixture();
    const offered = await f.service
      .groupTools()
      .offered(ctx({ interests: ['football'] }));
    const current = offered.find(
      (t: { function: { name: string } }) =>
        t.function.name === 'look_up_current',
    );

    expect(current.function.description).toContain('came up here');
    expect(current.function.description).toContain('theirs to tell');
  });

  it('cites the group line a link rode on', async () => {
    const f = fixture();
    f.service.found = { recordInGroup: jest.fn(async () => true) };

    await f.service.groupTools().recordLink(ctx(), seed, 'line-1');

    expect(f.service.found.recordInGroup).toHaveBeenCalledWith(
      { userId: 'u', companionId: 'c' },
      seed,
      'line-1',
    );
  });
});
