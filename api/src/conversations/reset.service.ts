import { Injectable, Logger } from '@nestjs/common';

import { ChannelsService } from '../channels/channels.service';
import { GroupChatService } from '../groups/group-chat.service';
import { ChatGateway } from '../chat.gateway';
import { ChatHandlerService } from '../chat/chat.service';
import { MessageRepository } from '../database/message.repository';
import { DevUploadService } from '../dev-upload/dev-upload.service';
import { ImagesRepository } from '../images/images.repository';
import { MemoryService } from '../memory/memory.service';
import { MuteService } from '../mute/mute.service';
import { ScheduleService } from '../schedule/schedule.service';
import { PairResetRepository, Removed } from './reset.repository';

@Injectable()
export class CompanionResetService {
  private readonly logger = new Logger(CompanionResetService.name);

  constructor(
    private readonly chat: ChatHandlerService,
    private readonly gateway: ChatGateway,
    private readonly memory: MemoryService,
    private readonly rows: PairResetRepository,
    private readonly uploads: DevUploadService,
    private readonly mute: MuteService,
    private readonly schedule: ScheduleService,
    private readonly messages: MessageRepository,
    private readonly images: ImagesRepository,
    private readonly channels: ChannelsService,

    private readonly groupChat: GroupChatService,
  ) {}

  async reset(userId: string, companionId: string): Promise<void> {
    const key = `${userId}:${companionId}`;

    await this.groupChat.quiesce(userId, companionId);
    try {
      await this.wipeAll(userId, companionId, key);
    } finally {
      this.groupChat.release(userId, companionId);
    }

    this.gateway.sendToPair(
      userId,
      companionId,
      'conversation:reset',
      {},
      true,
    );
  }

  private async wipeAll(
    userId: string,
    companionId: string,
    key: string,
  ): Promise<void> {
    await this.chat.deleteConversationData(userId, companionId, async () => {
      await this.memory.forgetPair(userId, companionId);

      const uploads = await this.rows.uploadUrls(userId, companionId);
      const removed = await this.rows.wipe(userId, companionId);
      this.logger.log(`Reset ${key}: ${describeRemoved(removed)}`);

      await this.removeUploads(uploads, key);
      await this.forgetKeys(userId, companionId, key);
      await this.releaseChats(userId, companionId, key);
    });
  }

  async clear(userId: string, companionId: string): Promise<void> {
    const key = `${userId}:${companionId}`;

    await this.chat.deleteConversationData(userId, companionId, async () => {
      const uploads = await this.rows.uploadUrls(userId, companionId);
      await this.messages.clearMessages(userId, companionId);
      await this.images.forgetAllFor(userId, companionId);
      await this.removeUploads(uploads, key);
    });
  }

  private async removeUploads(urls: readonly string[], key: string) {
    if (!urls.length) return;
    let failures = 0;
    for (const url of urls) {
      try {
        await this.uploads.remove(url);
      } catch (err) {
        failures += 1;
        this.logger.warn(
          `Leaked upload ${url}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    this.logger.log(
      `Removed ${urls.length - failures} of ${urls.length} uploads for ${key}`,
    );
  }

  private async forgetKeys(userId: string, companionId: string, key: string) {
    const outcomes = await Promise.allSettled([
      this.mute.unmute(userId, companionId),
      this.schedule.forget(userId, companionId),
    ]);
    for (const outcome of outcomes) {
      if (outcome.status === 'rejected') {
        this.logger.warn(
          `Could not clear a cached key for ${key}: ${
            outcome.reason instanceof Error
              ? outcome.reason.message
              : String(outcome.reason)
          }`,
        );
      }
    }
  }

  private async releaseChats(userId: string, companionId: string, key: string) {
    try {
      await this.channels.release(userId, companionId);
    } catch (err) {
      this.logger.warn(
        `Could not release the chats for ${key}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}

export function describeRemoved(removed: readonly Removed[]): string {
  const touched = removed.filter((r) => r.rows > 0);
  const total = touched.reduce((sum, r) => sum + r.rows, 0);
  if (!touched.length) return 'nothing to remove';
  const detail = touched.map((r) => `${r.table} ${r.rows}`).join(', ');
  return `${total} row${total === 1 ? '' : 's'} across ${touched.length} table${
    touched.length === 1 ? '' : 's'
  } (${detail})`;
}
