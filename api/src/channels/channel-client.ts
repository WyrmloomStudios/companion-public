import type { ChatClient } from '../chat/chat.service';
import type { MessageAttachment } from '../database/message.repository';

export interface Outbound {
  text(text: string): Promise<void>;

  photo(url: string, caption: string): Promise<void>;

  typing(): Promise<void>;
}

interface Chunk {
  content?: string;
  attachments?: MessageAttachment[];
}
interface Activity {
  state?: string;
}
interface Failure {
  message?: string;
}

export const TURN_TIMEOUT_MS = 10 * 60 * 1000;

const MIRRORED: ReadonlySet<string> = new Set([
  'message:receipt',
  'companion:activity',
  'response:chunk',
  'response:end',
]);

export class ChannelClient implements ChatClient {
  readonly connected = true;
  private queue: Promise<void> = Promise.resolve();

  private open = 0;
  private settled: (() => void)[] = [];

  constructor(
    readonly id: string,
    private readonly out: Outbound,
    private readonly trouble: (why: string) => void = () => undefined,

    private readonly mirror: (event: string, payload: unknown) => void = () =>
      undefined,
  ) {}

  begin(): void {
    this.open += 1;
  }

  finished(): Promise<void> {
    if (this.open === 0) return this.queue;
    return new Promise<void>((resolve) => this.settled.push(resolve)).then(
      () => this.queue,
    );
  }

  emit(event: string, payload?: unknown): void {
    if (MIRRORED.has(event)) this.mirror(event, payload);
    switch (event) {
      case 'companion:activity': {
        const { state } = (payload ?? {}) as Activity;
        if (state === 'composing' || state === 'searching')
          this.enqueue(() => this.out.typing());
        return;
      }
      case 'response:chunk':
        this.enqueue(() => this.send((payload ?? {}) as Chunk));
        return;
      case 'error': {
        const { message } = (payload ?? {}) as Failure;
        if (message) this.enqueue(() => this.out.text(message));
        this.end();
        return;
      }
      case 'response:end':
        this.end();
        return;
      default:
        return;
    }
  }

  private async send(chunk: Chunk): Promise<void> {
    const text = (chunk.content ?? '').trim();
    const picture = chunk.attachments?.find((a) => a.isImage);
    const links = (chunk.attachments ?? []).filter((a) => !a.isImage);
    if (picture) {
      await this.out.photo(picture.url, text);
    } else if (text) {
      await this.out.text(text);
    }
    for (const link of links) {
      if (!text.includes(link.url)) await this.out.text(link.url);
    }
  }

  private enqueue(step: () => Promise<void>): void {
    this.queue = this.queue.then(step).catch((err: unknown) => {
      this.trouble(
        `Could not deliver to ${this.id}: ${err instanceof Error ? err.message : String(err)}`,
      );
    });
  }

  private end(): void {
    if (this.open === 0) return;
    this.open -= 1;
    if (this.open === 0) {
      const waiting = this.settled.splice(0);
      for (const resolve of waiting) resolve();
    }
  }
}
