import 'dotenv/config';
import { execSync } from 'node:child_process';

function run(label: string, command: string): void {
  console.log(`\n→ [${label}] ${command}`);
  execSync(command, { stdio: 'inherit' });
}

async function main(): Promise<void> {
  await Promise.resolve();
  const resync = process.argv.includes('--resync');

  console.log('=== db:full — generate → migrate → seed ===');

  run('1/3 generate', 'drizzle-kit generate');
  run('2/3 migrate', 'tsx db/migrate.ts');
  run('3/3 seed', 'tsx db/seed.ts');

  if (resync) {
    run('4/4 resync', 'tsx db/resync-baselines.ts --apply');
  }

  console.log('\n✓ db:full complete.');

  if (!resync) {
    console.log(
      'Note: companion baseline changes from seeding do not reach existing\n' +
        'emotional_state rows. Re-run with `-- --resync` if you changed any\n' +
        'default_*_baseline or *_decay_rate values.',
    );
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`\n✗ db:full failed: ${message}`);
  process.exit(1);
});
