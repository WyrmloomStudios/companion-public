import { Logger } from '@nestjs/common';

import { ChatGateway } from '../chat.gateway';
import { ChatHandlerService } from '../chat/chat.service';
import { MAX_CONTENT_CHARS } from '../chat/message-payload';
import { MessageAttachment } from '../database/message.repository';
import { ChannelClient, Outbound, TURN_TIMEOUT_MS } from './channel-client';

export const IDLE_RELEASE_MS = 5 * 60 * 1000;

export interface Conversation {
  key: string;
  userId: string;
  companionId: string;
  timezone: string;
  text: string;
  attachments: MessageAttachment[];
  outbound: Outbound;
}

interface Held {
  client: ChannelClient;
  userId: string;
  companionId: string;
  release?: NodeJS.Timeout;

  lastSent?: { content: string; attachments: MessageAttachment[] };
}

export class ChannelConversations {
  private held = new Map<string, Held>();

  constructor(
    private readonly chat: ChatHandlerService,
    private readonly gateway: ChatGateway,
    private readonly logger: Logger,
    private readonly idleMs = IDLE_RELEASE_MS,
  ) {}

  async converse(c: Conversation): Promise<void> {
    const held = await this.clientFor(c);
    const content = c.text.slice(0, MAX_CONTENT_CHARS);

    held.lastSent = { content, attachments: c.attachments };
    held.client.begin();
    await this.chat.handleMessage(
      c.userId,
      c.companionId,
      content,
      held.client,
      c.attachments.length ? c.attachments : undefined,
      c.timezone,
      undefined,
      { fromChannel: true },
    );

    await new Promise<void>((resolve) => {
      const bound = setTimeout(resolve, TURN_TIMEOUT_MS);
      bound.unref();
      void held.client.finished().then(() => {
        clearTimeout(bound);
        resolve();
      });
    });
    this.scheduleRelease(c.key);
  }

  async forget(key: string): Promise<void> {
    const held = this.held.get(key);
    if (!held) return;
    if (held.release) clearTimeout(held.release);
    this.held.delete(key);
    await this.chat
      .handleDisconnect(held.userId, held.companionId, held.client.id)
      .catch((err: unknown) =>
        this.logger.warn(
          `Could not release ${key}: ${err instanceof Error ? err.message : String(err)}`,
        ),
      );
  }

  async forgetAll(): Promise<void> {
    for (const key of [...this.held.keys()]) await this.forget(key);
  }

  async forgetPair(userId: string, companionId: string): Promise<void> {
    for (const [key, held] of [...this.held.entries()]) {
      if (held.userId === userId && held.companionId === companionId) {
        await this.forget(key);
      }
    }
  }

  private async clientFor(c: Conversation): Promise<Held> {
    const held = this.held.get(c.key);
    if (
      held &&
      held.companionId === c.companionId &&
      held.userId === c.userId
    ) {
      if (held.release) clearTimeout(held.release);
      held.release = undefined;
      return held;
    }
    if (held) await this.forget(c.key);
    const fresh: Held = {
      userId: c.userId,
      companionId: c.companionId,
      client: new ChannelClient(
        c.key,
        c.outbound,
        (why) => this.logger.warn(why),

        (event, payload) =>
          this.gateway.sendToPair(
            c.userId,
            c.companionId,
            event === 'message:receipt' ? 'message:elsewhere' : event,
            event === 'message:receipt'
              ? {
                  ...(payload as object),
                  content: fresh.lastSent?.content ?? '',
                  attachments:
                    (payload as { attachments?: MessageAttachment[] })
                      .attachments ?? fresh.lastSent?.attachments,
                }
              : payload,
          ),
      ),
    };
    this.held.set(c.key, fresh);
    return fresh;
  }

  private scheduleRelease(key: string): void {
    const held = this.held.get(key);
    if (!held) return;
    if (held.release) clearTimeout(held.release);
    held.release = setTimeout(() => {
      void this.forget(key);
    }, this.idleMs);
    held.release.unref();
  }
}
