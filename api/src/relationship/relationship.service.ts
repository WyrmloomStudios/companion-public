import { Injectable, Logger, Inject } from '@nestjs/common';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { eq, and } from 'drizzle-orm';
import { DB_TOKEN } from '../database/database.tokens';
import * as schema from '../../db/schema';
import { companionWorldData } from '../../db/schema';
import { EmotionState } from '../emotion/emotion.service';
import { ArcRow } from '../director/story-director.service';
import {
  deriveCompanionFeeling,
  evaluateStatusTransition,
  perceiveUserFeeling,
  romanceExpressed,
} from './relationship.derive';
import { CompanionFeeling, RelationshipStatus } from './relationship.types';

type WorldDataRow = typeof companionWorldData.$inferSelect;

@Injectable()
export class RelationshipService {
  private readonly logger = new Logger(RelationshipService.name);

  constructor(@Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>) {}

  async evaluateFromEmotion(
    userId: string,
    companionId: string,
    worldId: string,
    state: EmotionState,
  ): Promise<void> {
    let worldData = await this.getWorldData(userId, companionId, worldId);

    if (!worldData) {
      worldData = await this.initWorldData(userId, companionId, worldId);
    }

    const updates: Partial<WorldDataRow> = {};

    const newFeeling = deriveCompanionFeeling(state);
    if (newFeeling !== worldData.companionFeeling) {
      updates.companionFeeling = newFeeling;
    }

    const perceivedUserFeeling = perceiveUserFeeling(state);
    if (perceivedUserFeeling !== worldData.userFeelingPerceived) {
      updates.userFeelingPerceived = perceivedUserFeeling;
    }

    const newStatus = evaluateStatusTransition(
      worldData.relationshipWithUser as RelationshipStatus,
      state,
    );

    if (newStatus && newStatus !== worldData.relationshipWithUser) {
      updates.relationshipWithUser = newStatus;
      this.logger.log(
        `RelationshipService: ${companionId} → ${userId} transitioned to ${newStatus}`,
      );
    }

    if (Object.keys(updates).length === 0) return;

    await this.db
      .update(companionWorldData)
      .set({ ...updates, updatedAt: new Date() })
      .where(
        and(
          eq(companionWorldData.userId, userId),
          eq(companionWorldData.companionId, companionId),
          eq(companionWorldData.worldId, worldId),
        ),
      );
  }

  private async initWorldData(
    userId: string,
    companionId: string,
    worldId: string,
  ): Promise<WorldDataRow> {
    const [inserted] = await this.db
      .insert(companionWorldData)
      .values({
        userId,
        companionId,
        worldId,
        isAlive: true,
        relationshipWithUser: 'stranger',
        companionFeeling: 'neutral',
        userFeelingPerceived: 'neutral',
        relationshipStatus: 'single',
      })
      .returning();

    this.logger.log(
      `RelationshipService: initialized world data for ${companionId} / ${userId} in world ${worldId}`,
    );

    return inserted;
  }

