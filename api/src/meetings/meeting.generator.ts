import { Inject, Injectable, Logger } from '@nestjs/common';
import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';
import { and, eq, inArray } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import {
  companions,
  dailyEvents,
  scheduleProfiles,
  scheduleTimeBlocks,
  users,
  worlds,
} from '../../db/schema';
import { DB_TOKEN } from '../database/database.tokens';
import { pronounsFor } from '../companions/companion-persona';
import { WeekSeeder } from '../director/week-seeder';
import { currentAt, Life } from '../life/life';
import { ownFacts } from '../life/own-life';
import { LifeRepository } from '../life/life.repository';
import { LlmService } from '../llm/llm.service';
import {
  blockAt,
  RESTING_ENERGY,
  ScheduleService,
} from '../schedule/schedule.service';
import { withoutDisplaced } from '../schedule/schedule.time';
import { WEEK_TEMPLATES } from '../schedule/week-templates';
import {
  buildCatchUpPrompt,
  inTouchChance,
  RECENT_STORIES,
  toCatchUpAnswer,
  Together,
} from './catch-up';
import { Claim, MeetingsRepository } from './meetings.repository';
import {
  Busy,
  busyFrom,
  buildLookPrompt,
  driftedRegard,
  HoursWindow,
  localDateIn,
  regardWords,
  whenMet,
  drawnWeek,
  fitsTheDays,
  hoursWindow,
  mentionsUser,
  numberRefs,
  Party,
  Ref,
  regardOf,
  Side,
  toLookAnswer,
  WorldText,
} from './meetings';

dayjs.extend(utc);
dayjs.extend(timezone);

const HOUR_MS = 60 * 60 * 1000;

type Block = typeof scheduleTimeBlocks.$inferSelect;

interface Loaded {
  side: Side;
  blocks: Block[];

  shown: Set<string>;
  life: Life | null;

  busy: Busy[];

  drawnFor: string | null;
}

export type Looked = 'met' | 'caught' | 'no' | 'none' | 'failed' | 'stale';

@Injectable()
export class MeetingGenerator {
  private readonly logger = new Logger(MeetingGenerator.name);

  drawn = (drawnFor: string | null, zone: string): [Date, Date] =>
    drawnWeek(drawnFor, zone);

  constructor(
    @Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>,
    private meetings: MeetingsRepository,
    private llm: LlmService,
    private life: LifeRepository,

    private schedule: ScheduleService,

    private weeks: WeekSeeder,
  ) {}

