import 'dotenv/config';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { and, eq, sql } from 'drizzle-orm';

import { db } from '../db';
import {
  companions,
  conversations,
  emotionalState,
  expectationEvents,
  expectations,
  messages,
  users,
} from '../db/schema';
import { AppModule } from '../src/app.module';
import { EmotionService } from '../src/emotion/emotion.service';
import { ExpectationsService } from '../src/expectations/expectations.service';

const KEEP = process.argv.includes('--keep');
const WHO = process.argv.includes('--companion')
  ? process.argv[process.argv.indexOf('--companion') + 1]
  : 'Blue';

const SWEEP_IN_DAYS = 14;

const EXCHANGE: [role: 'user' | 'assistant', text: string][] = [
  ['assistant', 'oh before I forget, did you ever get that receipt scanned?'],
  ['user', 'not yet! I will send it over tonight after dinner, promise'],
  ['assistant', 'perfect, no rush as long as it lands before the weekend'],
];

async function main(): Promise<void> {
  const [companion] = await db
    .select({ id: companions.id, name: companions.name })
    .from(companions)
    .where(eq(companions.name, WHO));
  if (!companion) throw new Error(`no companion called ${WHO}`);

  const [person] = await db
    .insert(users)
    .values({
      email: `sim-trust-${Date.now()}@example.test`,
      passwordHash: 'not-a-real-hash',
    })
    .returning({ id: users.id });

  const [conversation] = await db
    .insert(conversations)
    .values({ userId: person.id, companionId: companion.id })
    .returning({ id: conversations.id });

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  Logger.overrideLogger(['error', 'warn']);
  const reader = app.get(ExpectationsService);
  const emotion = app.get(EmotionService);

  const trustNow = async () =>
    (await emotion.settledState(person.id, companion.id)).trustScore;

  const stored = async () => {
    const [row] = await db
      .select({ trustScore: emotionalState.trustScore })
      .from(emotionalState)
      .where(
        and(
          eq(emotionalState.userId, person.id),
          eq(emotionalState.companionId, companion.id),
        ),
      );
    return row?.trustScore ?? null;
  };

  const theirs = async () =>
    db
      .select({
        id: expectations.id,
        actor: expectations.responsibleActor,
        basis: expectations.basis,
        acceptedVersion: expectations.acceptedVersion,
        weight: expectations.weight,
        resolution: expectations.resolution,
      })
      .from(expectations)
      .where(
        and(
          eq(expectations.userId, person.id),
          eq(expectations.companionId, companion.id),
        ),
      );

  const before = await trustNow();
  console.log(`\ntrust before anything: ${before.toFixed(4)}`);

  console.log('\nthe exchange:');
  for (const [role, text] of EXCHANGE) {
    await db
      .insert(messages)
      .values({ conversationId: conversation.id, role, content: text });
    console.log(`  ${role === 'user' ? 'them' : companion.name}: ${text}`);
  }

  const read = await reader.drain(conversation.id);
  console.log(
    `\nread: examined ${read.examined}, asked ${read.asked}, ` +
      `applied ${read.applied}, skipped ${read.skipped}`,
  );

  const made = await theirs();
  if (!made.length) {
    console.log(
      '\nNothing was recorded as agreed. The reader did not find an ' +
        'undertaking here, so there is nothing for trust to be about -- ' +
        'which is the first thing this sim exists to catch.',
    );
    if (!KEEP) await clean(person.id);
    await app.close();
    process.exit(1);
  }

  for (const row of made) {
    console.log(
      `  recorded: ${row.actor} / ${row.basis} / weight ${row.weight} / ` +
        `${row.resolution} / accepted ${row.acceptedVersion !== null}`,
    );
  }

  const agreed = await trustNow();
  console.log(`\ntrust once it is agreed: ${agreed.toFixed(4)}`);
  console.log(
    '  (unchanged is correct: nothing has been concluded about them yet)',
  );

  const later = new Date(Date.now() + SWEEP_IN_DAYS * 24 * 60 * 60 * 1000);
  const swept = await reader.sweepDue(later);
  console.log(
    `\nswept at ${later.toISOString()}: examined ${swept.examined}, ` +
      `closed ${swept.closed}, settled ${swept.settled}, ` +
      `deferred ${swept.deferred}`,
  );

  for (const row of await theirs()) {
    console.log(`  now: ${row.basis} / ${row.resolution}`);
  }

  const after = await trustNow();
  const inTheRow = await stored();
  console.log(`\ntrust after the window closed: ${after.toFixed(4)}`);
  console.log(`  moved by ${(after - agreed).toFixed(4)}`);
  console.log(`  and the column holds: ${inTheRow?.toFixed(4) ?? '(no row)'}`);

  const onReconnect = (await emotion.getState(person.id, companion.id))
    .trustScore;
  console.log(`\nthe same trust, by every route out of the service:`);
  console.log(`  settledState (a turn):     ${after.toFixed(4)}`);
  console.log(`  getState (reconnecting):   ${onReconnect.toFixed(4)}`);

  const routesAgree = Math.abs(onReconnect - after) < 1e-9;
  if (!routesAgree) {
    console.log(
      '  THESE DISAGREE. One of them is handing out conversational trust, ' +
        'so what she shows depends on how you asked.',
    );
  }

  const EXCUSE = process.env.TRUST_EXCUSE ?? 'ah sorry, I completely forgot';
  console.log(`
then they explain: ${EXCUSE}`);

  await db
    .insert(messages)
    .values({ conversationId: conversation.id, role: 'user', content: EXCUSE });

  const second = await reader.drain(conversation.id);
  console.log(
    `read again: examined ${second.examined}, asked ${second.asked}, ` +
      `applied ${second.applied}, skipped ${second.skipped}`,
  );

  const explained = await trustNow();
  console.log(`
trust once they owned it: ${explained.toFixed(4)}`);
  console.log(`  moved by ${(explained - after).toFixed(4)}`);
  console.log(`  and the column still holds: ${(await stored())?.toFixed(4)}`);

  const blamed = await db
    .select({ id: expectationEvents.id })
    .from(expectationEvents)
    .innerJoin(
      expectations,
      eq(expectations.id, expectationEvents.expectationId),
    )
    .where(
      and(
        eq(expectations.userId, person.id),
        eq(expectationEvents.kind, 'assessed'),
        sql`${expectationEvents.payload}->>'attribution' = 'actor'`,
      ),
    );

  console.log(
    `
blamed on them by an assessment: ${blamed.length ? 'yes' : 'no'}`,
  );

  const settled = (await theirs()).filter(
    (row) => row.resolution === 'missed' || row.resolution === 'fulfilled',
  );

  const leaked =
    after !== agreed && inTheRow !== null && Math.abs(inTheRow - after) < 1e-9;

  console.log('');
  if (leaked) {
    console.log(
      'THE DERIVED PART REACHED THE COLUMN. Composed trust has been ' +
        'persisted, and a retraction can no longer remove it -- this is the ' +
        'failure the whole read-time design exists to prevent.',
    );
  } else if (!routesAgree) {
    console.log(
      'Trust moved, but not by every route out of the service -- which is ' +
        'the boundary defect this sim was extended to catch.',
    );
  } else if (settled.length && (after !== agreed || explained !== after)) {
    console.log(
      'The full circle works on real data: agreed, missed, and her ' +
        'judgement of them moved without anybody applying a delta. The ' +
        'column still holds only what the conversation put there, and every ' +
        'route out of the service agrees about what it is. And it moved ' +
        'because they said it was their doing, which is the only thing in ' +
        'the system that can blame anybody.',
    );
  } else if (settled.length && !blamed.length) {
    console.log(
      'Settled as missed, and trust did not move because nothing blamed ' +
        'them. A closing window establishes that no evidence arrived, not ' +
        'that they are the reason -- so this is correct up to the sweep. ' +
        'But they then said they forgot, and the reader did not read that ' +
        'as an explanation, so the `explain` operation is not firing.',
    );
  } else if (blamed.length && explained === after) {
    console.log(
      'They were blamed and trust still did not move -- the composition is ' +
        'not reaching a consumer.',
    );
  } else if (settled.length) {
    console.log(
      'Something settled, they were blamed for it, and trust did NOT move ' +
        '-- which is the composition failing to reach a consumer, the exact ' +
        'shape of bug this sim exists to catch.',
    );
  } else {
    console.log(
      'Nothing settled, so trust was never asked to move. The sweep found ' +
        'no due window -- look at the deadline the reader extracted, and at ' +
        'whether the pair was treated as asleep.',
    );
  }

  if (!KEEP) {
    await clean(person.id);
    console.log('\n(cleaned up; pass --keep to leave the rows behind)');
  }

  await app.close();
  process.exit(0);
}

async function clean(userId: string): Promise<void> {
  await db.delete(users).where(eq(users.id, userId));
}

void main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.stack : err);
  process.exit(1);
});
