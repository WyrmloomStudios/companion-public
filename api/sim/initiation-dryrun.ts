import 'dotenv/config';

import { AppModule } from '../src/app.module';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import dayjs from 'dayjs';
import { eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../db/schema';
import { companions, conversations, users } from '../db/schema';
import { seededRandom } from '../src/chat/texting';
import {
  blockedBy,
  decideInitiation,
  InitiationInput,
} from '../src/initiation/initiation.decide';
import { InitiationService } from '../src/initiation/initiation.service';
import { buildInitiationBlock } from '../src/prompt/prompt.blocks';

const args = process.argv.slice(2);
const flag = (name: string) =>
  args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];

const hours = Number(flag('hours') ?? 0);

const rolls = Math.max(1, Number(flag('rolls') ?? 1));
const verbose = args.includes('--verbose');

interface Reachable {
  gather(
    userId: string,
    companionId: string,
    companionName: string | null,
    timezone: string | null,
  ): Promise<InitiationInput | null>;
  db: NodePgDatabase<typeof schema>;
}

function ago(ms: number | null): string {
  if (ms === null) return 'never';
  const h = ms / (60 * 60 * 1000);
  if (h < 1) return `${Math.round(h * 60)}m`;
  if (h < 48) return `${h.toFixed(1)}h`;
  return `${(h / 24).toFixed(1)}d`;
}

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error'],
  });
  Logger.overrideLogger(['error']);

  const initiation = app.get(InitiationService);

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

  const when = hours ? `${hours}h from now` : 'right now';
  console.log(`\n${rows.length} conversation(s), ${when}. Nothing is sent.\n`);

  const counts: Record<string, number> = {};
  let quiet = 0;

  for (const pair of rows) {
    const who = `${pair.companionName ?? pair.companionId.slice(0, 6)} / ${pair.userId.slice(0, 8)}`;

    const input = await inner.gather(
      pair.userId,
      pair.companionId,
      pair.companionName,
      pair.timezone,
    );

    if (!input) {
      quiet += 1;
      console.log(`${who.padEnd(26)} -- never spoken`);
      continue;
    }

    const tickAt = (h: number) =>
      dayjs().add(h, 'hour').format('YYYY-MM-DD-HH');

    const decision = decideInitiation(
      input,
      seededRandom(`${pair.userId}:${pair.companionId}:${tickAt(hours)}`),
    );

    const facts = [
      `her ${String(input.companionHour).padStart(2, '0')}h`,
      `them ${String(input.hourForThem).padStart(2, '0')}h`,
      input.companionIsResting ? 'asleep' : 'awake',
      `quiet ${ago(input.sinceLastMessageMs)}`,
      input.theirMessageUnanswered ? 'unanswered' : 'hers last',
      `untold ${input.untold.length}`,
      `estr ${input.estrangement.toFixed(2)}`,
    ].join('  ');

    const spread: Record<string, number> = {};
    if (rolls > 1) {
      for (let h = 0; h < rolls; h += 1) {
        const d = decideInitiation(
          input,
          seededRandom(
            `${pair.userId}:${pair.companionId}:${tickAt(hours + h)}`,
          ),
        );
        const key = d ? d.reason : 'quiet';
        spread[key] = (spread[key] ?? 0) + 1;
      }
    }

    const over =
      rolls > 1
        ? `${' '.repeat(26)} over ${rolls} ticks: ${Object.entries(spread)
            .sort((a, b) => b[1] - a[1])
            .map(([k, v]) => `${k} ${v}`)
            .join('  ')}`
        : null;

    if (!decision) {
      quiet += 1;
      const why = blockedBy(input);
      console.log(`${who.padEnd(26)} quiet${why ? `  (${why})` : ''}`);
      console.log(`${' '.repeat(26)} ${facts}`);
      if (over) console.log(over);
      continue;
    }

    counts[decision.reason] = (counts[decision.reason] ?? 0) + 1;
    console.log(`${who.padEnd(26)} ${decision.reason.toUpperCase()}`);
    console.log(`${' '.repeat(26)} ${facts}`);
    console.log(`${' '.repeat(26)} because: ${decision.because}`);
    if (over) console.log(over);

    if (verbose) {
      const about =
        input.untold.find((e) => e.id === decision.eventId)?.activity ?? '';
      console.log(
        buildInitiationBlock(about, input.sinceLastMessageMs, decision.reason)
          .split('\n')
          .map((l) => `${' '.repeat(26)} | ${l}`)
          .join('\n'),
      );
    }
  }

  const tally = Object.entries(counts)
    .map(([k, v]) => `${k} ${v}`)
    .join('  ');
  console.log(`\n${tally}${tally ? '  ' : ''}quiet ${quiet}\n`);

  await app.close();

  process.stdout.write('', () => process.exit(0));
}

void main();