  async sweep(
    now = new Date(),
    random: () => number = Math.random,
  ): Promise<Record<Looked, number>> {
    const tally: Record<Looked, number> = {
      met: 0,
      caught: 0,
      no: 0,
      none: 0,
      failed: 0,
      stale: 0,
    };
    for (const userId of await this.meetings.usersToLook(now)) {
      const result = await this.lookFor(userId, now, random).catch(
        (err: unknown): Looked => {
          this.logger.warn(
            `Look failed for ${userId}: ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
          return 'failed';
        },
      );
      tally[result] += 1;
    }
    return tally;
  }

  async lookFor(
    userId: string,
    now = new Date(),
    random: () => number = Math.random,
  ): Promise<Looked> {
    await this.place(userId, now);
    const claim = await this.meetings.claim(userId, now, random);
    if (!claim) return 'none';

    const userNames = await this.namesOf(claim.userId);
    const loaded = await this.load(claim, now, userNames);
    if (!loaded) return 'failed';
    const { world, a, b } = loaded;
    const window = hoursWindow(
      [
        {
          began: claim.first.began,
          zone: a.side.timezone,
          drawn: this.drawn(a.drawnFor, a.side.timezone),
        },
        {
          began: claim.second.began,
          zone: b.side.timezone,
          drawn: this.drawn(b.drawnFor, b.side.timezone),
        },
      ],
      now,
    );

    if (!window) return 'none';
    if (claim.kind === 'catch_up') {
      return this.catchUp(claim, loaded, window, userNames, now, random);
    }
    const numbers = claim.linked
      ? numberRefs(
          await this.meetings.numbersBetween(
            claim.userId,
            claim.first,
            claim.second,
          ),
        )
      : [];

    const raw = await this.llm
      .chat(
        '',
        [
          {
            role: 'user',
            content: buildLookPrompt(world, a.side, b.side, numbers, window),
          },
        ],
        {
          temperature: 0.7,
          max_tokens: 900,
          profile: 'appraisal',
          structured: true,
        },
      )
      .catch((err: unknown) => {
        this.logger.warn(
          `Look call failed for ${userId}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
        return '';
      });

    const answer = toLookAnswer(
      raw,
      a.side,
      b.side,
      userNames,
      numbers,
      window,
    );
    if (!answer) return 'failed';
    if (!answer.met) {
      await this.meetings.saidNo(claim, now);
      return 'no';
    }

    const happenedAt = new Date(now.getTime() - answer.hoursAgo * HOUR_MS);
    const held = await this.holds(
      claim,
      loaded,
      happenedAt,
      answer.grounds,
      userNames,
      now,
      true,
    );
    if (held) return held;

    const result = await this.meetings.commit(
      claim,
      {
        happenedAt,
        summary: answer.summary,
        first: {
          knowsAs: answer.a.knowsAs,
          take: answer.a.take,
          regard: regardOf(answer.a),
        },
        second: {
          knowsAs: answer.b.knowsAs,
          take: answer.b.take,
          regard: regardOf(answer.b),
        },

        swapNumbers: answer.byText || answer.swapped,
      },
      now,
    );
    if (result === 'met') {
      this.logger.log(
        `${claim.first.name} and ${claim.second.name} met in ${userId}'s world`,
      );
    }
    return result;
  }

  private async holds(
    claim: Claim,
    loaded: { a: Loaded; b: Loaded },
    happenedAt: Date,
    grounds: { a: Ref[]; b: Ref[] },
    userNames: readonly string[],
    now: Date,

    inPerson: boolean,
  ): Promise<Looked | null> {
    const { a, b } = loaded;

    if (inPerson) {
      for (const party of [claim.first, claim.second]) {
        const near = await this.meetings.storiesBetween(
          claim.userId,
          party.companionId,
          new Date(happenedAt.getTime() - 3 * HOUR_MS),
          new Date(happenedAt.getTime() + 3 * HOUR_MS),
        );
        if (near.length) return 'failed';
      }
    }

    for (const [party, side] of [
      [claim.first, a],
      [claim.second, b],
    ] as const) {
      if (
        (await this.drawnForOf(claim.userId, party.companionId)) !==
        side.drawnFor
      ) {
        return 'failed';
      }
    }
    if (!(await this.plausibleAt(happenedAt, claim, userNames))) {
      return 'failed';
    }

    for (const [side, cited] of [
      [a, grounds.a],
      [b, grounds.b],
    ] as const) {
      if (!fitsTheDays(happenedAt, side.busy, cited)) {
        this.logger.log(
          `${claim.first.name} and ${claim.second.name}: not kept, over ${side.side.name}'s day`,
        );
        return 'failed';
      }
    }
    if (!(await this.stillTrue(claim, grounds, happenedAt, now))) {
      return 'stale';
    }
    return null;
  }

  private async catchUp(
    claim: Claim,
    loaded: { world: WorldText; a: Loaded; b: Loaded },
    window: HoursWindow,
    userNames: readonly string[],
    now: Date,
    random: () => number,
  ): Promise<Looked> {
    const { world, a, b } = loaded;
    const [numbers, between] = await Promise.all([
      this.meetings
        .numbersBetween(claim.userId, claim.first, claim.second)
        .then(numberRefs),
      this.meetings.between(
        claim.userId,
        claim.first.companionId,
        claim.second.companionId,
        RECENT_STORIES,
      ),
    ]);
    const ab = between.regard.get(claim.first.companionId);
    const ba = between.regard.get(claim.second.companionId);

    if (!ab || !ba || !between.stories.length) return 'stale';

    const caughtUp = between.stories.some((s) => s.kind === 'caught_up');
    const lastOf = (r: NonNullable<typeof ab>) =>
      new Date(
        Math.max(
          r.lastContactAt.getTime(),
          between.groupContact?.getTime() ?? 0,
        ),
      );

    const closeness =
      (driftedRegard(ab.regard, lastOf(ab), now).closeness +
        driftedRegard(ba.regard, lastOf(ba), now).closeness) /
      2;
    if (random() >= inTouchChance(closeness)) {
      return (await this.meetings.saidNo(claim, now)) ? 'no' : 'stale';
    }
    const feels = (r: NonNullable<typeof ab>) => {
      const last = lastOf(r);
      return regardWords(driftedRegard(r.regard, last, now), {
        caughtUp,
        quietDays: Math.floor(
          (now.getTime() - last.getTime()) / (24 * HOUR_MS),
        ),
      });
    };

    const day = localDateIn(a.side.timezone);
    const together: Together = {
      stories: between.stories.map((s) => ({
        when: whenMet(s.happenedAt, now, day),
        medium: s.medium,
        summary: s.summary,
      })),
      aToB: { knowsAs: ab.knowsAs, feels: feels(ab) },
      bToA: { knowsAs: ba.knowsAs, feels: feels(ba) },
    };

    const raw = await this.llm
      .chat(
        '',
        [
          {
            role: 'user',
            content: buildCatchUpPrompt(
              world,
              a.side,
              b.side,
              together,
              numbers,
              window,
            ),
          },
        ],
        {
          temperature: 0.7,
          max_tokens: 900,
          profile: 'appraisal',
          structured: true,
        },
      )
      .catch((err: unknown) => {
        this.logger.warn(
          `Catch-up call failed for ${claim.userId}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
        return '';
      });

    const answer = toCatchUpAnswer(
      raw,
      a.side,
      b.side,
      userNames,
      numbers,
      window,
    );
    if (!answer) return 'failed';
    if (!answer.kept) {
      await this.meetings.saidNo(claim, now);
      return 'no';
    }

    const happenedAt = new Date(now.getTime() - answer.hoursAgo * HOUR_MS);
    const held = await this.holds(
      claim,
      loaded,
      happenedAt,
      answer.grounds,
      userNames,
      now,
      answer.medium === 'in_person',
    );
    if (held) return held;

    const result = await this.meetings.commitCatchUp(
      claim,
      {
        happenedAt,
        summary: answer.summary,
        medium: answer.medium,
        first: {
          knowsAs: answer.a.knowsAs,
          take: answer.a.take,
          change: answer.a,
        },
        second: {
          knowsAs: answer.b.knowsAs,
          take: answer.b.take,
          change: answer.b,
        },

        swapNumbers: answer.medium === 'text' || answer.swapped,
      },
      now,
    );
    if (result === 'met') {
      this.logger.log(
        `${claim.first.name} and ${claim.second.name} caught up in ${claim.userId}'s world`,
      );
      return 'caught';
    }
    return result;
  }

  private async place(userId: string, now: Date): Promise<void> {
    for (const s of await this.meetings.strangers(userId, now)) {
      try {
        if (
          !s.placed &&
          (await this.weeks.ensure(userId, s.companionId)) === 'no_template'
        ) {
          continue;
        }
        await this.life.ensureSeeded(userId, s.companionId, s.life);
      } catch (err) {
        this.logger.warn(
          `Could not place ${s.companionId} in ${userId}'s world: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }
  }

  private async load(
    claim: Claim,
    now: Date,
    userNames: readonly string[],
  ): Promise<{ world: WorldText; a: Loaded; b: Loaded } | null> {
    const people = await this.db
      .select()
      .from(companions)
      .where(
        inArray(companions.id, [
          claim.first.companionId,
          claim.second.companionId,
        ]),
      );
    const byId = new Map(people.map((p) => [p.id, p]));
    const first = byId.get(claim.first.companionId);
    const second = byId.get(claim.second.companionId);
    if (!first?.worldId || first.worldId !== second?.worldId) return null;

    const [world] = await this.db
      .select()
      .from(worlds)
      .where(eq(worlds.id, first.worldId))
      .limit(1);
    if (!world) return null;

    const [a, b] = await Promise.all([
      this.side(claim.userId, claim.first, first, now, userNames),
      this.side(claim.userId, claim.second, second, now, userNames),
    ]);
    if (!a || !b) return null;
    return {
      world: {
        name: world.name,
        description: world.description ?? '',
        rules: world.worldRules ?? '',
      },
      a,
      b,
    };
  }

  private async side(
    userId: string,
    active: Party,
    companion: typeof companions.$inferSelect,
    now: Date,
    userNames: readonly string[],
  ): Promise<Loaded | null> {
    const [clock, life] = await Promise.all([
      this.schedule.clockAt(userId, active.companionId, now),
      this.life.load(userId, active.companionId),
    ]);
    if (!clock) return null;
    const { blocks, trip } = clock;

    const facts: Ref[] = life.facts.length
      ? (await ownFacts(this.db, userId, active.companionId, life, now))
          .filter((f) => !mentionsUser(f.detail, userNames))
          .map((f, i) => ({ ref: `F${i + 1}`, line: f.detail, factId: f.id }))
      : (companion.persona?.life ?? []).map((line, i) => ({
          ref: `F${i + 1}`,
          line,
        }));

    const shown = new Set(
      blocks
        .filter((b) => !mentionsUser(b.activity, userNames))
        .map((b) => b.id),
    );

    const drawnFor = await this.drawnForOf(userId, active.companionId);
    const plan = planLines(
      blocks,
      shown,
      clock.timezone,
      now,
      this.drawn(drawnFor, clock.timezone),
    );

    const { days, busy } = await this.dayLines(
      userId,
      active.companionId,
      clock.homeTimezone,
      now,
      userNames,
    );

    return {
      side: {
        id: active.companionId,
        name: companion.name,
        identity:
          companion.persona?.identity ??
          companion.whoIs.split(/(?<=\.)\s/)[0].slice(0, 200),
        from: companion.persona?.origin.place ?? null,
        timezone: clock.timezone,

        zoneAuthored:
          trip !== null || Boolean(WEEK_TEMPLATES[companion.name]?.timezone),
        hasNumber: companion.phoneNumber !== null,
        away:
          trip && !mentionsUser(`${trip.place} ${trip.why}`, userNames)
            ? { place: trip.place, why: trip.why }
            : null,
        pronouns: pronounsFor(companion.gender, companion.pronouns),
        localNow: dayjs(now).tz(clock.timezone).format('dddd HH:mm'),
        facts,
        plan,
        days,
      },
      blocks,
      shown,
      life: life.facts.length ? life : null,
      busy,
      drawnFor,
    };
  }

  private async drawnForOf(
    userId: string,
    companionId: string,
  ): Promise<string | null> {
    const [row] = await this.db
      .select({ drawnFor: scheduleProfiles.drawnFor })
      .from(scheduleProfiles)
      .where(
        and(
          eq(scheduleProfiles.userId, userId),
          eq(scheduleProfiles.companionId, companionId),
        ),
      )
      .limit(1);
    return row?.drawnFor ?? null;
  }

  private async plausibleAt(
    happenedAt: Date,
    claim: Claim,
    userNames: readonly string[],
  ): Promise<boolean> {
    for (const party of [claim.first, claim.second]) {
      if (happenedAt.getTime() <= party.began.getTime()) {
        return false;
      }
      const clock = await this.schedule.clockAt(
        claim.userId,
        party.companionId,
        happenedAt,
      );

      if (!clock) continue;
      const covering = blockAt(
        clock.blocks,
        dayjs(happenedAt).tz(clock.timezone),
      );
      if (!covering) continue;
      if (covering.block.energyLevel <= RESTING_ENERGY) return false;
      if (mentionsUser(covering.block.activity, userNames)) return false;
    }
    return true;
  }

  private async namesOf(userId: string): Promise<string[]> {
    const [user] = await this.db
      .select({ displayName: users.displayName })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return user?.displayName ? [user.displayName] : [];
  }

  private async dayLines(
    userId: string,
    companionId: string,
    tz: string,
    now: Date,
    userNames: readonly string[],
  ): Promise<{ days: Ref[]; busy: Busy[] }> {
    const today = dayjs(now).tz(tz);
    const dates: Record<string, string> = {
      [today.subtract(1, 'day').format('YYYY-MM-DD')]: 'yesterday',
      [today.format('YYYY-MM-DD')]: 'today',
    };
    const before = today.subtract(2, 'day').format('YYYY-MM-DD');
    const rows = await this.db
      .select({
        date: dailyEvents.date,
        activity: dailyEvents.activity,
        from: dailyEvents.fromTime,
        until: dailyEvents.untilTime,
      })
      .from(dailyEvents)
      .where(
        and(
          eq(dailyEvents.userId, userId),
          eq(dailyEvents.companionId, companionId),
          inArray(dailyEvents.date, [...Object.keys(dates), before]),
        ),
      );
    const zones = new Map<string, string>();
    for (const date of new Set(rows.map((r) => String(r.date)))) {
      const clock = await this.schedule
        .clockAt(userId, companionId, dayjs.tz(`${date} 12:00`, tz).toDate())
        .catch(() => null);
      zones.set(date, clock?.timezone ?? tz);
    }
    const days: Ref[] = [];
    const busy: Busy[] = [];
    for (const r of [...rows].sort(
      (x, y) =>
        String(x.date).localeCompare(String(y.date)) ||
        (x.from ?? '').localeCompare(y.from ?? ''),
    )) {
      const date = String(r.date);
      const shown = date in dates && !mentionsUser(r.activity, userNames);
      const ref = shown ? `D${days.length + 1}` : undefined;
      if (ref) {
        const time = r.from
          ? r.until
            ? ` ${r.from}-${r.until}`
            : ` around ${r.from}`
          : '';
        days.push({ ref, line: `${dates[date]}${time}: ${r.activity}` });
      }
      if (r.from) {
        busy.push({
          ref,
          ...busyFrom(date, r.from, r.until, zones.get(date) ?? tz),
        });
      }
    }
    return { days, busy };
  }

  private async stillTrue(
    claim: Claim,
    grounds: { a: Ref[]; b: Ref[] },
    happenedAt: Date,
    now: Date,
  ): Promise<boolean> {
    for (const [party, cited] of [
      [claim.first, grounds.a],
      [claim.second, grounds.b],
    ] as const) {
      const ids = cited.flatMap((r) => (r.factId ? [r.factId] : []));
      if (!ids.length) continue;
      const life = await this.life.load(claim.userId, party.companionId);
      const then = new Set(currentAt(life, happenedAt).map((f) => f.id));
      const still = new Set(currentAt(life, now).map((f) => f.id));
      if (!ids.every((id) => then.has(id) && still.has(id))) return false;
    }
    return true;
  }
}

function planLines(
  blocks: readonly Block[],
  shown: Set<string>,
  tz: string,
  now: Date,
  drawn: [Date, Date],
): Ref[] {
  const today = dayjs(now).tz(tz);
  const inDrawn = (at: dayjs.Dayjs) => {
    const start = dayjs.tz(`${at.format('YYYY-MM-DD')} 00:00`, tz).valueOf();
    return start >= drawn[0].getTime() && start < drawn[1].getTime();
  };
  const days = [
    { label: 'yesterday', at: today.subtract(1, 'day') },
    { label: 'today', at: today },
  ].filter((d) => inDrawn(d.at));
  const week = withoutDisplaced(blocks);
  const lines: string[] = [];
  for (const { label, at } of days) {
    const weekday = at.format('dddd').toUpperCase();
    for (const b of week
      .filter((x) => x.isRecurring && x.dayOfWeek === weekday)
      .sort((x, y) => x.startTime.localeCompare(y.startTime))) {
      const what = shown.has(b.id) ? b.activity : 'busy';
      lines.push(
        `${label} (${at.format('dddd')}) ${b.startTime}-${b.endTime} ${what}`,
      );
    }
  }
  return lines.map((line, i) => ({ ref: `S${i + 1}`, line }));
}
