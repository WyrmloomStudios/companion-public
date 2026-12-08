import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pg from 'pg';

import { runMigrations, statementsOf } from '../../db/migrate';
import { Harness, harness, testDatabaseUrl } from './harness';

let h: Harness;
let client: pg.Client;

beforeAll(async () => {
  h = await harness();
  client = new pg.Client({ connectionString: testDatabaseUrl() });
  await client.connect();
});

afterAll(async () => {
  await client?.end();
  await h?.close();
});

function folderWith(
  entries: { tag: string; when: number; sql: string }[],
): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'migrate-'));
  mkdirSync(path.join(dir, 'meta'));
  writeFileSync(
    path.join(dir, 'meta', '_journal.json'),
    JSON.stringify({
      entries: entries.map((e, idx) => ({ idx, when: e.when, tag: e.tag })),
    }),
  );
  for (const e of entries) writeFileSync(path.join(dir, `${e.tag}.sql`), e.sql);
  return dir;
}

describe('the migrator', () => {
  it('splits a file the way drizzle-kit writes it', () => {
    expect(
      statementsOf(
        'CREATE TABLE a (x int);--> statement-breakpoint\nCREATE TABLE b (y int);\n',
      ),
    ).toEqual(['CREATE TABLE a (x int);', 'CREATE TABLE b (y int);']);
  });

  it('sees everything drizzle-orm applied as applied, and applies nothing', async () => {
    const { applied } = await runMigrations(client);
    expect(applied).toEqual([]);
  });

  it('applies in journal order into any schema, records it, and is idempotent', async () => {
    const schema = `m_${Date.now()}`;
    await client.query(`DROP TABLE IF EXISTS mig_a, mig_b`);
    const folder = folderWith([
      {
        tag: '0001_b',
        when: 2000,
        sql: 'CREATE TABLE mig_b (id int);--> statement-breakpoint\nINSERT INTO mig_b VALUES (1);',
      },
      { tag: '0000_a', when: 1000, sql: 'CREATE TABLE mig_a (id int);' },
    ]);
    const first = await runMigrations(client, { folder, schema });
    expect(first.applied).toEqual(['0000_a', '0001_b']);
    const rows = await client.query<{ created_at: string }>(
      `SELECT created_at FROM "${schema}"."__drizzle_migrations" ORDER BY created_at`,
    );
    expect(rows.rows.map((r) => Number(r.created_at))).toEqual([1000, 2000]);
    expect((await client.query('SELECT * FROM mig_b')).rowCount).toBe(1);

    const again = await runMigrations(client, { folder, schema });
    expect(again.applied).toEqual([]);

    await client.query(`DROP TABLE IF EXISTS public.__drizzle_migrations`);
    const inPublic = await runMigrations(client, {
      folder: folderWith([{ tag: '0000_c', when: 1000, sql: 'SELECT 1;' }]),
      schema: 'public',
    });
    expect(inPublic.applied).toEqual(['0000_c']);
    await client.query(`DROP TABLE public.__drizzle_migrations`);
    await client.query(`DROP SCHEMA "${schema}" CASCADE`);
    await client.query(`DROP TABLE mig_a, mig_b`);
  });

  it('leaves a failed migration unapplied and unrecorded, and the ones before it kept', async () => {
    const schema = `f_${Date.now()}`;
    await client.query(`DROP TABLE IF EXISTS mig_ok`);
    const folder = folderWith([
      { tag: '0000_ok', when: 1000, sql: 'CREATE TABLE mig_ok (id int);' },
      {
        tag: '0001_bad',
        when: 2000,
        sql: 'CREATE TABLE mig_half (id int);--> statement-breakpoint\nSELECT * FROM no_such_table;',
      },
    ]);
    await expect(runMigrations(client, { folder, schema })).rejects.toThrow(
      '0001_bad',
    );
    const rows = await client.query<{ created_at: string }>(
      `SELECT created_at FROM "${schema}"."__drizzle_migrations"`,
    );
    expect(rows.rows.map((r) => Number(r.created_at))).toEqual([1000]);

    const half = await client.query<{ t: string | null }>(
      `SELECT to_regclass('public.mig_half') AS t`,
    );
    expect(half.rows[0].t).toBeNull();
    await client.query(`DROP SCHEMA "${schema}" CASCADE`);
    await client.query(`DROP TABLE mig_ok`);
  });
});