  async evaluateFromArc(
    userId: string,
    companionId: string,
    worldId: string,
    arc: ArcRow,
    state: EmotionState,
  ): Promise<void> {
    const worldData = await this.getWorldData(userId, companionId, worldId);
    if (!worldData) return;

    const updates: Partial<WorldDataRow> = {};
    const currentStatus = worldData.relationshipWithUser as RelationshipStatus;
    const companionFeeling = worldData.companionFeeling as CompanionFeeling;

    if (this.isRomanticArc(arc)) {
      if (
        arc.status === 'BREWING' &&
        currentStatus === 'close_friend' &&
        companionFeeling === 'romantically_interested' &&
        state.closeness > 40
      ) {
        updates.relationshipWithUser = 'romantic_interest';
        this.logger.log(`RelationshipService: arc triggered romantic_interest`);
      }

      if (
        arc.status === 'BREWING' &&
        currentStatus === 'frenemies' &&
        companionFeeling === 'romantically_interested'
      ) {
        updates.relationshipWithUser = 'romantic_interest';
        this.logger.log(
          `RelationshipService: frenemies arc triggered romantic_interest`,
        );
      }

      if (
        arc.status === 'ACTIVE' &&
        currentStatus === 'romantic_interest' &&
        companionFeeling === 'romantically_interested' &&
        state.trustScore > 0.75 &&
        state.warmth > 80
      ) {
        updates.relationshipWithUser = 'dating';
        this.logger.log(`RelationshipService: arc triggered dating`);
      }

      if (arc.status === 'INTERRUPTED') {
        if (currentStatus === 'romantic_interest') {
          updates.relationshipWithUser = 'close_friend';
          updates.companionFeeling = 'interested';
        }
        if (currentStatus === 'dating') {
          updates.relationshipWithUser = 'complicated';
        }
      }
    }

    if (this.isConflictArc(arc)) {
      if (
        arc.status === 'ACTIVE' &&
        ['dating', 'romantic_interest', 'close_friend'].includes(
          currentStatus,
        ) &&
        state.trustScore < 0.4
      ) {
        updates.relationshipWithUser = 'complicated';
        this.logger.log(
          `RelationshipService: conflict arc triggered complicated`,
        );
      }

      if (
        arc.status === 'ACTIVE' &&
        currentStatus === 'complicated' &&
        state.trustScore < 0.25
      ) {
        updates.relationshipWithUser = 'estranged';
        this.logger.log(
          `RelationshipService: conflict arc triggered estranged`,
        );
      }

      if (
        arc.status === 'ACTIVE' &&
        ['friend', 'acquaintance'].includes(currentStatus) &&
        state.trustScore < 0.3
      ) {
        updates.relationshipWithUser = 'disliked';
        this.logger.log(`RelationshipService: conflict arc triggered disliked`);
      }
    }

    if (this.isRivalryArc(arc)) {
      if (
        arc.status === 'ACTIVE' &&
        currentStatus === 'disliked' &&
        state.energy > 70
      ) {
        updates.relationshipWithUser = 'rival';
        this.logger.log(`RelationshipService: rivalry arc triggered rival`);
      }

      if (
        arc.status === 'ACTIVE' &&
        currentStatus === 'rival' &&
        state.warmth > 55
      ) {
        updates.relationshipWithUser = 'frenemies';
        this.logger.log(`RelationshipService: rivalry arc triggered frenemies`);
      }
    }

    if (this.isObsessionArc(arc)) {
      if (
        arc.status === 'ACTIVE' &&
        ['nemesis', 'rival', 'enemies'].includes(currentStatus) &&
        romanceExpressed(state) > 40 &&
        state.closeness > 30
      ) {
        updates.relationshipWithUser = 'obsessed_with';
        updates.companionFeeling = 'obsessed';
        this.logger.log(
          `RelationshipService: obsession arc triggered obsessed_with`,
        );
      }
    }

    if (Object.keys(updates).length === 0) return;

    await this.db
      .update(companionWorldData)
      .set({ ...updates, updatedAt: new Date() })
      .where(
        and(
          eq(companionWorldData.userId, userId),
          eq(companionWorldData.companionId, companionId),
          eq(companionWorldData.worldId, worldId),
        ),
      );
  }

  private isRomanticArc(arc: ArcRow): boolean {
    const text = `${arc.title} ${arc.description}`.toLowerCase();
    return [
      'romantic',
      'love',
      'feelings',
      'attraction',
      'dating',
      'kiss',
      'relationship',
    ].some((w) => text.includes(w));
  }

  private isConflictArc(arc: ArcRow): boolean {
    const text = `${arc.title} ${arc.description}`.toLowerCase();
    return [
      'conflict',
      'fight',
      'argument',
      'betrayal',
      'tension',
      'distance',
      'broken',
    ].some((w) => text.includes(w));
  }

  private isRivalryArc(arc: ArcRow): boolean {
    const text = `${arc.title} ${arc.description}`.toLowerCase();
    return [
      'rival',
      'competition',
      'competing',
      'challenge',
      'oppose',
      'beat',
    ].some((w) => text.includes(w));
  }

  private isObsessionArc(arc: ArcRow): boolean {
    const text = `${arc.title} ${arc.description}`.toLowerCase();
    return [
      'obsess',
      'fixat',
      "can't stop",
      'consume',
      'haunt',
      'possess',
    ].some((w) => text.includes(w));
  }

  public async getWorldData(
    userId: string,
    companionId: string,
    worldId: string,
  ): Promise<WorldDataRow | null> {
    const [row] = await this.db
      .select()
      .from(companionWorldData)
      .where(
        and(
          eq(companionWorldData.userId, userId),
          eq(companionWorldData.companionId, companionId),
          eq(companionWorldData.worldId, worldId),
        ),
      )
      .limit(1);

    return row ?? null;
  }
}
