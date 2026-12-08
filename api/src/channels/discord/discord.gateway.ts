export const GATEWAY_URL = 'wss://gateway.discord.gg/?v=10&encoding=json';

export const DIRECT_MESSAGES = 1 << 12;

const OP = {
  DISPATCH: 0,
  HEARTBEAT: 1,
  IDENTIFY: 2,
  PRESENCE_UPDATE: 3,
  RESUME: 6,
  RECONNECT: 7,
  INVALID_SESSION: 9,
  HELLO: 10,
  HEARTBEAT_ACK: 11,
} as const;

const FATAL_CLOSES: Record<number, string> = {
  4004: 'the token was refused',
  4010: 'an invalid shard was sent',
  4011: 'the bot needs sharding',
  4012: 'an invalid API version was sent',
  4013: 'the intents were invalid',
  4014: 'the intents are not allowed for this bot (check the Developer Portal)',
};

export interface GatewayUser {
  id: string;
  username: string;
}

export interface Presence {
  status: 'online' | 'idle' | 'dnd';

  activity?: string;
}

export function presencePayload(presence: Presence) {
  return {
    since: null,
    status: presence.status,
    afk: false,
    activities: presence.activity
      ? [{ name: 'Custom Status', type: 4, state: presence.activity }]
      : [],
  };
}

export interface GatewayEvents {
  ready(user: GatewayUser): void;

  message(data: unknown): void;

  fatal(reason: string): void;
}

export interface SocketLike {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: { code: number; reason: string }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}

interface Payload {
  op: number;
  d?: unknown;
  s?: number | null;
  t?: string | null;
}

export class DiscordGateway {
  private socket: SocketLike | null = null;
  private seq: number | null = null;
  private sessionId: string | null = null;
  private resumeUrl: string | null = null;
  private heartbeat: NodeJS.Timeout | null = null;
  private acked = true;
  private attempts = 0;
  private stopped = false;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private presence: Presence = { status: 'online' };

  constructor(
    private readonly token: string,
    private readonly intents: number,
    private readonly events: GatewayEvents,
    private readonly log: { log(line: string): void; warn(line: string): void },
    private readonly open: (url: string) => SocketLike = (url) =>
      new WebSocket(url) as unknown as SocketLike,
  ) {}

  start(): void {
    this.stopped = false;
    this.connect(false);
  }

  stop(): void {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.stopHeartbeat();
    this.socket?.close(1000, 'stopping');
    this.socket = null;
  }

  setPresence(presence: Presence): void {
    const same =
      presence.status === this.presence.status &&
      (presence.activity ?? '') === (this.presence.activity ?? '');
    this.presence = presence;
    if (same) return;
    if (this.socket && this.socket.readyState === 1 && this.sessionId) {
      this.send(this.socket, {
        op: OP.PRESENCE_UPDATE,
        d: presencePayload(presence),
      });
    }
  }

