import 'dotenv/config';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { stdin as input, stdout as output } from 'node:process';
import { createInterface } from 'node:readline/promises';
import pg from 'pg';

import { pgConfig } from './connection';
import { DEFAULT_SCHEMA, runMigrations } from './migrate';

const BOOKKEEPING = '__drizzle_migrations';

const NOT_EXTENSION_OWNED = (oid: string) =>
  `NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = ${oid} AND d.deptype IN ('e', 'i'))`;

const KINDS: readonly { drop: string; list: string }[] = [
  {
    drop: 'MATERIALIZED VIEW',
    list: `SELECT format('%I.%I', n.nspname, c.relname) AS name FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'm' AND ${NOT_EXTENSION_OWNED('c.oid')}`,
  },
  {
    drop: 'VIEW',
    list: `SELECT format('%I.%I', n.nspname, c.relname) AS name FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'v' AND ${NOT_EXTENSION_OWNED('c.oid')}`,
  },
  {
    drop: 'TABLE',
    list: `SELECT format('%I.%I', n.nspname, c.relname) AS name FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND ${NOT_EXTENSION_OWNED('c.oid')}`,
  },
  {
    drop: 'SEQUENCE',
    list: `SELECT format('%I.%I', n.nspname, c.relname) AS name FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'S' AND ${NOT_EXTENSION_OWNED('c.oid')}`,
  },
  {
    drop: 'ROUTINE',
    list: `SELECT format('%I.%I(%s)', n.nspname, p.proname, pg_get_function_identity_arguments(p.oid)) AS name
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.prokind IN ('f', 'p') AND ${NOT_EXTENSION_OWNED('p.oid')}`,
  },
  {
    drop: 'DOMAIN',
    list: `SELECT format('%I.%I', n.nspname, t.typname) AS name FROM pg_type t
      JOIN pg_namespace n ON n.oid = t.typnamespace
      WHERE n.nspname = 'public' AND t.typtype = 'd' AND ${NOT_EXTENSION_OWNED('t.oid')}`,
  },
  {
    drop: 'TYPE',
    list: `SELECT format('%I.%I', n.nspname, t.typname) AS name FROM pg_type t
      JOIN pg_namespace n ON n.oid = t.typnamespace
      LEFT JOIN pg_class c ON c.oid = t.typrelid
      WHERE n.nspname = 'public'
        AND (t.typtype IN ('e', 'r') OR (t.typtype = 'c' AND c.relkind = 'c'))
        AND ${NOT_EXTENSION_OWNED('t.oid')}`,
  },
];

export async function wipe(client: pg.Client): Promise<{ dropped: number }> {
  let dropped = 0;
  await client.query('BEGIN');
  try {
    for (const kind of KINDS) {
      const { rows } = await client.query<{ name: string }>(kind.list);
      if (!rows.length) continue;
      await client.query(
        `DROP ${kind.drop} IF EXISTS ${rows.map((r) => r.name).join(', ')} CASCADE`,
      );
      dropped += rows.length;
    }

    const { rows } = await client.query<{ name: string }>(
      `SELECT format('%I.%I', n.nspname, c.relname) AS name FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relname = $1 AND c.relkind = 'r'`,
      [BOOKKEEPING],
    );
    for (const { name } of rows) {
      await client.query(`DROP TABLE IF EXISTS ${name}`);
      dropped += 1;
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  }
  return { dropped };
}

export async function bookkeepingSchema(
  client: pg.Client,
): Promise<string | null> {
  const { rows } = await client.query<{ schema: string }>(
    `SELECT n.nspname AS schema FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relname = $1 AND c.relkind = 'r'
      ORDER BY n.nspname = 'public' DESC
      LIMIT 1`,
    [BOOKKEEPING],
  );
  return rows[0]?.schema ?? null;
}

export function seedUrl(url: string): string {
  const u = new URL(url);
  if (u.searchParams.has('sslmode') && !u.searchParams.has('uselibpqcompat')) {
    u.searchParams.set('uselibpqcompat', 'true');
  }
  return u.toString();
}

function runSeed(url: string, quiet: boolean): void {
  const seed = path.join(__dirname, 'seed.ts');
  const windows = process.platform === 'win32';
  const result = spawnSync('tsx', [windows ? `"${seed}"` : seed], {
    stdio: quiet ? 'pipe' : 'inherit',
    encoding: 'utf8',

    env: { ...process.env, DATABASE_URL: seedUrl(url) },
    shell: windows,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const said = quiet
      ? `\n${`${result.stdout ?? ''}${result.stderr ?? ''}`.split('\n').slice(-20).join('\n')}`
      : '';
    throw new Error(`The seed failed (exit ${String(result.status)})${said}`);
  }
}

export async function resetDatabase(options: {
  url: string;
  caCert?: string;

  migrationsSchema?: string;

  seed?: boolean;

  quiet?: boolean;
  log?: (line: string) => void;
}): Promise<{ dropped: number; applied: number; schema: string }> {
  const log = options.log ?? (() => undefined);
  const client = new pg.Client(pgConfig(options.url, options.caCert));
  await client.connect();
  let dropped: number;
  let applied: number;
  let schema: string;
  try {
    schema =
      options.migrationsSchema?.trim() ||
      (await bookkeepingSchema(client)) ||
      DEFAULT_SCHEMA;
    ({ dropped } = await wipe(client));
    log(`dropped ${dropped} things`);
    applied = (await runMigrations(client, { schema, log })).applied.length;
  } finally {
    await client.end();
  }
  if (options.seed ?? true) runSeed(options.url, options.quiet ?? false);
  return { dropped, applied, schema };
}

async function confirmed(url: URL): Promise<boolean> {
  const name = decodeURIComponent(url.pathname.replace(/^\//, ''));
  console.log(
    `\nThis drops EVERYTHING in the database "${name}" on ${url.hostname} -- every account, conversation, memory and setting -- then migrates and seeds it from scratch.`,
  );
  if (process.argv.includes('--yes')) return true;
  if (!input.isTTY || !output.isTTY) {
    console.error('There is no terminal to ask in. Run it again with --yes.');
    return false;
  }
  const rl = createInterface({ input, output });
  try {
    const typed = await rl.question(`Type the database's name (${name}): `);
    return typed.trim() === name;
  } finally {
    rl.close();
  }
}

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    console.error('DATABASE_URL is not set.');
    process.exit(1);
  }
  if (!(await confirmed(new URL(url)))) {
    console.error('Nothing was touched.');
    process.exit(1);
  }
  const started = Date.now();
  const result = await resetDatabase({
    url,
    caCert: process.env.DATABASE_CA_CERT,
    migrationsSchema: process.env.MIGRATIONS_SCHEMA,
    log: (line) => console.log(`  ${line}`),
  });
  console.log(
    `\nDone in ${Math.round((Date.now() - started) / 1000)}s: ${result.dropped} things dropped, ${result.applied} migrations applied (bookkeeping in "${result.schema}"), seeded.\nRestart the API so it lets go of sessions for accounts that no longer exist.`,
  );
}

if (require.main === module) {
  main().catch((err: unknown) => {
    console.error(
      `\nThe reset stopped: ${err instanceof Error ? err.message : String(err)}`,
    );
    process.exit(1);
  });
}
