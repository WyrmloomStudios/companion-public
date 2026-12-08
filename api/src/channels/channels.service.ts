import { Injectable, Logger, OnModuleInit } from '@nestjs/common';

import { ChatGateway } from '../chat.gateway';

export interface Channel {
  readonly platform: string;

  deliver(
    userId: string,
    companionId: string,
    event: string,
    payload: unknown,
  ): Promise<void>;

  release(userId: string, companionId: string): Promise<void>;
}

@Injectable()
export class ChannelsService implements OnModuleInit {
  private readonly logger = new Logger(ChannelsService.name);
  private readonly channels: Channel[] = [];

  constructor(private readonly gateway: ChatGateway) {}

  onModuleInit(): void {
    this.gateway.onPair((userId, companionId, event, payload) => {
      if (!FORWARDED.has(event)) return;
      for (const channel of this.channels) {
        void channel
          .deliver(userId, companionId, event, payload)
          .catch((err: unknown) =>
            this.logger.warn(
              `${channel.platform} could not deliver ${event}: ${err instanceof Error ? err.message : String(err)}`,
            ),
          );
      }
    });
  }

  register(channel: Channel): void {
    this.channels.push(channel);
    this.logger.log(`Channel ready: ${channel.platform}`);
  }

  available(): string[] {
    return this.channels.map((c) => c.platform);
  }

  async release(userId: string, companionId: string): Promise<void> {
    const outcomes = await Promise.allSettled(
      this.channels.map((c) => c.release(userId, companionId)),
    );
    outcomes.forEach((outcome, i) => {
      if (outcome.status === 'rejected') {
        this.logger.warn(
          `${this.channels[i].platform} could not release ${userId}:${companionId}: ${
            outcome.reason instanceof Error
              ? outcome.reason.message
              : String(outcome.reason)
          }`,
        );
      }
    });
  }
}

const FORWARDED: ReadonlySet<string> = new Set([
  'response:chunk',
  'companion:activity',
]);
