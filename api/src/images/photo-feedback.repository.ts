import { Inject, Injectable } from '@nestjs/common';
import { and, count, desc, eq, gt, gte, isNotNull, lt, lte } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import { companionImages, messages, photoFeedback } from '../../db/schema';
import { DB_TOKEN } from '../database/database.tokens';
import { FeedbackKind } from './photo-feedback';

export interface DeliveredPhoto {
  id: string;
  description: string;

  seq: number;
}

const CARRIERS_LOOKED_AT = 10;

const IMAGES_MATCHED = 50;

@Injectable()
export class PhotoFeedbackRepository {
  constructor(@Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>) {}

  async latestDelivered(
    pair: { userId: string; companionId: string; conversationId: string },
    beforeSeq: number,
    since: Date,
  ): Promise<DeliveredPhoto | null> {
    const carriers = await this.db
      .select({ seq: messages.seq, attachments: messages.attachments })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, pair.conversationId),
          eq(messages.role, 'assistant'),
          lt(messages.seq, beforeSeq),
          gte(messages.createdAt, since),
          isNotNull(messages.attachments),
        ),
      )
      .orderBy(desc(messages.seq))
      .limit(CARRIERS_LOOKED_AT);

    const carried = carriers
      .map((carrier) => ({
        seq: carrier.seq,
        urls: (carrier.attachments ?? [])
          .filter((a) => a.isImage && a.kind !== 'link')
          .map((a) => a.url),
      }))
      .filter((carrier) => carrier.urls.length > 0);
    if (!carried.length) return null;

    const images = await this.db
      .select({
        id: companionImages.id,
        description: companionImages.description,
        path: companionImages.path,
      })
      .from(companionImages)
      .where(
        and(
          eq(companionImages.userId, pair.userId),
          eq(companionImages.companionId, pair.companionId),
        ),
      )
      .orderBy(desc(companionImages.createdAt))
      .limit(IMAGES_MATCHED);

    for (const carrier of carried) {
      const image = images.find((img) =>
        carrier.urls.some((url) => url.endsWith(img.path)),
      );
      if (image) {
        return {
          id: image.id,
          description: image.description,
          seq: carrier.seq,
        };
      }
    }
    return null;
  }

  async userMessagesBetween(
    conversationId: string,
    afterSeq: number,
    uptoSeq: number,
  ): Promise<number> {
    const [row] = await this.db
      .select({ n: count() })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.role, 'user'),
          gt(messages.seq, afterSeq),
          lte(messages.seq, uptoSeq),
        ),
      );
    return Number(row?.n ?? 0);
  }

  async record(row: {
    userId: string;
    companionId: string;
    imageId: string;
    messageSeq: number;
    kind: FeedbackKind;
    said: string;
  }): Promise<void> {
    await this.db.insert(photoFeedback).values(row).onConflictDoNothing();
  }
}
