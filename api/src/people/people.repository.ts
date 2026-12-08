import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import { companionPeople } from '../../db/schema';
import { DB_TOKEN } from '../database/database.tokens';
import { KnownPerson, nameKey, PEOPLE_SHOWN, PersonMention } from './people';

export type PersonSource = 'chat' | 'day';

@Injectable()
export class PeopleRepository {
  constructor(@Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>) {}

  async known(
    userId: string,
    companionId: string,
    limit = PEOPLE_SHOWN,
  ): Promise<KnownPerson[]> {
    return this.db
      .select({
        name: companionPeople.name,
        relation: companionPeople.relation,
        about: companionPeople.about,
        lastSeenAt: companionPeople.lastSeenAt,
      })
      .from(companionPeople)
      .where(
        and(
          eq(companionPeople.userId, userId),
          eq(companionPeople.companionId, companionId),
        ),
      )
      .orderBy(desc(companionPeople.lastSeenAt))
      .limit(limit);
  }

  async remember(
    userId: string,
    companionId: string,
    mentions: readonly PersonMention[],
    source: PersonSource,
    at = new Date(),
  ): Promise<void> {
    const unique = new Map(mentions.map((m) => [nameKey(m.name), m]));
    if (!unique.size) return;

    await this.db
      .insert(companionPeople)
      .values(
        [...unique].map(([key, m]) => ({
          userId,
          companionId,
          name: m.name,
          nameKey: key,
          relation: m.relation,
          about: m.about,
          source,
          firstSeenAt: at,
          lastSeenAt: at,
        })),
      )
      .onConflictDoUpdate({
        target: [
          companionPeople.userId,
          companionPeople.companionId,
          companionPeople.nameKey,
        ],
        set: {
          relation: sql`coalesce(${companionPeople.relation}, excluded.relation)`,
          about: sql`coalesce(${companionPeople.about}, excluded.about)`,
          lastSeenAt: sql`greatest(${companionPeople.lastSeenAt}, excluded.last_seen_at)`,
        },
      });
  }
}
