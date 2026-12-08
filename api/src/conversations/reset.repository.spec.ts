import { getTableName, is } from 'drizzle-orm';
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';

import * as schema from '../../db/schema';
import { ACROSS_TABLES, KEPT_TABLES, RESET_TABLES } from './reset.repository';

const everyTable = (Object.values(schema) as unknown[]).filter(
  (value): value is PgTable => is(value, PgTable),
);

const namesAPair = (table: PgTable) => {
  const columns = getTableConfig(table).columns.map((c) => c.name);
  return columns.includes('user_id') && columns.includes('companion_id');
};

const name = (table: PgTable) => getTableName(table);

const touchesACompanion = (table: PgTable) => {
  const config = getTableConfig(table);
  return (
    config.columns.some((c) => c.name === 'user_id') &&
    config.foreignKeys.some(
      (fk) => getTableName(fk.reference().foreignTable) === 'companions',
    )
  );
};

describe('what a reset covers', () => {
  it('classifies every table that names a pair', () => {
    const classified = new Set([
      ...RESET_TABLES.map((t) => name(t.table)),
      ...KEPT_TABLES.map((k) => name(k.table)),
      ...ACROSS_TABLES.map((a) => name(a.table)),
    ]);
    const forgotten = everyTable
      .filter((t) => namesAPair(t) || touchesACompanion(t))
      .map(name)
      .filter((table) => !classified.has(table));
    expect(forgotten).toEqual([]);
  });

  it('lists no table twice, and none in two places', () => {
    const all = [
      ...RESET_TABLES.map((t) => name(t.table)),
      ...KEPT_TABLES.map((k) => name(k.table)),
      ...ACROSS_TABLES.map((a) => name(a.table)),
    ];
    expect(new Set(all).size).toBe(all.length);
  });

  it('only lists tables that actually name a pair', () => {
    const listed = [
      ...RESET_TABLES.map((t) => t.table),
      ...KEPT_TABLES.map((k) => k.table),
    ];
    expect(listed.filter((t) => !namesAPair(t)).map(name)).toEqual([]);
  });

  it('names the pair by the columns the filter will use', () => {
    for (const t of RESET_TABLES) {
      expect(t.userId.name).toBe('user_id');
      expect(t.companionId.name).toBe('companion_id');
    }
  });

  it('deletes the world state before the world data it points at', () => {
    const order = RESET_TABLES.map((t) => name(t.table));
    expect(order.indexOf('user_companion_world_state')).toBeLessThan(
      order.indexOf('companion_world_data'),
    );
  });

  it('deletes the expectations before the conversation whose messages they point at', () => {
    const order = RESET_TABLES.map((t) => name(t.table));
    expect(order.indexOf('expectations')).toBeLessThan(
      order.indexOf('conversations'),
    );
  });

  it('deletes the conversation, so the messages and what hangs off them go too', () => {
    expect(RESET_TABLES.map((t) => name(t.table))).toContain('conversations');

    expect(namesAPair(schema.messages)).toBe(false);
  });

  it('keeps each table for a reason somebody wrote down', () => {
    for (const kept of KEPT_TABLES) {
      expect(kept.because.length).toBeGreaterThan(40);
    }
    expect(KEPT_TABLES.map((k) => name(k.table)).sort()).toEqual(
      ['group_messages', 'user_platforms'].sort(),
    );
  });

  it('leaves the companion herself, and every table about her alone, untouched', () => {
    const listed = new Set(
      [...RESET_TABLES, ...KEPT_TABLES].map((t) => name(t.table)),
    );
    for (const table of [
      'companions',
      'companion_event_hard_limits',
      'worlds',
      'users',
      'user_world_states',
    ]) {
      expect(listed.has(table)).toBe(false);
    }
  });
});
