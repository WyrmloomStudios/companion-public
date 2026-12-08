import { readFileSync } from 'node:fs';
import path from 'node:path';

import pg from 'pg';

import { runMigrations } from '../../db/migrate';
import {
  bookkeepingSchema,
  resetDatabase,
  seedUrl,
  wipe,
} from '../../db/reset';
import { assertDisposable, testDatabaseUrl } from './harness';

const url = (() => {
  const u = new URL(testDatabaseUrl());
  u.pathname = u.pathname.replace(/_test$/, '_reset_test');
  return u.toString();
})();
assertDisposable(url);
const name = new URL(url).pathname.replace(/^\//, '');

const journal = JSON.parse(
  readFileSync(
    path.join(process.cwd(), 'drizzle', 'meta', '_journal.json'),
    'utf8',
  ),
) as { entries: unknown[] };

async function admin(sql: string): Promise<void> {
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  try {
    await c.query(sql);
  } finally {
    await c.end();
  }
}

async function connected<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

async function leftInPublic(c: pg.Client): Promise<string[]> {
  const { rows } = await c.query<{ what: string }>(`
    SELECT c.relkind::text || ' ' || c.relname AS what FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'S')
    UNION ALL
    SELECT 'type ' || t.typname FROM pg_type t
      JOIN pg_namespace n ON n.oid = t.typnamespace
      LEFT JOIN pg_class c ON c.oid = t.typrelid
      WHERE n.nspname = 'public'
        AND (t.typtype IN ('e', 'd', 'r', 'm') OR (t.typtype = 'c' AND c.relkind = 'c'))
    UNION ALL
    SELECT 'routine ' || p.proname FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public'`);
  return rows.map((r) => r.what);
}

function seededNames(): string[] {
  const seed = readFileSync(path.join(process.cwd(), 'db', 'seed.ts'), 'utf8');
  return [...seed.matchAll(/^ {10}name: '([^']+)',\r?$/gm)].map((m) => m[1]);
}

beforeAll(async () => {
  await admin(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await admin(`CREATE DATABASE "${name}"`);

  process.env.DEV_USER_PASSWORD = 'throwaway';
  process.env.DEV_USER_EMAIL = 'reset@example.test';
});

afterAll(async () => {
  delete process.env.DEV_USER_PASSWORD;
  delete process.env.DEV_USER_EMAIL;
  await admin(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
});

describe('db:reset', () => {
  it('takes everything in public, of every kind, and the bookkeeping, and keeps public', async () => {
    await connected(async (c) => {
      await runMigrations(c, { schema: 'drizzle' });

      await c.query(`
        CREATE TABLE public.stray (id int);
        CREATE VIEW public.stray_view AS SELECT 1 AS one;
        CREATE MATERIALIZED VIEW public.stray_matview AS SELECT 1 AS one;
        CREATE SEQUENCE public.stray_seq;
        CREATE TYPE public.stray_mood AS ENUM ('fine');
        CREATE TYPE public.stray_pair AS (a int, b int);
        CREATE TYPE public.stray_span AS RANGE (subtype = int4);
        CREATE DOMAIN public.stray_count AS int CHECK (VALUE >= 0);
        CREATE FUNCTION public.stray_fn() RETURNS int LANGUAGE sql AS 'SELECT 1';
      `);
      expect((await leftInPublic(c)).length).toBeGreaterThan(50);

      const { dropped } = await wipe(c);

      expect(dropped).toBeGreaterThan(50);
      expect(await leftInPublic(c)).toEqual([]);
      const kept = await c.query(
        `SELECT 1 FROM pg_namespace WHERE nspname = 'public'`,
      );
      expect(kept.rowCount).toBe(1);
      expect(await bookkeepingSchema(c)).toBeNull();

      const { applied } = await runMigrations(c, { schema: 'drizzle' });
      expect(applied).toHaveLength(journal.entries.length);
    });
  });

  it('never makes or drops a schema, so it runs where the user cannot', async () => {
    await connected(async (c) => {
      await wipe(c);
      await c.query('DROP SCHEMA IF EXISTS drizzle CASCADE');
      await runMigrations(c, { schema: 'public' });
      expect(await bookkeepingSchema(c)).toBe('public');

      const query = jest.spyOn(c, 'query');
      let statements: string[];
      try {
        await wipe(c);
        const { applied } = await runMigrations(c, { schema: 'public' });
        expect(applied).toHaveLength(journal.entries.length);

        statements = query.mock.calls
          .map((call) => call[0] as unknown)
          .filter((q): q is string => typeof q === 'string');
      } finally {
        query.mockRestore();
      }
      expect(statements.length).toBeGreaterThan(0);
      expect(
        statements.filter((s) => /\b(create|drop)\s+schema\b/i.test(s)),
      ).toEqual([]);
      expect(await bookkeepingSchema(c)).toBe('public');
    });
  });

  it('starts over from nothing, seeded, and the same the second time', async () => {
    await connected(async (c) => {
      await wipe(c);
      await c.query('DROP SCHEMA IF EXISTS drizzle CASCADE');
      await runMigrations(c, { schema: 'public' });
    });

    const first = await resetDatabase({ url, quiet: true });
    expect(first.schema).toBe('public');
    expect(first.applied).toBe(journal.entries.length);

    const companions = () =>
      connected(
        async (c) =>
          (
            await c.query<{ name: string; phone: string | null }>(
              'SELECT name, phone_number AS phone FROM companions ORDER BY name',
            )
          ).rows,
      );
    const names = seededNames();
    expect(names.length).toBeGreaterThan(0);
    expect((await companions()).map((r) => r.name).sort()).toEqual(
      [...names].sort(),
    );

    expect((await companions()).find((r) => r.name === 'Brielle')?.phone).toBe(
      '+1 (480) 555-0171',
    );

    const before = await connected(async (c) => {
      const { rows } = await c.query<{ id: string; display_name: string }>(
        'SELECT id, display_name FROM users',
      );
      await c.query(`UPDATE users SET display_name = 'Somebody else'`);
      await c.query('CREATE TABLE public.stray (id int)');
      return rows;
    });
    expect(before).toHaveLength(1);

    const second = await resetDatabase({ url, quiet: true });
    expect(second.applied).toBe(journal.entries.length);
    await connected(async (c) => {
      const { rows } = await c.query<{ id: string; display_name: string }>(
        'SELECT id, display_name FROM users',
      );
      expect(rows).toHaveLength(1);

      expect(rows[0].display_name).toBe(before[0].display_name);
      expect(rows[0].id).not.toBe(before[0].id);
      const stray = await c.query<{ there: string | null }>(
        `SELECT to_regclass('public.stray')::text AS there`,
      );
      expect(stray.rows[0].there).toBeNull();
    });
    expect((await companions()).map((r) => r.name).sort()).toEqual(
      [...names].sort(),
    );

    process.env.DEV_USER_PASSWORD = '';
    const third = await resetDatabase({ url, quiet: true });
    expect(third.applied).toBe(journal.entries.length);
    await connected(async (c) => {
      expect((await c.query('SELECT 1 FROM users')).rowCount).toBe(0);

      const worlds = await c.query<{ name: string }>(
        'SELECT name FROM worlds ORDER BY name',
      );
      expect(worlds.rows.map((w) => w.name)).toEqual(['Earth', 'Pillous']);
      const homeless = await c.query(
        'SELECT 1 FROM companions WHERE world_id IS NULL',
      );
      expect(homeless.rowCount).toBe(0);
    });
    const after = await companions();
    expect(after.map((r) => r.name).sort()).toEqual([...names].sort());

    expect(after.filter((r) => r.phone === null).map((r) => r.name)).toEqual([
      'Maze',
    ]);
  }, 900_000);

  it('gives the seed a URL it can use against SSL without the CA', () => {
    expect(seedUrl('postgres://db.example:25060/app?sslmode=require')).toBe(
      'postgres://db.example:25060/app?sslmode=require&uselibpqcompat=true',
    );

    const said =
      'postgres://db.example:25060/app?sslmode=require&uselibpqcompat=true';
    expect(seedUrl(said)).toBe(said);
    expect(seedUrl('postgres://localhost:5432/app')).toBe(
      'postgres://localhost:5432/app',
    );
  });
});
