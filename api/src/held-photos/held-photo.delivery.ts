import { Injectable, Logger, OnModuleInit } from '@nestjs/common';

import { ChatGateway } from '../chat.gateway';
import { ChatHandlerService } from '../chat/chat.service';
import { resolvePublicAssetUrl } from '../companions/companions.service';
import { MessageAttachment } from '../database/message.repository';
import { ExpectationsService } from '../expectations/expectations.service';
import { GroupChatService } from '../groups/group-chat.service';
import {
  PendingPhoto,
  PendingPhotoRepository,
} from '../images/pending-photo.repository';
import { PendingPhotoService } from '../images/pending-photo.service';
import { PushService } from '../push/push.service';

export const DELIVERY_LEASE_MS = 2 * 60 * 1000;

@Injectable()
export class HeldPhotoDelivery implements OnModuleInit {
  private readonly logger = new Logger(HeldPhotoDelivery.name);

  constructor(
    private readonly pending: PendingPhotoService,
    private readonly rows: PendingPhotoRepository,
    private readonly chat: ChatHandlerService,
    private readonly gateway: ChatGateway,
    private readonly push: PushService,
    private readonly expectations: ExpectationsService,

    private readonly groupChat: GroupChatService,
  ) {}

  onModuleInit(): void {
    this.pending.whenReady((photo) => {
      void this.tryDeliver(photo).catch((err: unknown) => {
        this.logger.warn(
          `Delivering photo ${photo.id} on ready failed: ${String(err)}`,
        );
      });
    });
  }

  async deliverDue(now = new Date()): Promise<number> {
    const due = await this.rows.dueForDelivery(now, 20);
    let sent = 0;
    for (const photo of due) {
      if (await this.tryDeliver(photo, now)) sent += 1;
    }
    return sent;
  }

  async tryDeliver(photo: PendingPhoto, now = new Date()): Promise<boolean> {
    if (!photo.announcedAt) return false;
    if (photo.sendAt && photo.sendAt > now) return false;

    const claimed = await this.rows.claimForDelivery(
      photo.id,
      now,
      DELIVERY_LEASE_MS,
    );
    if (!claimed || !claimed.path || claimed.bytes === null) return false;

    const attachment: MessageAttachment = {
      url: resolvePublicAssetUrl(claimed.path),
      name: claimed.path.split('/').pop() ?? 'photo.png',
      size: claimed.bytes,
      isImage: true,
      isVideo: false,

      description:
        typeof claimed.plan?.when === 'string' && claimed.plan.when.trim()
          ? `${claimed.what}, taken ${claimed.plan.when.trim()}`
          : claimed.what,
    };

    if (claimed.groupId) return this.intoGroup(claimed, attachment, now);

    let delivered: { seq: number; conversationId: string } | null = null;

    try {
      await this.chat.runUnsolicited(
        claimed.userId,
        claimed.companionId,
        async (context) => {
          const written = await this.rows.deliver(claimed.id, attachment, now);
          if (!written) return null;

          context.record([
            {
              role: 'assistant',
              content: '',
              attachments: [attachment],
              seq: written.seq,
              timestamp: now,
            },
          ]);

          this.gateway.sendToPair(
            claimed.userId,
            claimed.companionId,
            'response:chunk',
            { content: '', seq: written.seq, attachments: [attachment] },
          );
          this.gateway.sendToPair(
            claimed.userId,
            claimed.companionId,
            'response:end',
            { timestamp: new Date().toISOString() },
          );
          void this.push.notifyAway(claimed.userId, claimed.companionId, {
            messages: [],
            photo: true,
          });

          delivered = written;
          return written;
        },
      );
    } catch (err) {
      if (!delivered) {
        await this.rows.releaseDelivery(claimed.id);
        throw err;
      }
      this.logger.warn(
        `Held photo ${claimed.id} was sent; tidying up the turn failed: ${String(err)}`,
      );
    }

    const sent = delivered as { seq: number; conversationId: string } | null;
    if (!sent) {
      await this.rows.releaseDelivery(claimed.id);
      return false;
    }

    try {
      void this.expectations
        .drain(sent.conversationId)
        .catch((err: unknown) => {
          this.logger.warn(
            `Could not read ${sent.conversationId} for expectations: ${String(err)}`,
          );
        });
    } catch (err) {
      this.logger.warn(`Could not start reading expectations: ${String(err)}`);
    }

    this.logger.log(
      `Sent held photo ${claimed.id} of "${claimed.what}" as seq ${sent.seq}`,
    );
    return true;
  }

  private async intoGroup(
    claimed: PendingPhoto,
    attachment: MessageAttachment,
    now: Date,
  ): Promise<boolean> {
    const landed = await this.groupChat.deliver({
      userId: claimed.userId,
      groupId: claimed.groupId!,
      companionId: claimed.companionId,
      decidedAt: claimed.createdAt,
      line: { content: '', attachments: [attachment] },
      said: `(sent a photo: ${claimed.what})`,
      claim: async (tx) =>
        (await this.rows.claimSending(tx, claimed.id)) !== null,
      mark: (tx, line) => this.rows.sentInGroup(tx, claimed.id, line.id, now),
    });
    if (landed === 'gone') {
      await this.rows.abandon(claimed.id, now);
      this.logger.log(
        `Held photo ${claimed.id} of "${claimed.what}" abandoned: no longer in ${claimed.groupId}`,
      );
      return false;
    }
    if (landed !== 'sent') {
      await this.rows.releaseDelivery(claimed.id);
      return false;
    }
    this.logger.log(
      `Sent held photo ${claimed.id} of "${claimed.what}" into ${claimed.groupId}`,
    );
    return true;
  }
}
