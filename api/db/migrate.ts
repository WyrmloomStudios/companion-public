import 'dotenv/config';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { pgConfig } from './connection';

interface Journal {
  entries: { idx: number; when: number; tag: string }[];
}

const MIGRATIONS_FOLDER = path.join(__dirname, '..', 'drizzle');
const TABLE = '__drizzle_migrations';
export const DEFAULT_SCHEMA = 'drizzle';

function ident(name: string): string {
  if (!/^[a-z_][a-z0-9_]*$/i.test(name)) {
    throw new Error(`Not a plain identifier: ${name}`);
  }
  return `"${name}"`;
}

export function statementsOf(sql: string): string[] {
  return sql
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter(Boolean);
}

export async function runMigrations(
  client: pg.Client,
  options: {
    folder?: string;
    schema?: string;
    log?: (line: string) => void;
  } = {},
): Promise<{ applied: string[] }> {
  const folder = options.folder ?? MIGRATIONS_FOLDER;
  const schema = ident(options.schema ?? DEFAULT_SCHEMA);
  const table = `${schema}.${ident(TABLE)}`;
  const log = options.log ?? (() => undefined);

  const journal = JSON.parse(
    readFileSync(path.join(folder, 'meta', '_journal.json'), 'utf8'),
  ) as Journal;

  if ((options.schema ?? DEFAULT_SCHEMA) !== 'public') {
    await client.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
  }
  await client.query(
    `CREATE TABLE IF NOT EXISTS ${table} (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint)`,
  );
  const { rows } = await client.query<{ created_at: string | null }>(
    `SELECT created_at FROM ${table} ORDER BY created_at DESC LIMIT 1`,
  );
  const last = rows[0]?.created_at ? Number(rows[0].created_at) : 0;

  const applied: string[] = [];
  for (const entry of [...journal.entries].sort((a, b) => a.when - b.when)) {
    if (entry.when <= last) continue;
    const sql = readFileSync(path.join(folder, `${entry.tag}.sql`), 'utf8');
    const hash = createHash('sha256').update(sql).digest('hex');
    await client.query('BEGIN');
    try {
      for (const statement of statementsOf(sql)) await client.query(statement);
      await client.query(
        `INSERT INTO ${table} (hash, created_at) VALUES ($1, $2)`,
        [hash, entry.when],
      );
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw Object.assign(
        new Error(`Migration ${entry.tag} failed`, { cause: err }),
        { tag: entry.tag },
      );
    }
    applied.push(entry.tag);
    log(`applied ${entry.tag}`);
  }
  return { applied };
}

async function main() {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    console.error('DATABASE_URL is not set. Add it to service/api/.env');
    process.exit(1);
  }

  const client = new pg.Client(pgConfig(url, process.env.DATABASE_CA_CERT));
  await client.connect();
  try {
    const { applied } = await runMigrations(client, {
      schema: process.env.MIGRATIONS_SCHEMA?.trim() || DEFAULT_SCHEMA,
      log: (line) => console.log(line),
    });
    console.log(
      applied.length
        ? `Migrations finished OK: ${applied.length} applied.`
        : 'Migrations finished OK: nothing to apply.',
    );
  } catch (err) {
    console.error('\n--- Migration failed ---\n');
    if (err instanceof Error) {
      console.error(err.message);
      const cause = err.cause;
      if (cause instanceof Error) console.error('Cause:', cause.message);

      const bearer = cause && typeof cause === 'object' ? cause : err;
      const code =
        'code' in bearer
          ? String((bearer as { code: unknown }).code)
          : undefined;
      if (code === '42P07') {
        console.error(
          '\nHint: Postgres says the object already exists. Often __drizzle_migrations is out of sync with the real schema (e.g. tables created by hand or an old migrate). For local dev, drop the DB or truncate __drizzle_migrations and re-run only if you know it is safe.\n',
        );
      }
      if (code === '42501') {
        console.error(
          '\nHint: permission denied. On a DigitalOcean dev database the user cannot create schemas: set MIGRATIONS_SCHEMA=public so the bookkeeping table lives beside the tables.\n',
        );
      }
    } else {
      console.error(err);
    }
    process.exit(1);
  } finally {
    await client.end();
  }
}

if (require.main === module) void main();
