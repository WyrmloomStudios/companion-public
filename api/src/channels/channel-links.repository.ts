import { Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import { userPlatforms, users } from '../../db/schema';
import { DB_TOKEN } from '../database/database.tokens';
import { Platform } from './link-codes';

export interface ChannelLink {
  userId: string;
  platform: Platform;

  platformId: string;

  companionId: string | null;

  timezone: string;
  createdAt: Date | null;
}

@Injectable()
export class ChannelLinksRepository {
  constructor(@Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>) {}

  async linkFor(
    platform: Platform,
    platformId: string,
  ): Promise<ChannelLink | null> {
    const [row] = await this.db
      .select({
        userId: userPlatforms.userId,
        platform: userPlatforms.platform,
        platformId: userPlatforms.platformId,
        companionId: userPlatforms.companionId,
        timezone: users.timezone,
        createdAt: userPlatforms.createdAt,
      })
      .from(userPlatforms)
      .innerJoin(users, eq(users.id, userPlatforms.userId))
      .where(
        and(
          eq(userPlatforms.platform, platform),
          eq(userPlatforms.platformId, platformId),
        ),
      )
      .limit(1);
    return row ? { ...row, platform } : null;
  }

  async usersOn(platform: Platform): Promise<string[]> {
    const rows = await this.db
      .selectDistinct({ userId: userPlatforms.userId })
      .from(userPlatforms)
      .where(eq(userPlatforms.platform, platform));
    return rows.map((row) => row.userId);
  }

  async linksOf(userId: string): Promise<ChannelLink[]> {
    const rows = await this.db
      .select({
        userId: userPlatforms.userId,
        platform: userPlatforms.platform,
        platformId: userPlatforms.platformId,
        companionId: userPlatforms.companionId,
        timezone: users.timezone,
        createdAt: userPlatforms.createdAt,
      })
      .from(userPlatforms)
      .innerJoin(users, eq(users.id, userPlatforms.userId))
      .where(eq(userPlatforms.userId, userId));
    return rows.map((row) => ({ ...row, platform: row.platform as Platform }));
  }

  async link(
    userId: string,
    platform: Platform,
    platformId: string,
  ): Promise<'linked' | 'taken'> {
    const existing = await this.linkFor(platform, platformId);
    if (existing && existing.userId !== userId) return 'taken';
    await this.db.transaction(async (tx) => {
      await tx
        .delete(userPlatforms)
        .where(
          and(
            eq(userPlatforms.userId, userId),
            eq(userPlatforms.platform, platform),
          ),
        );
      await tx.insert(userPlatforms).values({ userId, platform, platformId });
    });
    return 'linked';
  }

  async unlink(platform: Platform, platformId: string): Promise<boolean> {
    const deleted = await this.db
      .delete(userPlatforms)
      .where(
        and(
          eq(userPlatforms.platform, platform),
          eq(userPlatforms.platformId, platformId),
        ),
      )
      .returning({ id: userPlatforms.id });
    return deleted.length > 0;
  }

  async unlinkOwn(
    userId: string,
    platform: Platform,
    platformId: string,
  ): Promise<boolean> {
    const deleted = await this.db
      .delete(userPlatforms)
      .where(
        and(
          eq(userPlatforms.userId, userId),
          eq(userPlatforms.platform, platform),
          eq(userPlatforms.platformId, platformId),
        ),
      )
      .returning({ id: userPlatforms.id });
    return deleted.length > 0;
  }

  async setCompanion(
    platform: Platform,
    platformId: string,
    companionId: string | null,
  ): Promise<void> {
    await this.db
      .update(userPlatforms)
      .set({ companionId })
      .where(
        and(
          eq(userPlatforms.platform, platform),
          eq(userPlatforms.platformId, platformId),
        ),
      );
  }
}
