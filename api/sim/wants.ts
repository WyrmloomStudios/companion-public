import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { eq } from 'drizzle-orm';

import { db } from '../db';
import { companions, users } from '../db/schema';
import { AppModule } from '../src/app.module';
import { WantGenerator } from '../src/wants/want.generator';
import { WantsRepository } from '../src/wants/wants.repository';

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

    const generator = app.get(WantGenerator);
    const repo = app.get(WantsRepository);

    const open = await repo.open(user.id, companion.id);
    if (open)
      console.log(
        `${companion.name} already wants them to ${open.what} (${open.status}, since ${open.createdAt.toISOString()})\n`,
      );
    const settled = await repo.recentlySettled(user.id, companion.id, 5);
    for (const w of settled)
      console.log(`  earlier: ${w.what} -> ${w.status}/${w.settledWhy ?? ''}`);

    const rolls = Number(arg('rolls') ?? 1);
    for (let i = 1; i <= rolls; i++) {
      const read = await generator.propose(user.id, companion.id);
      if (!read.seed) {
        console.log(`#${i} nothing: ${read.why}`);
        continue;
      }
      const s = read.seed;
      console.log(
        `#${i} ${s.shape} ${s.strength}/10${s.romantic ? ' romantic' : ''}${s.deadlineHint ? ` (${s.deadlineHint})` : ''}\n` +
          `   You want them to ${s.what}.\n` +
          `   "${s.because}"`,
      );
      if (flag('hold') && i === 1) {
        const held = await repo.hold(user.id, companion.id, s);
        console.log(
          held ? `   held as ${held.id}` : '   not held: one is open',
        );
      }
    }
    if (!flag('hold'))
      console.log('\n(nothing written; --hold to keep the first)');
  } finally {
    await app.close();
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
