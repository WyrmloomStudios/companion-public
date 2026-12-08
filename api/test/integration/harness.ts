import { readdirSync } from 'node:fs';
import path from 'node:path';

import { sql } from 'drizzle-orm';
import { NodePgDatabase, drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

import * as schema from '../../db/schema';

const SUFFIX = '_test';

export function testDatabaseUrl(from = process.env.DATABASE_URL): string {
  const base = from?.trim();
  if (!base) {
    throw new Error(
      'DATABASE_URL is not set, so there is nothing to derive a test database from. Add it to service/api/.env',
    );
  }

  const url = new URL(base);
  const name = url.pathname.replace(/^\//, '');
  if (!name) throw new Error(`No database name in ${url.pathname}`);

  url.pathname = `/${name.endsWith(SUFFIX) ? name : name + SUFFIX}`;
  return url.toString();
}

export function assertDisposable(url: string): void {
  const name = new URL(url).pathname.replace(/^\//, '');
  if (!name.endsWith(SUFFIX)) {
    throw new Error(
      `Refusing to run integration tests against "${name}": the name must end in "${SUFFIX}". This suite truncates tables.`,
    );
  }
}

export interface Harness {
  db: NodePgDatabase<typeof schema>;

  other: NodePgDatabase<typeof schema>;

  reset(): Promise<void>;

  somebody(): Promise<{ userId: string; companionId: string }>;
  close(): Promise<void>;
}

export async function harness(): Promise<Harness> {
  const url = testDatabaseUrl();
  assertDisposable(url);

  const name = new URL(url).pathname.replace(/^\//, '');
  await ensureDatabase(name);

  const pool = new pg.Pool({ connectionString: url, max: 4 });
  const db = drizzle(pool, { schema });

  await migrate(db, {
    migrationsFolder: path.join(process.cwd(), 'drizzle'),
  });

  const otherPool = new pg.Pool({ connectionString: url, max: 2 });

  return {
    db,
    other: drizzle(otherPool, { schema }),
    reset: () => truncateAll(db),
    somebody: () => somebody(db),
    close: async () => {
      await Promise.all([pool.end(), otherPool.end()]);
    },
  };
}

async function ensureDatabase(name: string): Promise<void> {
  const admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await admin.connect();
  try {
    const { rowCount } = await admin.query(
      'select 1 from pg_database where datname = $1',
      [name],
    );

    if (!rowCount) await admin.query(`create database "${name}"`);
  } finally {
    await admin.end();
  }
}

async function truncateAll(db: NodePgDatabase<typeof schema>): Promise<void> {
  const rows = await db.execute<{ name: string }>(sql`
    select quote_ident(tablename) as name
    from pg_tables
    where schemaname = 'public'
  `);

  const names = rows.rows.map((row) => row.name);
  if (!names.length) return;

  await db.execute(
    sql.raw(`truncate table ${names.join(', ')} restart identity cascade`),
  );
}

async function somebody(
  db: NodePgDatabase<typeof schema>,
): Promise<{ userId: string; companionId: string }> {
  const [user] = await db
    .insert(schema.users)
    .values({
      email: `integration-${Date.now()}@example.test`,
      passwordHash: 'not-a-real-hash',
    })
    .returning({ id: schema.users.id });

  const [world] = await db
    .insert(schema.worlds)
    .values({
      name: `Integration-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      description: 'For tests.',
      worldRules: 'Ordinary life.',
      eventGuidelines: 'Ordinary days.',
      arcGuidelines: 'Ordinary stories.',
    })
    .returning({ id: schema.worlds.id });

  const [companion] = await db
    .insert(schema.companions)
    .values({
      name: `Test-${Date.now()}`,
      description: 'Somebody to test against.',
      whoIs: 'A person.',
      worldId: world.id,

      imageUrl: 'https://example.test/none.png',
      messageExampleCTA: 'Say something.',
      gender: 'female',
    })
    .returning({ id: schema.companions.id });

  return { userId: user.id, companionId: companion.id };
}

export function migrationFiles(): string[] {
  return readdirSync(path.join(process.cwd(), 'drizzle'))
    .filter((f) => f.endsWith('.sql'))
    .sort();
}
