import 'dotenv/config';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { eq, sql } from 'drizzle-orm';

import { db } from '../db';
import { companions, users } from '../db/schema';
import { AppModule } from '../src/app.module';
import { ConcernGenerator } from '../src/concerns/concern.generator';
import { ConcernProgressGenerator } from '../src/concerns/concern.progress.generator';
import { CuriosityService } from '../src/curiosity/curiosity.service';

const WHO = process.argv[2] ?? 'Blue';

const show = (cell: unknown): string => String(cell);

async function main(): Promise<void> {
  const [person] = await db.select({ id: users.id }).from(users).limit(1);
  if (!person) throw new Error('no user in the database');

  const [companion] = await db
    .select({ id: companions.id, name: companions.name })
    .from(companions)
    .where(eq(companions.name, WHO));
  if (!companion) throw new Error(`no companion called ${WHO}`);

  console.log(`pair: ${person.id} / ${companion.name} (${companion.id})\n`);

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn', 'log'],
  });
  Logger.overrideLogger(['error', 'warn', 'log']);

  const only = { userId: person.id, companionId: companion.id };

  console.log('--- concern progress sweep ---');
  const moved = await app.get(ConcernProgressGenerator).sweep();
  console.log(`concerns that moved: ${moved}`);

  console.log('\n--- concern generation sweep ---');
  const added = await app.get(ConcernGenerator).sweep(only);
  console.log(`new concerns: ${added}`);

  console.log('\n--- curiosity tick ---');
  await app.get(CuriosityService).tick(only.userId, only.companionId);

  console.log('\n--- what is in the tables now ---');
  const concerns = await db.execute(sql`
    select description, disclosure, status, weight,
           (last_mentioned_at is null) as unmentioned
    from companion_concerns
    where user_id = ${only.userId} and companion_id = ${only.companionId}
    order by weight desc`);
  console.log(`concerns: ${concerns.rows.length}`);
  for (const row of concerns.rows) {
    console.log(
      `  [${show(row.disclosure)}] ${show(row.status)} w=${show(row.weight)} ` +
        `unmentioned=${show(row.unmentioned)} :: ${show(row.description)}`,
    );
  }

  const curiosity = await db.execute(sql`
    select question, because, state
    from companion_curiosity
    where user_id = ${only.userId} and companion_id = ${only.companionId}`);
  console.log(`wonderings: ${curiosity.rows.length}`);
  for (const row of curiosity.rows) {
    console.log(
      `  [${show(row.state)}] ${show(row.question)} -- ${show(row.because)}`,
    );
  }

  await app.close();
  process.exit(0);
}

void main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.stack : err);
  process.exit(1);
});
