import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, isNull, min } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { companions, conversations, messages } from '../../db/schema';
import { ChatGateway } from '../chat.gateway';
import { glanced } from '../chat/glance';
import { seededRandom } from '../chat/texting';
import { DB_TOKEN } from '../database/database.tokens';
import { MessageRepository } from '../database/message.repository';
import { EmotionService } from '../emotion/emotion.service';
import { temperamentFor } from '../emotion/temperament';
import { ScheduleService } from '../schedule/schedule.service';

export const GLANCE_TICK_MS = 10 * 60 * 1000;

@Injectable()
export class ReceiptsService {
  private readonly logger = new Logger(ReceiptsService.name);

  constructor(
    @Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>,
    private gateway: ChatGateway,
    private schedule: ScheduleService,
    private emotion: EmotionService,
    private messageRepo: MessageRepository,
  ) {}

  async sweep(now = Date.now()): Promise<number> {
    const waiting = await this.db
      .select({
        userId: conversations.userId,
        companionId: conversations.companionId,
        conversationId: conversations.id,
        companionName: companions.name,
        oldest: min(messages.createdAt),
      })
      .from(messages)
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .innerJoin(companions, eq(companions.id, conversations.companionId))
      .where(and(eq(messages.role, 'user'), isNull(messages.readAt)))
      .groupBy(
        conversations.userId,
        conversations.companionId,
        conversations.id,
        companions.name,
      );

    let looked = 0;

    for (const pair of waiting) {
      try {
        if (await this.glanceAt(pair, now)) looked += 1;
      } catch (err) {
        this.logger.error(
          `Receipt sweep failed for ${pair.companionId}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }

    return looked;
  }

  private async glanceAt(
    pair: {
      userId: string;
      companionId: string;
      conversationId: string;
      companionName: string | null;
      oldest: Date | string | null;
    },
    now: number,
  ): Promise<boolean> {
    const { userId, companionId, conversationId } = pair;

    const rest = await this.schedule.restingNow(userId, companionId);

    if (rest.resting) return false;

    const oldest =
      pair.oldest instanceof Date
        ? pair.oldest.getTime()
        : new Date(pair.oldest ?? now).getTime();

    const temperament = temperamentFor(
      pair.companionName,
      await this.emotion.getConfig(userId, companionId),
    );

    const roll = seededRandom(
      `${conversationId}:glance:${Math.floor(now / GLANCE_TICK_MS)}`,
    )();

    if (
      !glanced({ resting: false, waitingMs: now - oldest, temperament, roll })
    ) {
      return false;
    }

    const seqs = await this.messageRepo.markRead(conversationId);
    if (seqs.length === 0) return false;

    const at = new Date().toISOString();
    for (const seq of seqs) {
      this.gateway.sendToPair(userId, companionId, 'message:receipt', {
        seq,
        state: 'read',
        at,
      });
    }

    this.logger.log(
      `${pair.companionName ?? companionId} caught up on ${seqs.length} message(s)`,
    );
    return true;
  }
}
