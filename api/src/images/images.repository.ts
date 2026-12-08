import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import { companionImages } from '../../db/schema';
import { DB_TOKEN } from '../database/database.tokens';

export interface NewImage {
  userId: string;
  companionId: string;
  conversationId: string | null;

  groupId?: string | null;

  path: string;

  prompt: string;

  description: string;
  seed: number;

  lora: string;

  takenAt?: Date | null;
}

export interface RecordedImage extends Omit<NewImage, 'seed'> {
  id: string;
  seed: number;
  createdAt: Date;
}

@Injectable()
export class ImagesRepository {
  constructor(@Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>) {}

  async record(image: NewImage): Promise<RecordedImage> {
    const [row] = await this.db
      .insert(companionImages)
      .values({ ...image, seed: String(image.seed) })
      .returning();

    return { ...row, seed: Number(row.seed) };
  }

  async noteLooked(
    path: string,
    looked: schema.PhotoLookedJson,
  ): Promise<void> {
    await this.db
      .update(companionImages)
      .set({ looked })
      .where(eq(companionImages.path, path));
  }

  async recent(
    userId: string,
    companionId: string,
    limit = 20,
  ): Promise<RecordedImage[]> {
    const rows = await this.db
      .select()
      .from(companionImages)
      .where(
        and(
          eq(companionImages.userId, userId),
          eq(companionImages.companionId, companionId),
        ),
      )
      .orderBy(desc(companionImages.createdAt))
      .limit(limit);

    return rows.map((row) => ({ ...row, seed: Number(row.seed) }));
  }

  async forget(path: string): Promise<void> {
    await this.db.delete(companionImages).where(eq(companionImages.path, path));
  }

  async pathsFor(userId: string, companionId: string): Promise<string[]> {
    const rows = await this.db
      .select({ path: companionImages.path })
      .from(companionImages)
      .where(
        and(
          eq(companionImages.userId, userId),
          eq(companionImages.companionId, companionId),
          isNull(companionImages.groupId),
        ),
      );

    return rows.map((row) => row.path);
  }

  async pathsInGroup(groupId: string): Promise<string[]> {
    const rows = await this.db
      .select({ path: companionImages.path })
      .from(companionImages)
      .where(eq(companionImages.groupId, groupId));
    return rows.map((row) => row.path);
  }

  async forgetAllFor(userId: string, companionId: string): Promise<void> {
    await this.db.delete(companionImages).where(
      and(
        eq(companionImages.userId, userId),
        eq(companionImages.companionId, companionId),

        isNull(companionImages.groupId),
      ),
    );
  }
}
