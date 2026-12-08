import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';
import { and, desc, eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import { companionInitiations, conversations, messages } from '../../db/schema';
import { seededRandom } from '../chat/texting';
import { asTimeZone } from '../common/untrusted';
import { DB_TOKEN } from '../database/database.tokens';
import { StoryDirectorService } from '../director/story-director.service';
import { EmotionService } from '../emotion/emotion.service';
import { estrangement } from '../emotion/estrangement';
import { temperamentFor } from '../emotion/temperament';
import { LifeNewsRow, untoldLifeChanges } from '../initiation/life-news';
import { MuteService } from '../mute/mute.service';
import { ScheduleService } from '../schedule/schedule.service';
import { GroupChatService } from './group-chat.service';
import {
  blockedFromNews,
  decideGroupNews,
  groupBlockedBy,
  groupFor,
  GroupNewsInput,
  newsGoesTo,
} from './group-news';
import { shuffled } from './groups';
import { GroupsRepository } from './groups.repository';

dayjs.extend(utc);
dayjs.extend(timezone);

interface Pair {
  userId: string;
  companionId: string;
  companionName: string;
  timezone: string;
}

@Injectable()
export class GroupNewsService {
  private readonly logger = new Logger(GroupNewsService.name);
  private running = false;

  roll: (seed: string) => () => number = seededRandom;

  clock: () => Date = () => new Date();

  constructor(
    @Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>,
    private groups: GroupsRepository,
    private groupChat: GroupChatService,
    private schedule: ScheduleService,
    private mute: MuteService,
    private emotion: EmotionService,
    private storyDirector: StoryDirectorService,
  ) {}

  @Cron('30 * * * *')
  async run(): Promise<void> {
    if (this.running) {
      this.logger.warn('Previous news sweep still running; skipping');
      return;
    }
    this.running = true;
    try {
      const sent = await this.sweep();
      if (sent > 0)
        this.logger.log(`Companions dropped news in groups: ${sent}`);
    } catch (err) {
      this.logger.error(`Group news sweep failed: ${String(err)}`);
    } finally {
      this.running = false;
    }
  }

  async sweep(now = this.clock()): Promise<number> {
    const pairs = await this.groups.pairsInGroups();
    let sent = 0;
    for (const pair of pairs) {
      try {
        if (await this.consider(pair, now)) sent += 1;
      } catch (err) {
        this.logger.error(
          `Group news failed for ${pair.userId}/${pair.companionId}: ${String(err)}`,
        );
      }
    }
    return sent;
  }

  private async consider(pair: Pair, now: Date): Promise<boolean> {
    const { userId, companionId } = pair;
    const [theirsHere, theirsInGroups] = await Promise.all([
      this.userLastDmAt(userId, companionId),
      this.groups.userLastTextWith(userId, companionId),
    ]);
    if (newsGoesTo(theirsHere, theirsInGroups) !== 'group') return false;

    const input = await this.gather(pair, now);
    const tick = dayjs(now).format('YYYY-MM-DD-HH');
    const decision = decideGroupNews(
      input,
      this.roll(`${userId}:${companionId}:news:${tick}`),
    );
    if (!decision) return false;

    const standings = await this.groups.standingsOf(userId, companionId, now);
    const chosen = groupFor(
      shuffled(standings, this.roll(`${userId}:${companionId}:where:${tick}`)),
    );
    if (!chosen) return false;

    return this.groupChat.news({
      userId,
      groupId: chosen.groupId,
      companionId,
      decision,
      expectedLastSeq: chosen.lastSeq,
      timezone: asTimeZone(pair.timezone) ?? undefined,

      stillAllowed: async () => {
        const then = this.clock();
        const again = await this.gather(pair, then);
        const why = blockedFromNews(again);
        if (why !== null) return why;
        const there = (
          await this.groups.standingsOf(userId, companionId, then)
        ).find((g) => g.groupId === chosen.groupId);
        if (!there) return 'no longer in the group';
        const whyThere = groupBlockedBy(there);
        if (whyThere !== null) return whyThere;
        const untold =
          decision.eventId !== null
            ? again.untold.some((e) => e.id === decision.eventId)
            : again.untoldLife.some(
                (c) => `life:${c.id}` === decision.dedupeKey,
              );
        return untold ? null : 'told already';
      },
    });
  }

  private async gather(pair: Pair, now: Date): Promise<GroupNewsInput> {
    const { userId, companionId, companionName } = pair;
    const [
      rest,
      muted,
      state,
      config,
      untold,
      lifeNews,
      lastDm,
      lastInitiation,
    ] = await Promise.all([
      this.schedule.restingNow(userId, companionId),
      this.mute.isMuted(userId, companionId).catch(() => true),
      this.emotion.settledState(userId, companionId),
      this.emotion.getConfig(userId, companionId),
      this.storyDirector.untoldEvents(userId, companionId),
      untoldLifeChanges(this.db, userId, companionId).catch(
        (): LifeNewsRow[] => [],
      ),
      this.lastDm(userId, companionId),
      this.lastInitiationAt(userId, companionId),
    ]);
    const zone = asTimeZone(pair.timezone) ?? 'UTC';
    const nowMs = now.getTime();
    return {
      companionIsResting: rest.resting,
      companionHour: rest.localHour,
      hourForThem: dayjs(now).tz(zone).hour(),
      muted,

      askedForSpaceMs: state.askedForSpaceAge ?? null,
      estrangement: estrangement(state).level,
      dmUnanswered: lastDm?.role === 'user',
      sinceDmMs: lastDm ? nowMs - lastDm.at.getTime() : null,
      sinceLastInitiationMs: lastInitiation
        ? nowMs - lastInitiation.getTime()
        : null,

      untold: untold
        .filter((e) => !e.craftId)
        .map((e) => ({
          id: e.id,
          activity: e.activity,
          emotionalWeight: e.emotionalWeight,
        })),
      untoldLife: lifeNews.map((c) => ({
        id: c.id,
        what: c.what,
        agoMs: nowMs - c.at.getTime(),
      })),
      temperament: temperamentFor(companionName, config),
      state: {
        energy: state.energy,
        warmth: state.warmth,
        guard: state.guard,
        inhibition: state.inhibition,
      },
    };
  }

  private async lastDm(
    userId: string,
    companionId: string,
  ): Promise<{ at: Date; role: string } | null> {
    const [row] = await this.db
      .select({ at: messages.createdAt, role: messages.role })
      .from(messages)
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .where(
        and(
          eq(conversations.userId, userId),
          eq(conversations.companionId, companionId),
        ),
      )
      .orderBy(desc(messages.seq))
      .limit(1);
    return row?.at ? { at: row.at, role: row.role } : null;
  }

  private async userLastDmAt(
    userId: string,
    companionId: string,
  ): Promise<Date | null> {
    const [row] = await this.db
      .select({ at: messages.createdAt })
      .from(messages)
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .where(
        and(
          eq(conversations.userId, userId),
          eq(conversations.companionId, companionId),
          eq(messages.role, 'user'),
        ),
      )
      .orderBy(desc(messages.seq))
      .limit(1);
    return row?.at ?? null;
  }

  private async lastInitiationAt(
    userId: string,
    companionId: string,
  ): Promise<Date | null> {
    const [row] = await this.db
      .select({ at: companionInitiations.createdAt })
      .from(companionInitiations)
      .where(
        and(
          eq(companionInitiations.userId, userId),
          eq(companionInitiations.companionId, companionId),
        ),
      )
      .orderBy(desc(companionInitiations.createdAt))
      .limit(1);
    return row?.at ?? null;
  }
}
