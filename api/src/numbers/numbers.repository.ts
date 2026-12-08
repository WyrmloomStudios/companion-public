import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNotNull, ne } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { alias } from 'drizzle-orm/pg-core';

import * as schema from '../../db/schema';
import { companionContacts, companions } from '../../db/schema';
import { DB_TOKEN } from '../database/database.tokens';
import { Contact, numbersIn, numbersMentioned } from './numbers';

@Injectable()
export class NumbersRepository {
  constructor(@Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>) {}

  async ownNumber(companionId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ phoneNumber: companions.phoneNumber })
      .from(companions)
      .where(eq(companions.id, companionId))
      .limit(1);
    return row?.phoneNumber ?? null;
  }

  async contactsOf(userId: string, companionId: string): Promise<Contact[]> {
    const rows = await this.db
      .select({
        name: companions.name,
        number: companions.phoneNumber,
        how: companionContacts.how,
        learnedAt: companionContacts.learnedAt,
      })
      .from(companionContacts)
      .innerJoin(companions, eq(companions.id, companionContacts.contactId))
      .where(
        and(
          eq(companionContacts.userId, userId),
          eq(companionContacts.companionId, companionId),
          isNotNull(companions.phoneNumber),
        ),
      );
    return rows.map((r) => ({
      name: r.name,
      number: r.number as string,
      how: r.how === 'swapped' || r.how === 'group' ? r.how : 'given',
      learnedAt: r.learnedAt,
    }));
  }

  async rememberGiven(
    userId: string,
    companionId: string,
    text: string,
    at = new Date(),
  ): Promise<string[]> {
    if (!numbersIn(text).length) return [];
    const me = alias(companions, 'me');
    const others = await this.db
      .select({
        id: companions.id,
        name: companions.name,
        phoneNumber: companions.phoneNumber,
      })
      .from(companions)
      .innerJoin(me, eq(me.id, companionId))
      .where(
        and(
          eq(companions.worldId, me.worldId),
          ne(companions.id, companionId),
          isNotNull(companions.phoneNumber),
        ),
      );
    const given = numbersMentioned(text, others);
    if (!given.length) return [];
    await this.db
      .insert(companionContacts)
      .values(
        given.map((c) => ({
          userId,
          companionId,
          contactId: c.id,
          how: 'given' as const,
          learnedAt: at,
        })),
      )
      .onConflictDoNothing();
    return given.map((c) => c.name);
  }
}
