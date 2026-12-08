import { Injectable, Logger } from '@nestjs/common';

import { GateBusy, LlmService } from '../llm/llm.service';
import { buildFeedbackPrompt, feedbackFrom } from './photo-feedback';
import { PhotoFeedbackRepository } from './photo-feedback.repository';

const WINDOW_MS = 30 * 60_000;

const MOST_MESSAGES_AFTER = 3;

@Injectable()
export class PhotoFeedbackService {
  private readonly logger = new Logger(PhotoFeedbackService.name);

  constructor(
    private readonly feedback: PhotoFeedbackRepository,
    private readonly llm: LlmService,
  ) {}

  async noticeIn(message: {
    userId: string;
    companionId: string;
    conversationId: string;
    content: string;
    seq: number;
    at: Date;
  }): Promise<void> {
    try {
      const photo = await this.feedback.latestDelivered(
        message,
        message.seq,
        new Date(message.at.getTime() - WINDOW_MS),
      );
      if (!photo) return;
      const since = await this.feedback.userMessagesBetween(
        message.conversationId,
        photo.seq,
        message.seq,
      );
      if (since > MOST_MESSAGES_AFTER) return;

      const raw = await this.llm.chat(
        buildFeedbackPrompt(photo.description, message.content),
        [],
        {
          max_tokens: 160,
          temperature: 0,

          profile: 'appraisal',
          structured: true,

          background: true,
        },
      );
      const found = feedbackFrom(raw);
      if (!found) return;

      await this.feedback.record({
        userId: message.userId,
        companionId: message.companionId,
        imageId: photo.id,
        messageSeq: message.seq,
        kind: found.kind,
        said: found.said,
      });

      this.logger.log(`Photo feedback on ${photo.id}: ${found.kind}`);
    } catch (err) {
      if (err instanceof GateBusy) return;
      this.logger.warn(
        `Could not read photo feedback: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
