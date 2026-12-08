import 'dotenv/config';
import { execSync } from 'node:child_process';
import { rmSync, readdirSync } from 'node:fs';
import path from 'node:path';

const drizzleDir = path.join(process.cwd(), 'drizzle');

function run(command: string): void {
  console.log(`\n→ ${command}`);
  execSync(command, { stdio: 'inherit' });
}

function clearMigrations(): void {
  const entries = readdirSync(drizzleDir, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = path.join(drizzleDir, entry.name);
    rmSync(fullPath, { recursive: true, force: true });
  }

  console.log('Cleared all migration files from ./drizzle');
}

async function main() {
  await Promise.resolve();
  console.log('=== db:squash — collapsing migrations to a single baseline ===');

  run('tsx db/wipe.ts --yes');

  clearMigrations();

  run('drizzle-kit generate');

  run('tsx db/migrate.ts');

  run('tsx db/seed.ts');

  console.log(
    '\n✓ Squash complete — all migrations collapsed into a single baseline.',
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
