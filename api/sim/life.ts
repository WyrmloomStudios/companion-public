import 'dotenv/config';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { and, eq } from 'drizzle-orm';
import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';

import { db } from '../db';
import { companions, emotionalState, lifeArcs, users } from '../db/schema';
import { AppModule } from '../src/app.module';
import { ArcProposalGenerator } from '../src/director/generators/arc-proposal.generator';
import { ConcernOutcomeGenerator } from '../src/director/generators/concern-outcome.generator';
import { DailyEventGenerator } from '../src/director/generators/daily-event.generator';
import { ConcernGenerator } from '../src/concerns/concern.generator';
import { ConcernProgressGenerator } from '../src/concerns/concern.progress.generator';
import { ConcernsService } from '../src/concerns/concerns.service';
import { ScheduleService } from '../src/schedule/schedule.service';
import {
  LIFE_ARC_GAP_DAYS,
  mayStartLifeArc,
  rollsTonight,
} from '../src/director/life-arc';
import { currentAt, Life } from '../src/life/life';
import { LifeRepository } from '../src/life/life.repository';

const argv = process.argv.slice(2);
const arg = (name: string): string | undefined => {
  const eq = argv.find((a) => a.startsWith(`--${name}=`));
  if (eq) return eq.slice(name.length + 3);
  const at = argv.indexOf(`--${name}`);
  return at >= 0 && argv[at + 1] && !argv[at + 1].startsWith('--')
    ? argv[at + 1]
    : undefined;
};

dayjs.extend(utc);
dayjs.extend(timezone);

const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;
const green = (s: string) => `\x1b[32m${s}\x1b[0m`;
const red = (s: string) => `\x1b[31m${s}\x1b[0m`;

function printLife(label: string, life: Life) {
  console.log(`\n--- ${label} ---`);
  const now = currentAt(life, new Date());
  if (!now.length) console.log(dim('  (nothing recorded)'));
  now.forEach((f, i) => console.log(`  ${i + 1}. [${f.kind}] ${f.detail}`));
}

function printChanges(before: Life, after: Life) {
  const was = new Map(before.facts.map((f) => [f.id, f]));
  for (const f of after.facts) {
    if (!was.has(f.id)) console.log(green(`  + ${f.detail}`));
    else if (f.endedAt && !was.get(f.id)!.endedAt)
      console.log(red(`  - (${f.endReason}) ${f.detail}`));
  }
}

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error'],
  });

  Logger.overrideLogger(['error', 'warn', 'log', 'verbose']);

  const email = arg('user') ?? 'dev@example.com';
  const [user] = await db.select().from(users).where(eq(users.email, email));
  const roster = await db.select().from(companions);
  const wanted = arg('companion');
  const companion = wanted
    ? roster.find((c) => c.name.toLowerCase() === wanted.toLowerCase())
    : roster[0];
  if (!user || !companion) {
    console.log(`Need the user ${email} and a companion. Run db:seed.`);
    return app.close();
  }

  const lives = app.get(LifeRepository, { strict: false });
  const arcs = app.get(ArcProposalGenerator, { strict: false });
  const persona = companion.persona as { life?: string[] } | null;
  const start = await lives.ensureSeeded(
    user.id,
    companion.id,
    persona?.life ?? [],
  );
  console.log(`${companion.name} with ${email}`);
  printLife('her life', start);

  const [hasState] = await db
    .select({ userId: emotionalState.userId })
    .from(emotionalState)
    .where(
      and(
        eq(emotionalState.userId, user.id),
        eq(emotionalState.companionId, companion.id),
      ),
    );
  if (!hasState) {
    console.log(
      dim(
        "\n(no emotional state for this pair -- their own arcs still move, the relationship's are skipped. Chat once to create it.)",
      ),
    );
  }

  const withDays = !argv.includes('--no-days');
  const zone =
    (await app
      .get(ScheduleService, { strict: false })
      .timezoneOf(user.id, companion.id)
      .catch(() => null)) ?? 'UTC';
  const printConcerns = async (label: string) => {
    const live = await app
      .get(ConcernsService, { strict: false })
      .live(user.id, companion.id);
    console.log(`\n--- ${label} ---`);
    if (!live.length) console.log(dim('  (none)'));
    for (const c of live) console.log(`  [${c.status}] ${c.description}`);
  };
  if (withDays) await printConcerns('what they are trying to do');

  const nights = Number(arg('nights') ?? 0);
  const rounds = nights > 0 ? nights : 1;

  const started = Date.now();
  for (let night = 1; night <= rounds; night++) {
    const now = new Date(started + (night - 1) * 24 * 60 * 60 * 1000);
    if (nights > 0) {
      console.log(
        `\n=== night ${night} (${now.toISOString().slice(0, 10)}) ===`,
      );
    }
    const before = await lives.load(user.id, companion.id);

    const own = await db
      .select({ status: lifeArcs.status, startedAt: lifeArcs.startedAt })
      .from(lifeArcs)
      .where(
        and(
          eq(lifeArcs.userId, user.id),
          eq(lifeArcs.companionId, companion.id),
          eq(lifeArcs.origin, 'life'),
        ),
      );
    const asked = nights > 0 ? rollsTonight(Math.random()) : true;
    if (!mayStartLifeArc(own, now)) {
      console.log(
        dim(
          `  not asked: one of their own arcs is under way, or one started in the last ${LIFE_ARC_GAP_DAYS} days`,
        ),
      );
    } else if (!asked) {
      console.log(dim('  the dice said not tonight'));
    } else {
      console.log(dim('  asking whether anything started...'));
      const title = await arcs.proposeLifeArc(user.id, companion.id, now);
      console.log(
        title ? green(`  started: "${title}"`) : dim('  nothing started'),
      );
    }

    const pair = { userId: user.id, companionId: companion.id };
    const active = await arcs.getActiveArcs(user.id, companion.id);

    if (withDays) {
      const date = dayjs(now).tz(zone).format('YYYY-MM-DD');
      const day = await app
        .get(DailyEventGenerator, { strict: false })
        .generateAndStore(user.id, companion.id, zone, date, active)
        .catch((err: unknown) => {
          console.log(red(`  her day failed: ${String(err)}`));
          return [];
        });
      for (const event of day) console.log(`  · ${event.activity}`);

      await app.get(ConcernProgressGenerator, { strict: false }).sweep(pair);
      await app.get(ConcernGenerator, { strict: false }).sweep(pair);
    }

    console.log(
      dim(
        `  evaluating ${active.length} arc(s): ${active.map((a) => `${a.title} (${a.status})`).join(', ') || 'none'}`,
      ),
    );

    await app.get(ConcernOutcomeGenerator, { strict: false }).sweep(pair);
    if (active.length) {
      await arcs.evaluateExistingArcs(user.id, companion.id, now);
    }

    const after = await lives.load(user.id, companion.id);
    if (after.version === before.version) console.log(dim('  her life held'));
    else printChanges(before, after);
  }

  printLife('her life now', await lives.load(user.id, companion.id));
  if (withDays) await printConcerns('what they are trying to do now');
  await app.close();
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
