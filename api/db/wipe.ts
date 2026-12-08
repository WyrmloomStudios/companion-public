import 'dotenv/config';
import { createInterface } from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import pg from 'pg';

async function confirmWipe(): Promise<'proceed' | 'abort' | 'need-yes-flag'> {
  if (process.argv.includes('--yes')) {
    return 'proceed';
  }

  if (!input.isTTY || !output.isTTY) {
    return 'need-yes-flag';
  }

  const rl = createInterface({ input, output });
  try {
    const line = await rl.question(
      '\nThis will DROP SCHEMA public AND drizzle (all app data + migration history).\nType YES in capitals to continue: ',
    );
    return line.trim() === 'YES' ? 'proceed' : 'abort';
  } finally {
    rl.close();
  }
}

async function main() {
  const decision = await confirmWipe();

  if (decision === 'need-yes-flag') {
    console.error(
      'No interactive terminal (stdin/stdout not a TTY).\n' +
        'To wipe without a prompt, run:\n' +
        '  tsx db/wipe.ts --yes\n' +
        'Or: npm run db:setup:noinput',
    );
    process.exit(1);
  }

  if (decision === 'abort') {
    console.error('Wipe cancelled (you did not type YES).');
    process.exit(1);
  }

  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    console.error('DATABASE_URL is not set.');
    process.exit(1);
  }

  const client = new pg.Client({ connectionString: url });
  await client.connect();

  try {
    await client.query('DROP SCHEMA IF EXISTS public CASCADE');
    await client.query('DROP SCHEMA IF EXISTS drizzle CASCADE');
    await client.query('CREATE SCHEMA public');
    await client.query('GRANT ALL ON SCHEMA public TO PUBLIC');
    console.log(
      'Wiped `public` + `drizzle` (clean slate for `npm run db:migrate`).',
    );
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
