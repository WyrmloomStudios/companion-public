import 'dotenv/config';
import { Logger, LogLevel } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../db/schema';
import { companions, conversations, users } from '../db/schema';
import { AppModule } from '../src/app.module';
import {
  ChatHandlerService,
  UnsolicitedContext,
} from '../src/chat/chat.service';
import {
  blockedBy,
  Initiation,
  InitiationInput,
} from '../src/initiation/initiation.decide';
import { InitiationService } from '../src/initiation/initiation.service';

const args = process.argv.slice(2);
const flag = (name: string) =>
  args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];

const wanted = flag('companion');
const confirmed = args.includes('--yes');

const loud = args.includes('--debug');

interface Reachable {
  gather(
    userId: string,
    companionId: string,
    companionName: string | null,
    timezone: string | null,
  ): Promise<InitiationInput | null>;
  send(
    pair: {
      userId: string;
      companionId: string;
      companionName: string | null;
      timezone: string | null;
    },
    decision: Initiation,
    context: UnsolicitedContext,
  ): Promise<boolean>;
  db: NodePgDatabase<typeof schema>;
}

function reasonFor(input: InitiationInput, today: string): Initiation | null {
  if (input.theyApologised && input.estrangement >= 0.15) {
    return {
      reason: 'repair',
      eventId: null,
      dedupeKey: `repair:${today}`,
      because: 'the thing that went wrong between them',
      photo: null,
    };
  }

  const worth = input.untold.filter((e) => e.emotionalWeight >= 5);
  if (worth.length > 0) {
    const event = worth.reduce((best, next) =>
      next.emotionalWeight > best.emotionalWeight ? next : best,
    );
    return {
      reason: 'daily_event',
      eventId: event.id,
      dedupeKey: event.id,
      because: event.activity,

      photo: process.argv.includes('--photo') ? event.activity : null,
    };
  }

  return {
    reason: 'check_in',
    eventId: null,
    dedupeKey: `check_in:${today}`,
    because: 'checking on them',
    photo: null,
  };
}

async function main() {
  if (!wanted || !confirmed) {
    console.error(
      'This sends a real message and writes to the database.\n' +
        '  npm run sim:initiation:send -- --companion=Sap --yes',
    );
    process.exit(1);
  }

  const levels: LogLevel[] = loud
    ? ['error', 'warn', 'log', 'debug', 'verbose']
    : ['error', 'warn'];

  const app = await NestFactory.create(AppModule, { logger: levels });
  Logger.overrideLogger(levels);
  await app.listen(0);

  const initiation = app.get(InitiationService);
  const chat = app.get(ChatHandlerService);
  const inner = initiation as unknown as Reachable;

  const rows = await inner.db
    .select({
      userId: conversations.userId,
      companionId: conversations.companionId,
      companionName: companions.name,
      timezone: users.timezone,
    })
    .from(conversations)
    .innerJoin(companions, eq(companions.id, conversations.companionId))
    .innerJoin(users, eq(users.id, conversations.userId));

  const pair = rows.find(
    (r) => r.companionName?.toLowerCase() === wanted.toLowerCase(),
  );

  if (!pair) {
    console.error(
      `No conversation with ${wanted}. Have: ${rows
        .map((r) => r.companionName)
        .join(', ')}`,
    );
    await app.close();
    process.exit(1);
  }

  const input = await inner.gather(
    pair.userId,
    pair.companionId,
    pair.companionName,
    pair.timezone,
  );

  if (!input) {
    console.error(`${wanted} has never spoken to this user. Nothing to do.`);
    await app.close();
    process.exit(1);
  }

  const blocked = blockedBy(input);
  if (blocked) {
    console.error(`${wanted} will not reach out right now: ${blocked}`);
    await app.close();
    process.exit(1);
  }

  const decision = reasonFor(input, input.todayForCompanion);
  if (!decision) {
    console.error(`Nothing for ${wanted} to say.`);
    await app.close();
    process.exit(1);
  }

  console.log('');
  console.log(`${wanted} is about to reach out.`);
  console.log(`  reason    ${decision.reason}`);
  console.log(`  because   ${decision.because}`);
  console.log(`  dedupe    ${decision.dedupeKey}`);
  console.log('');

  const sent = await chat.runUnsolicited(
    pair.userId,
    pair.companionId,
    (context) => inner.send(pair, decision, context),
  );

  console.log(sent === true ? 'Sent.' : `Not sent (${String(sent)}).`);

  await app.close();
  process.stdout.write('', () => process.exit(0));
}

void main();
