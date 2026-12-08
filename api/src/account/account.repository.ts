import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import { DB_TOKEN } from '../database/database.tokens';
import { RESET_TABLES } from '../conversations/reset.repository';

@Injectable()
export class AccountRepository {
  constructor(@Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>) {}

  async companionsOf(userId: string): Promise<string[]> {
    const found = new Set<string>();
    for (const t of RESET_TABLES) {
      const rows = await this.db
        .selectDistinct({ companionId: t.companionId })
        .from(t.table)
        .where(eq(t.userId, userId));
      for (const row of rows) found.add(String(row.companionId));
    }
    return [...found].sort();
  }

  async passwordHashOf(userId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ passwordHash: schema.users.passwordHash })
      .from(schema.users)
      .where(eq(schema.users.id, userId))
      .limit(1);
    return row?.passwordHash ?? null;
  }

  async deleteUser(userId: string): Promise<boolean> {
    const result = await this.db
      .delete(schema.users)
      .where(eq(schema.users.id, userId));
    return (result.rowCount ?? 0) > 0;
  }
}
