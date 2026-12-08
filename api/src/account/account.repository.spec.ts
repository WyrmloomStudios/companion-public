import { getTableName, is } from 'drizzle-orm';
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';

import * as schema from '../../db/schema';

describe('what deleting a user row takes with it', () => {
  const tables = (Object.values(schema) as unknown[]).filter(
    (v): v is PgTable => is(v, PgTable),
  );

  it('is every table that names a user, by a foreign key that cascades', () => {
    const wrong: string[] = [];
    const naming: string[] = [];
    for (const table of tables) {
      const config = getTableConfig(table);
      for (const fk of config.foreignKeys) {
        const ref = fk.reference();
        if (getTableName(ref.foreignTable) !== 'users') continue;
        naming.push(getTableName(table));
        if (fk.onDelete !== 'cascade') {
          wrong.push(`${getTableName(table)} (${fk.onDelete ?? 'no action'})`);
        }
      }
    }
    expect(wrong).toEqual([]);

    expect(naming).toEqual(
      expect.arrayContaining([
        'conversations',
        'emotional_state',
        'push_subscriptions',
        'user_platforms',
        'user_settings',
      ]),
    );
  });
});
