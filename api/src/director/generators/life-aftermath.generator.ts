import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../../db/schema';
import {
  appointmentConstraints,
  companionConcerns,
  companions,
  scheduleProfiles,
  scheduleTimeBlocks,
  shiftConstraints,
} from '../../../db/schema';
import { extractJson } from '../../common/untrusted';
import { circumstancesOf } from '../../companions/companion-persona';
import {
  buildConcernPrompt,
  toGeneratedConcern,
} from '../../concerns/concern.generate';
import { ConcernsService } from '../../concerns/concerns.service';
import { DB_TOKEN } from '../../database/database.tokens';
import { currentAt } from '../../life/life';
import { LifeRepository } from '../../life/life.repository';
import { LlmService } from '../../llm/llm.service';
import { ScheduleService } from '../../schedule/schedule.service';
import { lockWeek } from './weekly-schedule.generator';
import {
  buildAftermathPrompt,
  StoredBlock,
  toAftermath,
  WeekLine,
  weekLines,
} from '../life-aftermath';

const CONCERN_CEILING = 4;
const LIVE = ['open', 'progressing', 'blocked'] as const;

const DYNAMIC_ACTIVITY = {
  shifts: 'Work shift',
  appointments: 'Private training client',
} as const;

export interface ChangeSummary {
  reason: string;
  ended: string[];
  started: string[];
}

@Injectable()
export class LifeAftermathGenerator {
  private readonly logger = new Logger(LifeAftermathGenerator.name);

  constructor(
    @Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>,
    private llm: LlmService,
    private schedule: ScheduleService,
    private concerns: ConcernsService,
    private life: LifeRepository,
  ) {}

  async follow(
    userId: string,
    companionId: string,
    change: ChangeSummary,
  ): Promise<void> {
    const [companion] = await this.db
      .select()
      .from(companions)
      .where(eq(companions.id, companionId))
      .limit(1);
    if (!companion) return;

    const [profile] = await this.db
      .select({ id: scheduleProfiles.id })
      .from(scheduleProfiles)
      .where(
        and(
          eq(scheduleProfiles.userId, userId),
          eq(scheduleProfiles.companionId, companionId),
        ),
      )
      .limit(1);

    const week = profile ? await this.weekOf(profile.id) : [];

    const live = await this.db
      .select({
        id: companionConcerns.id,
        description: companionConcerns.description,
      })
      .from(companionConcerns)
      .where(
        and(
          eq(companionConcerns.userId, userId),
          eq(companionConcerns.companionId, companionId),
          inArray(companionConcerns.status, [...LIVE]),
        ),
      );

    const raw = await this.llm.chat(
      '',
      [
        {
          role: 'user',
          content: buildAftermathPrompt({
            name: companion.name,
            ...change,
            week,
            concerns: live.map((c) => c.description),
          }),
        },
      ],
      {
        temperature: 0.3,
        max_tokens: 3000,
        profile: 'appraisal' as const,
        structured: true,
      },
    );

    const aftermath = toAftermath(
      extractJson(raw, 'object'),
      week.length,
      live.length,
      companion.name,
    );

    if (aftermath && profile) {
      await this.applyWeek(profile.id, week, aftermath);
      if (aftermath.weekStops.length || aftermath.weekStarts.length) {
        await this.schedule.forget(userId, companionId).catch(() => undefined);
        this.logger.log(
          `${companion.name}: week follows a life change -- ` +
            `${aftermath.weekStops.length} stopped, ${aftermath.weekStarts.length} started`,
        );
      }
    }

    const moot = new Set<string>();
    for (const m of aftermath?.concernsMoot ?? []) {
      const concern = live[m.index - 1];
      moot.add(concern.id);
      await this.concerns.recordEvent(
        concern.id,
        'setback',
        m.why ?? 'that stopped making sense after what changed',
        'abandoned',
      );
      this.logger.log(
        `${companion.name} let go of "${concern.description}" after a life change`,
      );
    }

    const remaining = live.filter((c) => !moot.has(c.id));
    await this.concernFrom(change, companion, userId, remaining);
  }

