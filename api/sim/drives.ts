import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { and, asc, eq, gt } from 'drizzle-orm';

import { db } from '../db';
import { companions, conversations, messages, users } from '../db/schema';
import { AppModule } from '../src/app.module';
import { seedDrives } from '../src/drives/drive.seed';
import {
  acheOf,
  bandOf,
  Drive,
  feedDrives,
  halfLifeOf,
  satisfiedNow,
  TurnRead,
} from '../src/drives/drives';
import { DrivesRepository } from '../src/drives/drives.repository';
import { EmotionService } from '../src/emotion/emotion.service';
import { configFromRow } from '../src/emotion/emotion.utils';
import { temperamentFor } from '../src/emotion/temperament';
import { emotionalState } from '../db/schema';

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

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

function line(d: Drive, now: Date): string {
  const ache = acheOf(d, now);
  const sat = satisfiedNow(d, now);
  const half = halfLifeOf(d);
  return (
    `  ${d.kind.padEnd(10)} want ${String(Math.round(d.strength)).padStart(3)}  ` +
    `getting ${String(Math.round(sat)).padStart(3)}  ache ${String(Math.round(ache)).padStart(3)} ${bandOf(ache).padEnd(9)} ` +
    `half-life ${(half / HOUR).toFixed(0)}h  fed ${d.fed} starved ${d.starved}` +
    (d.paceMs !== null && d.kind === 'be_with'
      ? `  pace ${(d.paceMs / HOUR).toFixed(1)}h`
      : '') +
    (d.why ? `\n             "${d.why}"` : '')
  );
}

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
    const now = new Date();

    const repo = app.get(DrivesRepository, { strict: false });
    const drives = await repo.load(user.id, companion.id).catch((err) => {
      if (/companion_drives/.test(String(err)))
        throw new Error(
          'companion_drives is not there yet: run npm run db:migrate',
        );
      throw err;
    });

    if (flag('seed') || !drives.length) {
      const [row] = await db
        .select()
        .from(emotionalState)
        .where(
          and(
            eq(emotionalState.userId, user.id),
            eq(emotionalState.companionId, companion.id),
          ),
        );
      const config = configFromRow(
        row ??
          ((await app
            .get(EmotionService, { strict: false })
            .getConfig(user.id, companion.id)) as never),
      );
      const temperament = temperamentFor(companion.name, config);
      const seeds = seedDrives({ temperament });
      console.log(
        `${companion.name} would start from (${drives.length ? 'already seeded; this is the rule' : 'not yet seeded; the first turn will write this'}):`,
      );
      for (const s of seeds)
        console.log(`  ${s.kind.padEnd(10)} want ${Math.round(s.strength)}`);
      if (!drives.length) return;
      console.log('');
    }

    console.log(`${companion.name} right now:`);
    for (const d of drives) console.log(line(d, now));

    const days = Number(arg('replay'));
    if (Number.isFinite(days) && days > 0) {
      const [conversation] = await db
        .select({ id: conversations.id })
        .from(conversations)
        .where(
          and(
            eq(conversations.userId, user.id),
            eq(conversations.companionId, companion.id),
          ),
        );
      if (!conversation) {
        console.log('\nno conversation to replay');
        return;
      }
      const theirs = await db
        .select({ at: messages.createdAt })
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, conversation.id),
            eq(messages.role, 'user'),
            gt(messages.createdAt, new Date(now.getTime() - days * DAY)),
          ),
        )
        .orderBy(asc(messages.createdAt))
        .then((rows) => rows.filter((m): m is { at: Date } => m.at !== null));
      console.log(
        `\nreplaying ${theirs.length} of your messages over ${days} days as quiet turns (company only; nothing written):`,
      );
      let company: Drive = {
        ...drives.find((d) => d.kind === 'be_with')!,
        satisfied: 50,
        satisfiedAt: theirs[0]?.at ?? now,
        paceMs: null,
        fed: 0,
        starved: 0,
      };
      let last: Date | null = null;
      let worst = 0;
      for (const { at } of theirs) {
        const before = acheOf(company, at);
        worst = Math.max(worst, before);
        const turn: TurnRead = {
          affection: 0,
          hostility: 0,
          bid: 'none',
          uptake: 'answers',
          sinceTheySpokeMs: last ? at.getTime() - last.getTime() : null,
          rival: 0,
          closeness: 0,
          space: false,
        };
        company = feedDrives([company], turn, at).drives[0];
        last = at;
        console.log(
          `  ${at.toISOString().slice(0, 16)}  gap ${
            turn.sinceTheySpokeMs === null
              ? '   -  '
              : `${(turn.sinceTheySpokeMs / HOUR).toFixed(1).padStart(5)}h`
          }  ache before ${String(Math.round(before)).padStart(3)} ${bandOf(before).padEnd(9)} pace ${
            company.paceMs === null
              ? '-'
              : `${(company.paceMs / HOUR).toFixed(1)}h`
          }`,
        );
      }
      console.log(
        `\nworst ache on arrival ${Math.round(worst)} (${bandOf(worst)}); right now ${Math.round(acheOf(company, now))} (${bandOf(acheOf(company, now))})`,
      );
    }
  } finally {
    await app.close();
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
