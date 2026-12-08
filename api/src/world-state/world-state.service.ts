import { Injectable, Logger, Inject } from '@nestjs/common';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { eq, and } from 'drizzle-orm';
import { DB_TOKEN } from '../database/database.tokens';
import * as schema from '../../db/schema';
import {
  companions,
  userWorldStates,
  userCompanionWorldState,
  companionWorldData,
} from '../../db/schema';

@Injectable()
export class WorldStateService {
  private readonly logger = new Logger(WorldStateService.name);

  constructor(@Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>) {}

  async ensureWorldInitialized(
    userId: string,
    companionId: string,
  ): Promise<string | null> {
    const [companion] = await this.db
      .select({ worldId: companions.worldId })
      .from(companions)
      .where(eq(companions.id, companionId))
      .limit(1);

    if (!companion?.worldId) return null;

    const worldId = companion.worldId;

    const [existing] = await this.db
      .select({ id: userWorldStates.id })
      .from(userWorldStates)
      .where(
        and(
          eq(userWorldStates.userId, userId),
          eq(userWorldStates.worldId, worldId),
        ),
      )
      .limit(1);

    if (existing) return worldId;

    this.logger.log(
      `Initializing world ${worldId} for user ${userId} via companion ${companionId}`,
    );

    await this.db.insert(userWorldStates).values({
      userId,
      worldId,
    });

    const worldCompanions = await this.db
      .select({ id: companions.id })
      .from(companions)
      .where(eq(companions.worldId, worldId));

    if (!worldCompanions.length) {
      this.logger.warn(`World ${worldId} has no companions — nothing to seed`);
      return worldId;
    }

    const worldData = await this.db
      .insert(companionWorldData)
      .values(
        worldCompanions.map((comp) => ({
          userId,
          companionId: comp.id,
          worldId,
          relationshipWithUser:
            comp.id === companionId ? 'acquaintance' : 'stranger',
          companionFeeling: 'neutral',
          userFeelingPerceived: 'neutral',
        })),
      )
      .returning({
        id: companionWorldData.id,
        companionId: companionWorldData.companionId,
      });

    await this.db.insert(userCompanionWorldState).values(
      worldData.map((row) => ({
        userId,
        companionId: row.companionId,
        worldId,
        worldDataId: row.id,
      })),
    );

    this.logger.log(
      `World ${worldId} initialized — ${worldCompanions.length} companions activated for user ${userId}`,
    );

    return worldId;
  }
}