  private async weekOf(profileId: string): Promise<WeekLine[]> {
    const [blocks, [shift], [appointments]] = await Promise.all([
      this.db
        .select({
          id: scheduleTimeBlocks.id,
          dayOfWeek: scheduleTimeBlocks.dayOfWeek,
          startTime: scheduleTimeBlocks.startTime,
          endTime: scheduleTimeBlocks.endTime,
          activity: scheduleTimeBlocks.activity,
          isDynamic: scheduleTimeBlocks.isDynamic,
        })
        .from(scheduleTimeBlocks)
        .where(eq(scheduleTimeBlocks.profileId, profileId)),
      this.db
        .select()
        .from(shiftConstraints)
        .where(eq(shiftConstraints.profileId, profileId))
        .limit(1),
      this.db
        .select()
        .from(appointmentConstraints)
        .where(eq(appointmentConstraints.profileId, profileId))
        .limit(1),
    ]);
    return weekLines(
      blocks as StoredBlock[],
      shift ?? null,
      appointments ?? null,
    );
  }

  private async applyWeek(
    profileId: string,
    week: readonly WeekLine[],
    aftermath: {
      weekStops: number[];
      weekStarts: {
        activity: string;
        days: string[];
        start: string;
        end: string;
      }[];
    },
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      await lockWeek(tx, profileId);
      for (const index of aftermath.weekStops) {
        const line = week[index - 1];
        if (line.kind === 'blocks') {
          await tx
            .delete(scheduleTimeBlocks)
            .where(inArray(scheduleTimeBlocks.id, line.ids));
          continue;
        }

        const table =
          line.kind === 'shifts' ? shiftConstraints : appointmentConstraints;
        await tx.delete(table).where(eq(table.id, line.id));
        await tx
          .delete(scheduleTimeBlocks)
          .where(
            and(
              eq(scheduleTimeBlocks.profileId, profileId),
              eq(scheduleTimeBlocks.isDynamic, true),
              eq(scheduleTimeBlocks.activity, DYNAMIC_ACTIVITY[line.kind]),
            ),
          );
      }

      const rows = aftermath.weekStarts.flatMap((b) =>
        b.days.map((day) => ({
          profileId,
          dayOfWeek: day as StoredBlock['dayOfWeek'],
          startTime: b.start,
          endTime: b.end,
          activity: b.activity,
          energyLevel: 3,
          adherence: 0.9,
          isRecurring: true,

          isDynamic: false,
        })),
      );
      if (rows.length) await tx.insert(scheduleTimeBlocks).values(rows);
    });
  }

  private async concernFrom(
    change: ChangeSummary,
    companion: typeof companions.$inferSelect,
    userId: string,
    live: readonly { description: string }[],
  ): Promise<void> {
    if (live.length >= CONCERN_CEILING) return;

    const life = await this.life
      .load(userId, companion.id)
      .then((l) => currentAt(l, new Date()).map((f) => f.detail))
      .catch(() => undefined);

    const persona = circumstancesOf({
      name: companion.name,
      whoIs: companion.whoIs ?? '',
      persona: companion.persona ?? null,
      gender: companion.gender,
      pronouns: companion.pronouns,
      life,
    });

    const raw = await this.llm.chat(
      buildConcernPrompt({
        companionName: companion.name,
        persona: persona || 'an ordinary person with an ordinary life',
        existing: live.map((c) => c.description),
        recentEvents: [
          change.reason,
          ...change.ended.map((e) => `No longer: ${e}`),
        ],
      }),
      [],
      {
        max_tokens: 500,
        temperature: 0.7,
        profile: 'appraisal',
        structured: true,
      },
    );

    const proposal = toGeneratedConcern(
      extractJson(raw, 'object'),
      companion.name,
    );
    if (!proposal) return;

    await this.concerns.create({
      ...proposal,
      userId,
      companionId: companion.id,
    });
    this.logger.log(
      `${companion.name} now also wants, after a life change: ${proposal.description}`,
    );
  }
}
