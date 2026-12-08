import { DiscordGateway, SocketLike } from './discord.gateway';

class FakeSocket implements SocketLike {
  readyState = 1;
  sent: { op: number; d?: unknown }[] = [];
  closed: { code?: number; reason?: string } | null = null;
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: { code: number; reason: string }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  constructor(readonly url: string) {}
  send(data: string) {
    this.sent.push(JSON.parse(data) as { op: number; d?: unknown });
  }
  close(code?: number, reason?: string) {
    this.closed = { code, reason };

    this.onclose?.({ code: code ?? 1000, reason: reason ?? '' });
  }

  receive(payload: unknown) {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }
  open() {
    this.onopen?.({});
  }
}

function fixture() {
  const sockets: FakeSocket[] = [];
  const events = {
    ready: jest.fn(),
    message: jest.fn(),
    fatal: jest.fn(),
  };
  const log = { log: jest.fn(), warn: jest.fn() };
  const gateway = new DiscordGateway('tok', 4096, events, log, (url) => {
    const socket = new FakeSocket(url);
    sockets.push(socket);
    return socket;
  });
  return { gateway, sockets, events, log };
}

const hello = { op: 10, d: { heartbeat_interval: 45_000 } };
const ready = {
  op: 0,
  t: 'READY',
  s: 1,
  d: {
    session_id: 'sess',
    resume_gateway_url: 'wss://resume.example',
    user: { id: 'bot1', username: 'andrea' },
  },
};

describe('a bot on the gateway', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('identifies on hello with the token and the intents, and reports ready', () => {
    const f = fixture();
    f.gateway.start();
    const socket = f.sockets[0];
    expect(socket.url).toMatch(/^wss:\/\/gateway\.discord\.gg/);
    socket.open();
    socket.receive(hello);
    expect(socket.sent[0]).toEqual({
      op: 2,
      d: expect.objectContaining({ token: 'tok', intents: 4096 }),
    });
    socket.receive(ready);
    expect(f.events.ready).toHaveBeenCalledWith({
      id: 'bot1',
      username: 'andrea',
    });
    f.gateway.stop();
  });

  it('heartbeats with the last sequence and reconnects when one is not acknowledged', () => {
    const f = fixture();
    f.gateway.start();
    const socket = f.sockets[0];
    socket.open();
    socket.receive(hello);
    socket.receive(ready);
    socket.receive({ op: 0, t: 'MESSAGE_CREATE', s: 7, d: { id: 'm' } });
    expect(f.events.message).toHaveBeenCalledWith({ id: 'm' });

    jest.advanceTimersByTime(45_000);
    expect(socket.sent.at(-1)).toEqual({ op: 1, d: 7 });
    socket.receive({ op: 11 });

    jest.advanceTimersByTime(45_000);
    expect(socket.sent.filter((p) => p.op === 1)).toHaveLength(2);

    jest.advanceTimersByTime(45_000);
    expect(socket.closed).toEqual({ code: 4000, reason: 'heartbeat lost' });
    f.gateway.stop();
  });

  it('resumes with the session and sequence after a close, on the resume address', () => {
    const f = fixture();
    f.gateway.start();
    const first = f.sockets[0];
    first.open();
    first.receive(hello);
    first.receive(ready);
    first.receive({ op: 0, t: 'MESSAGE_CREATE', s: 9, d: {} });
    first.onclose?.({ code: 1006, reason: '' });
    jest.advanceTimersByTime(1000);
    const second = f.sockets[1];
    expect(second.url).toMatch(/^wss:\/\/resume\.example/);
    second.open();
    second.receive(hello);
    expect(second.sent[0]).toEqual({
      op: 6,
      d: { token: 'tok', session_id: 'sess', seq: 9 },
    });
    f.gateway.stop();
  });

  it('identifies afresh when the session is not resumable, and reconnects when asked', () => {
    const f = fixture();
    f.gateway.start();
    const first = f.sockets[0];
    first.open();
    first.receive(hello);
    first.receive(ready);
    first.receive({ op: 9, d: false });
    jest.advanceTimersByTime(1000);
    const second = f.sockets[1];
    second.open();
    second.receive(hello);
    expect(second.sent[0].op).toBe(2);
    second.receive(ready);
    second.receive({ op: 7 });
    expect(second.closed?.code).toBe(4000);
    f.gateway.stop();
  });

  it('stops for good on a refused token or disallowed intents, and says why', () => {
    const f = fixture();
    f.gateway.start();
    const socket = f.sockets[0];
    socket.open();
    socket.onclose?.({ code: 4014, reason: 'Disallowed intent(s)' });
    expect(f.events.fatal).toHaveBeenCalledWith(
      expect.stringMatching(/intents are not allowed/),
    );
    jest.advanceTimersByTime(60_000);
    expect(f.sockets).toHaveLength(1);
  });

  it('carries the presence into identify, sends a change once connected, and never the same twice', () => {
    const f = fixture();
    f.gateway.setPresence({ status: 'idle' });
    f.gateway.start();
    const socket = f.sockets[0];
    socket.open();
    socket.receive(hello);
    expect(socket.sent[0]).toEqual({
      op: 2,
      d: expect.objectContaining({
        presence: expect.objectContaining({ status: 'idle' }),
      }),
    });
    socket.receive(ready);
    f.gateway.setPresence({ status: 'online', activity: 'at the gym' });
    expect(socket.sent.at(-1)).toEqual({
      op: 3,
      d: {
        since: null,
        status: 'online',
        afk: false,
        activities: [{ name: 'Custom Status', type: 4, state: 'at the gym' }],
      },
    });
    const before = socket.sent.length;
    f.gateway.setPresence({ status: 'online', activity: 'at the gym' });
    expect(socket.sent).toHaveLength(before);
    f.gateway.stop();
  });

  it('backs off between reconnects', () => {
    const f = fixture();
    f.gateway.start();
    f.sockets[0].onclose?.({ code: 1006, reason: '' });
    jest.advanceTimersByTime(999);
    expect(f.sockets).toHaveLength(1);
    jest.advanceTimersByTime(1);
    expect(f.sockets).toHaveLength(2);
    f.sockets[1].onclose?.({ code: 1006, reason: '' });
    jest.advanceTimersByTime(1999);
    expect(f.sockets).toHaveLength(2);
    jest.advanceTimersByTime(1);
    expect(f.sockets).toHaveLength(3);
    f.gateway.stop();
  });
});
