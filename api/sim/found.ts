import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { eq } from 'drizzle-orm';

import { db } from '../db';
import { companions, users } from '../db/schema';
import { AppModule } from '../src/app.module';
import { FinderService } from '../src/found/finder.service';
import { FoundRepository } from '../src/found/found.repository';

const argv = process.argv.slice(2);
const arg = (name: string): string | undefined => {
  const at = argv.findIndex(
    (a) => a === `--${name}` || a.startsWith(`--${name}=`),
  );
  if (at === -1) return undefined;
  if (argv[at].includes('=')) return argv[at].split('=')[1];
  return argv[at + 1];
};
const flag = (name: string) => argv.includes(`--${name}`);

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error'],
  });
  try {
    const email = arg('user') ?? 'dev@example.com';
    const [user] = await db.select().from(users).where(eq(users.email, email));
    if (!user) throw new Error(`no user ${email}`);
    const name = arg('companion');
    const [companion] = name
      ? await db.select().from(companions).where(eq(companions.name, name))
      : await db.select().from(companions).limit(1);
    if (!companion) throw new Error(`no companion ${name ?? ''}`);

    const finder = app.get(FinderService);
    const repo = app.get(FoundRepository);

    const kept = await repo.kept(user.id, companion.id);
    if (kept)
      console.log(
        `${companion.name} already has something to send: ${kept.title} (${kept.host})\n   "${kept.why}"\n`,
      );
    for (const f of await repo.recent(user.id, companion.id, 5))
      console.log(`  earlier: ${f.title} (${f.host}) -> ${f.status}`);

    const read = await finder.propose(user.id, companion.id);
    if (!read.seed) {
      console.log(`nothing: ${read.why}`);
      return;
    }
    const s = read.seed;
    console.log(
      `${s.link.provider} ${s.link.url}\n   ${s.title}\n   "${s.why}"${s.thumbnail ? `\n   thumbnail ${s.thumbnail}` : ''}`,
    );
    if (flag('keep')) {
      const row = await repo.keep(user.id, companion.id, s);
      console.log(
        row
          ? `   kept as ${row.id}`
          : '   not kept: one is kept, or this URL was kept before',
      );
    } else console.log('\n(nothing written; --keep to keep it)');
  } finally {
    await app.close();
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