  private connect(resume: boolean): void {
    if (this.stopped) return;
    const url = resume && this.resumeUrl ? this.resumeUrl : GATEWAY_URL;
    const resuming = resume && this.sessionId !== null;
    let socket: SocketLike;
    try {
      socket = this.open(url);
    } catch (err) {
      this.log.warn(
        `Gateway could not open: ${err instanceof Error ? err.message : String(err)}`,
      );
      this.reconnect(false);
      return;
    }
    this.socket = socket;
    socket.onopen = () => {
      this.attempts = 0;
    };
    socket.onmessage = (ev) => {
      let payload: Payload;
      try {
        payload = JSON.parse(String(ev.data)) as Payload;
      } catch {
        return;
      }
      this.receive(payload, socket, resuming);
    };
    socket.onclose = (ev) => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.stopHeartbeat();
      if (this.stopped) return;
      const fatal = FATAL_CLOSES[ev.code];
      if (fatal) {
        this.stopped = true;
        this.events.fatal(`Discord closed the connection: ${fatal}`);
        return;
      }
      this.log.warn(
        `Gateway closed (${ev.code}${ev.reason ? ` ${ev.reason}` : ''}); reconnecting`,
      );

      this.reconnect(true);
    };
    socket.onerror = () => {};
  }

  private receive(payload: Payload, socket: SocketLike, resuming: boolean) {
    if (typeof payload.s === 'number') this.seq = payload.s;
    switch (payload.op) {
      case OP.HELLO: {
        const { heartbeat_interval } = (payload.d ?? {}) as {
          heartbeat_interval?: number;
        };
        this.startHeartbeat(socket, heartbeat_interval ?? 41_250);
        if (resuming) {
          this.send(socket, {
            op: OP.RESUME,
            d: { token: this.token, session_id: this.sessionId, seq: this.seq },
          });
        } else {
          this.seq = null;
          this.send(socket, {
            op: OP.IDENTIFY,
            d: {
              token: this.token,
              intents: this.intents,
              properties: {
                os: 'linux',
                browser: 'companion',
                device: 'companion',
              },
              presence: presencePayload(this.presence),
            },
          });
        }
        return;
      }
      case OP.HEARTBEAT:
        this.send(socket, { op: OP.HEARTBEAT, d: this.seq });
        return;
      case OP.HEARTBEAT_ACK:
        this.acked = true;
        return;
      case OP.RECONNECT:
        this.log.log('Gateway asked for a reconnect');
        socket.close(4000, 'reconnect requested');
        return;
      case OP.INVALID_SESSION: {
        const resumable = payload.d === true;
        this.log.warn(
          `Gateway session invalid${resumable ? ', resumable' : ''}; reconnecting`,
        );
        if (!resumable) this.sessionId = null;
        socket.close(4000, 'session invalid');
        return;
      }
      case OP.DISPATCH:
        this.dispatch(payload.t ?? '', payload.d);
        return;
      default:
        return;
    }
  }

  private dispatch(name: string, data: unknown): void {
    if (name === 'READY') {
      const ready = (data ?? {}) as {
        session_id?: string;
        resume_gateway_url?: string;
        user?: { id?: string; username?: string };
      };
      this.sessionId = ready.session_id ?? null;
      this.resumeUrl = ready.resume_gateway_url
        ? `${ready.resume_gateway_url}/?v=10&encoding=json`
        : null;
      this.events.ready({
        id: ready.user?.id ?? '',
        username: ready.user?.username ?? '',
      });
      return;
    }
    if (name === 'RESUMED') {
      this.log.log('Gateway session resumed');
      return;
    }
    if (name === 'MESSAGE_CREATE') this.events.message(data);
  }

  private startHeartbeat(socket: SocketLike, intervalMs: number): void {
    this.stopHeartbeat();
    this.acked = true;
    const beat = () => {
      if (this.socket !== socket) return;
      if (!this.acked) {
        this.log.warn('Gateway heartbeat was not acknowledged; reconnecting');
        socket.close(4000, 'heartbeat lost');
        return;
      }
      this.acked = false;
      this.send(socket, { op: OP.HEARTBEAT, d: this.seq });
    };

    const first = setTimeout(
      () => {
        beat();
        this.heartbeat = setInterval(beat, intervalMs);
        this.heartbeat.unref();
      },
      Math.floor(intervalMs * Math.random()),
    );
    first.unref();
    this.heartbeat = first;
  }

  private stopHeartbeat(): void {
    if (this.heartbeat) {
      clearTimeout(this.heartbeat);
      clearInterval(this.heartbeat);
      this.heartbeat = null;
    }
  }

  private reconnect(resume: boolean): void {
    if (this.stopped) return;
    const wait = Math.min(1000 * 2 ** this.attempts, 30_000);
    this.attempts += 1;
    this.reconnectTimer = setTimeout(() => this.connect(resume), wait);
    this.reconnectTimer.unref();
  }

  private send(socket: SocketLike, payload: Payload): void {
    try {
      socket.send(JSON.stringify(payload));
    } catch (err) {
      this.log.warn(
        `Gateway send failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
