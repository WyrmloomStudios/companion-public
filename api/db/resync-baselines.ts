import 'dotenv/config';
import pg from 'pg';
import { pgConfig } from './connection';

const AXES = [
  'warmth',
  'energy',
  'guard',
  'playfulness',
  'frustration',
  'valence',
  'intensity',
  'inhibition',
] as const;

const driftPredicate = AXES.flatMap((axis) => [
  `es.${axis}_baseline IS DISTINCT FROM c.default_${axis}_baseline`,
  `es.${axis}_decay_rate IS DISTINCT FROM c.${axis}_decay_rate`,
]).join('\n     OR ');

const assignments = AXES.flatMap((axis) => [
  `${axis}_baseline = c.default_${axis}_baseline`,
  `${axis}_decay_rate = c.${axis}_decay_rate`,
]).join(',\n      ');

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');

  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    console.error('DATABASE_URL is not set.');
    process.exit(1);
  }

  const client = new pg.Client(pgConfig(url, process.env.DATABASE_CA_CERT));
  await client.connect();

  try {
    const { rows: preview } = await client.query<{
      name: string;
      drifted: string;
    }>(
      `SELECT c.name, count(*)::text AS drifted
         FROM emotional_state es
         JOIN companions c ON c.id = es.companion_id
        WHERE ${driftPredicate}
        GROUP BY c.name
        ORDER BY c.name;`,
    );

    if (preview.length === 0) {
      console.log(
        'Every emotional_state row already matches its companion defaults. Nothing to do.',
      );
      return;
    }

    const total = preview.reduce((sum, row) => sum + Number(row.drifted), 0);
    console.log(`${total} row(s) out of sync:`);
    console.table(preview);

    if (!apply) {
      console.log(
        '\nDry run — nothing written. Re-run with `-- --apply` to update.',
      );
      return;
    }

    const result = await client.query(
      `UPDATE emotional_state es
          SET ${assignments},
              updated_at = now()
         FROM companions c
        WHERE c.id = es.companion_id
          AND (${driftPredicate});`,
    );

    console.log(`\nUpdated ${result.rowCount} row(s). Live axes untouched.`);
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
