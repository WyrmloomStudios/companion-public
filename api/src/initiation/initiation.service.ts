import { echoCount } from '../emotion/habituation';
import { estrangement } from '../emotion/estrangement';
import { HURT_RETENTION_MS } from '../emotion/remorse';
import { newsGoesTo } from '../groups/group-news';
import { initiationLock } from './initiation.lock';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { and, desc, eq, gte, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';

import * as schema from '../../db/schema';
import {
  companionInitiations,
  companions,
  conversations,
  dailyEventDisclosures,
  messages as messagesTable,
  users,
} from '../../db/schema';
import { DB_TOKEN } from '../database/database.tokens';
import { ChatGateway } from '../chat.gateway';
import { ExpectationsService } from '../expectations/expectations.service';
import { PushService } from '../push/push.service';
import { ChatHandlerService, UnsolicitedContext } from '../chat/chat.service';
import { currentAt, LifeFact } from '../life/life';
import { LifeRepository } from '../life/life.repository';
import { PhotoService } from '../images/photo.service';
import { UNPROMPTED_CAMERA, lightAtHour } from '../images/daylight';
import { FaceState } from '../images/expression';
import { TakenPhoto } from '../chat/photo-context';
import { looksNow, toAppearance, toLora } from '../companions/appearance';
import { resolvePublicAssetUrl } from '../companions/companions.service';
import {
  MESSAGE_ORDER_LOCK,
  MessageRepository,
} from '../database/message.repository';
import { EmotionService } from '../emotion/emotion.service';
import { LlmService } from '../llm/llm.service';
import { PromptService } from '../prompt/prompt.service';
import { MuteService } from '../mute/mute.service';
import { WantsService } from '../wants/wants.service';
import { FoundRepository, linkAttachment } from '../found/found.repository';
import { MessageAttachment } from '../database/message.repository';
import { GroupsRepository } from '../groups/groups.repository';
import { ScheduleService } from '../schedule/schedule.service';
import { blockNow } from '../schedule/schedule.time';
import { StoryDirectorService } from '../director/story-director.service';
import { temperamentFor } from '../emotion/temperament';
import { repairable } from '../fights/fights';
import { FightsRepository } from '../fights/fights.repository';
import { buildInitiationBlock } from '../prompt/prompt.blocks';
import { applyTexting, seededRandom, textingStyleFor } from '../chat/texting';
import { Initiation } from './initiation.decide';
import { LifeNewsRow, untoldLifeChanges } from './life-news';
import { splitIntoBurst } from '../chat/burst';
import { asTimeZone } from '../common/untrusted';
import {
  amendsDue,
  askingUrge,
  blockedBy,
  COOLDOWN_MS,
  decideInitiation,
  InitiationInput,
  UntoldEvent,
  UntoldLifeChange,
} from './initiation.decide';

dayjs.extend(utc);
dayjs.extend(timezone);

class LostTheRace extends Error {
  constructor() {
    super('the found thing was sent or dropped meanwhile');
  }
}

@Injectable()
export class InitiationService {
  private readonly logger = new Logger(InitiationService.name);

  private async stillNamed(
    ref: { userId: string; companionId: string; decision: Initiation },
    tx: Parameters<
      Parameters<NodePgDatabase<typeof schema>['transaction']>[0]
    >[0],
  ): Promise<boolean> {
    const naming = ref.decision.naming;
    if (!naming || !this.fights) return true;
    const pair = { userId: ref.userId, companionId: ref.companionId };
    const now = new Date();
    if (naming.hurtId) {
      const open = await this.fights.openHurt(pair, now, tx);
      if (open?.id !== naming.hurtId) return false;
    }
    if (naming.fightId) {
      const views = await this.fights.recent(
        pair,
        now,
        naming.grudgeDays ?? 7,
        tx,
      );
      if (repairable(views, now)?.id !== naming.fightId) return false;
    }
    return true;
  }

  private async namingFor(
    userId: string,
    companionId: string,
    hurtOpen: boolean,

    apologised: boolean,
    grudgeDays: number,
  ): Promise<{
    openHurt: { id: string; cause: string | null } | null;
    repairFight: { id: string; summary: string } | null;
  }> {
    const none = { openHurt: null, repairFight: null };
    if (!this.fights || (!hurtOpen && !apologised)) return none;
    try {
      const pair = { userId, companionId };
      const now = new Date();
      const [hurt, views] = await Promise.all([
        hurtOpen ? this.fights.openHurt(pair, now) : Promise.resolve(null),
        apologised
          ? this.fights.recent(pair, now, grudgeDays)
          : Promise.resolve([]),
      ]);
      return {
        openHurt: hurt ? { id: hurt.id, cause: hurt.cause } : null,
        repairFight: repairable(views, now),
      };
    } catch {
      return none;
    }
  }

  constructor(
    @Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>,
    private chat: ChatHandlerService,
    private gateway: ChatGateway,
    private prompt: PromptService,
    private llm: LlmService,
    private emotion: EmotionService,
    private schedule: ScheduleService,
    private storyDirector: StoryDirectorService,
    private messageRepo: MessageRepository,
    private photos: PhotoService,
    private life: LifeRepository,
    private push: PushService,

    private expectations: ExpectationsService,
    private mute: MuteService,
    private wants: WantsService,
    private foundThings: FoundRepository,

    @Optional() private groups?: GroupsRepository,

    @Optional() private fights?: FightsRepository,
  ) {}

  async sweep(): Promise<number> {
    const pairs = await this.db
      .select({
        userId: conversations.userId,
        companionId: conversations.companionId,
        companionName: companions.name,
        worldId: companions.worldId,
        timezone: users.timezone,
      })
      .from(conversations)
      .innerJoin(companions, eq(companions.id, conversations.companionId))
      .innerJoin(users, eq(users.id, conversations.userId));

    let sent = 0;

    for (const pair of pairs) {
      try {
        if (await this.consider(pair)) sent += 1;
      } catch (err) {
        this.logger.error(
          `Initiation failed for ${pair.userId}/${pair.companionId}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }

    return sent;
  }

  private async gather(
    userId: string,
    companionId: string,
    companionName: string | null,
    userTimezone: string | null,
  ): Promise<InitiationInput | null> {
    const [
      rest,
      untold,
      lifeNews,
      lastMessage,
      lastInitiationAt,
      state,
      raisable,
      theySpokeAt,
      wanted,
      found,
    ] = await Promise.all([
      this.schedule.restingNow(userId, companionId),
      this.storyDirector.untoldEvents(userId, companionId),

      this.untoldLifeChanges(userId, companionId).catch(
        (): LifeNewsRow[] => [],
      ),
      this.lastMessage(userId, companionId),
      this.lastInitiationAt(userId, companionId),

      this.emotion.settledState(userId, companionId),

      this.expectations
        .toRaise(userId, companionId, new Date())
        .catch(() => null),
      this.lastTheirsAt(userId, companionId),

      this.wants.forInitiation(userId, companionId).catch(() => null),

      this.foundThings.kept(userId, companionId).catch(() => null),
    ]);

    if (lastMessage.at === null) return null;

    const theirsInGroups =
      (await this.groups
        ?.userLastTextWith(userId, companionId)
        .catch(() => null)) ?? null;
    const newsHere = newsGoesTo(theySpokeAt, theirsInGroups) === 'dm';

    const config = await this.emotion.getConfig(userId, companionId);
    const zone = asTimeZone(userTimezone) ?? 'UTC';
    const now = Date.now();

    const hurtMs = state.hurtAge ?? null;
    const hurtOpened = hurtMs === null ? null : new Date(now - hurtMs);

    return {
      companionIsResting: rest.resting,
      muted: await this.mute.isMuted(userId, companionId).catch(() => false),
      companionHour: rest.localHour,
      hourForThem: dayjs().tz(zone).hour(),
      sinceLastMessageMs: now - lastMessage.at.getTime(),
      sinceLastInitiationMs:
        lastInitiationAt === null ? null : now - lastInitiationAt.getTime(),

      askedForSpaceMs: state.askedForSpaceAge ?? null,
      theirMessageUnanswered: lastMessage.theirs,

      todayForCompanion: dayjs()
        .tz(rest.homeTimezone ?? zone)
        .format('YYYY-MM-DD'),

      theyApologised: echoCount(state.recentBids ?? [], 'apology') > 0.1,
      estrangement: estrangement(state).level,
      untold: (newsHere ? untold : []).map(
        (event): UntoldEvent => ({
          id: event.id,
          activity: event.activity,
          emotionalWeight: event.emotionalWeight,
        }),
      ),

      untoldLife: (newsHere ? lifeNews : []).map(
        (change): UntoldLifeChange => ({
          id: change.id,
          what: change.what,
          agoMs: now - change.at.getTime(),
        }),
      ),

      raisable: raisable ?? undefined,
      wanted: wanted
        ? {
            id: wanted.id,
            shape: wanted.shape,
            what: wanted.what,
            because: wanted.because,
            romantic: wanted.romantic,
            deadlineHint: wanted.deadlineHint,
          }
        : undefined,
      found: found
        ? {
            id: found.id,
            url: found.url,
            title: found.title,
            host: found.host,
            provider: found.provider,
            why: found.why,
          }
        : undefined,
      closeness: state.closeness,
      hurtMs,
      sinceTheySpokeMs:
        theySpokeAt === null ? null : now - theySpokeAt.getTime(),

      amendsSent:
        hurtOpened === null
          ? false
          : await this.amendsSince(
              userId,
              companionId,
              new Date(now - HURT_RETENTION_MS),
            ),
      theySaidSinceHurt:
        hurtOpened === null
          ? 0
          : await this.theirsSince(userId, companionId, hurtOpened),
      ...(await this.namingFor(
        userId,
        companionId,
        hurtOpened !== null,
        echoCount(state.recentBids ?? [], 'apology') > 0.1,
        temperamentFor(companionName, config).grudgeDays,
      )),
      temperament: temperamentFor(companionName, config),
      state: {
        energy: state.energy,
        warmth: state.warmth,
        guard: state.guard,
        inhibition: state.inhibition,
      },
    };
  }

  private untoldLifeChanges(
    userId: string,
    companionId: string,
  ): Promise<LifeNewsRow[]> {
    return untoldLifeChanges(this.db, userId, companionId);
  }

  private async consider(pair: {
    userId: string;
    companionId: string;
    companionName: string | null;
    worldId?: string | null;
    timezone: string | null;
  }): Promise<boolean> {
    const { userId, companionId, companionName } = pair;

    const input = await this.gather(
      userId,
      companionId,
      companionName,
      pair.timezone,
    );
    if (!input) return false;

    const tick = dayjs().format('YYYY-MM-DD-HH');
    const decision = decideInitiation(
      input,
      seededRandom(`${userId}:${companionId}:${tick}`),
    );
    if (!decision) return false;

    const sent = await this.chat.runUnsolicited(
      userId,
      companionId,
      (context) => this.send(pair, decision, context),
    );

    return sent === true;
  }

  private async send(
    pair: {
      userId: string;
      companionId: string;
      companionName: string | null;
      worldId?: string | null;
      timezone: string | null;
    },
    decision: Initiation,
    context: UnsolicitedContext,
  ): Promise<boolean> {
    const { userId, companionId, companionName } = pair;

    const fresh = await this.gather(
      userId,
      companionId,
      companionName,
      pair.timezone,
    );
    if (!fresh) return false;
    if (
      decision.raising &&
      (!fresh.raisable ||
        fresh.raisable.expectationId !== decision.raising.expectationId ||
        fresh.raisable.episode !== decision.raising.episode)
    )
      return false;

    if (decision.reason === 'amends' && !amendsDue(fresh)) return false;

    if (
      decision.naming?.hurtId &&
      fresh.openHurt?.id !== decision.naming.hurtId
    )
      return false;
    if (
      decision.naming?.fightId &&
      fresh.repairFight?.id !== decision.naming.fightId
    )
      return false;

    if (
      decision.wanting &&
      (!fresh.wanted ||
        fresh.wanted.id !== decision.wanting.id ||
        askingUrge(fresh) === 0)
    )
      return false;

    if (
      decision.sharing &&
      (!fresh.found || fresh.found.id !== decision.sharing.id)
    )
      return false;

    const blocked = blockedBy(fresh);
    if (blocked !== null) {
      this.logger.debug(
        `Dropping initiation for ${userId}/${companionId}: ${blocked}`,
      );
      return false;
    }

    const conversationId = await this.conversationId(userId, companionId);
    if (!conversationId) return false;

    const caughtUp = await this.messageRepo.markRead(conversationId);
    const at = new Date().toISOString();
    for (const seq of caughtUp) {
      this.gateway.sendToPair(userId, companionId, 'message:receipt', {
        seq,
        state: 'read',
        at,
      });
    }

    const state = await this.emotion.settledState(userId, companionId);
    const { prompt: systemPrompt } = await this.prompt.assemble(
      userId,
      state,
      [],
      companionId,
      asTimeZone(pair.timezone) ?? 'UTC',

      pair.worldId ?? null,
      'none',

      true,
    );

    const taken = decision.photo
      ? await this.photograph(
          pair,
          decision.photo,
          state.closeness,

          state,
          fresh.companionHour,
        )
      : null;

    const foundRow = decision.sharing
      ? await this.foundThings.kept(userId, companionId)
      : null;
    if (decision.sharing && foundRow?.id !== decision.sharing.id) return false;
    const attachment: MessageAttachment | null = taken
      ? this.photoAttachment(taken)
      : foundRow
        ? linkAttachment(foundRow)
        : null;

    const why = buildInitiationBlock(
      decision.because,
      fresh.sinceLastMessageMs,
      decision.reason,
      taken !== null,
      decision.sharing
        ? { title: decision.sharing.title, why: decision.sharing.why }
        : null,
      decision.naming ?? null,
    );

    const text = await this.llm.chat(
      systemPrompt,
      [
        ...context.recent.map((message) => ({
          role: message.role,
          content: message.content,
        })),

        { role: 'system', content: why },
      ],

      { max_tokens: 2600 },
    );

    if (!text?.trim()) {
      this.logger.warn(
        `Initiation for ${userId}/${companionId} produced no text, dropping`,
      );
      return false;
    }

    const style = textingStyleFor(companionName);
    const typing = {
      energy: state.energy,
      intensity: state.intensity,

      drowsiness: 0,
      seriousness: 0,
    };

    const burst = splitIntoBurst(
      text.trim(),
      style,
      typing,
      seededRandom(`${conversationId}:${decision.dedupeKey}:burst`),
    ).map((message, index) => ({
      ...message,
      text: applyTexting(
        message.text,
        style,
        typing,
        seededRandom(`${conversationId}:${decision.dedupeKey}:${index}`),
      ),
    }));

    const committed = await this.commit(
      { userId, companionId, conversationId, decision },
      burst.map((m) => m.text),
      attachment,
    );

    if (!committed) return false;

    context.record(
      burst.map((message, index) => ({
        role: 'assistant',
        content: message.text,
        timestamp: new Date(),
        seq: committed[index],
        attachments: index === 0 && attachment ? [attachment] : undefined,
      })),
    );

    await this.deliver(userId, companionId, burst, committed, attachment);
    return true;
  }

  private async photograph(
    pair: { userId: string; companionId: string },
    what: string,
    closeness: number,

    feeling: FaceState,
    companionHour: number,
  ): Promise<TakenPhoto | null> {
    if (!this.photos.available) return null;

    const { userId, companionId } = pair;

    try {
      const [companion] = await this.db
        .select()
        .from(companions)
        .where(eq(companions.id, companionId))
        .limit(1);
      if (!companion) return null;

      const [facts, lately, now] = await Promise.all([
        this.life
          .load(userId, companionId)
          .then((l) => currentAt(l, new Date()))

          .catch(() => [] as LifeFact[]),
        this.storyDirector
          .untoldEvents(userId, companionId)
          .then((events) => events.map((e) => e.activity))
          .catch(() => [] as string[]),

        this.schedule
          .getScheduleState(userId, companionId)
          .then((state) => blockNow(state.current))
          .catch(() => null),
      ]);
      const current = looksNow(facts);
      const life = facts.map((fact) => fact.detail);

      const result = await this.photos.take({
        userId,
        companionId,
        conversationId: null,
        what,
        subject: 'scene',

        fit: 'dressed',

        light: lightAtHour(companionHour),
        camera: UNPROMPTED_CAMERA,

        companionHour,
        feeling,

        theyAsked: false,
        where: { doing: lately, life, now },
        appearance: toAppearance(companion.appearance),
        lora: toLora(companion.lora),
        current,
        gender: companion.gender,
        closeness,
      });

      if (!result.photo) {
        this.logger.debug(
          `No photo with ${userId}/${companionId}'s initiation about "${what}"`,
        );
      }

      return result.photo ?? null;
    } catch (err) {
      this.logger.warn(
        `Photo for ${userId}/${companionId}'s initiation failed, sending words only: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return null;
    }
  }

  private async commit(
    ref: {
      userId: string;
      companionId: string;
      conversationId: string;
      decision: Initiation;
    },
    texts: string[],
    attachment: MessageAttachment | null,
  ): Promise<number[] | null> {
    try {
      return await this.db.transaction(async (tx) => {
        await tx.execute(
          sql`select pg_advisory_xact_lock(${MESSAGE_ORDER_LOCK}, hashtext(${ref.conversationId}))`,
        );

        await tx.execute(initiationLock(ref.userId, ref.companionId));
        const [recent] = await tx
          .select({ createdAt: companionInitiations.createdAt })
          .from(companionInitiations)
          .where(
            and(
              eq(companionInitiations.userId, ref.userId),
              eq(companionInitiations.companionId, ref.companionId),
            ),
          )
          .orderBy(desc(companionInitiations.createdAt))
          .limit(1);
        if (recent && Date.now() - recent.createdAt.getTime() < COOLDOWN_MS) {
          return null;
        }

        if (ref.decision.raising || ref.decision.wanting) {
          await tx
            .select({ id: conversations.id })
            .from(conversations)
            .where(eq(conversations.id, ref.conversationId))
            .for('update');
        }

        if (
          ref.decision.raising &&
          !(await this.expectations.canRaise(ref.decision.raising, tx))
        )
          return null;

        if (
          ref.decision.wanting &&
          !(await this.wants.claimForAsking(ref.decision.wanting.id, tx))
        )
          return null;

        if (ref.decision.naming && !(await this.stillNamed(ref, tx)))
          return null;

        const inserted = await tx
          .insert(messagesTable)
          .values(
            texts.map((content, index) => ({
              conversationId: ref.conversationId,
              role: 'assistant',
              content,

              attachments: index === 0 && attachment ? [attachment] : undefined,
            })),
          )
          .returning({ id: messagesTable.id, seq: messagesTable.seq });

        if (
          ref.decision.sharing &&
          inserted[0] &&
          !(await this.foundThings.markShared(
            ref.decision.sharing.id,
            inserted[0].id,
            new Date(),
            tx,
          ))
        )
          throw new LostTheRace();

        await tx.insert(companionInitiations).values({
          userId: ref.userId,
          companionId: ref.companionId,
          reason: ref.decision.reason,

          sourceEventId: ref.decision.eventId,
          dedupeKey: ref.decision.dedupeKey,
          messageId: inserted[0]?.id ?? null,
        });

        if (ref.decision.raising && inserted[0]) {
          await this.expectations.raised(
            ref.decision.raising,
            inserted[0].id,
            new Date(),
            tx,
          );
        }

        if (ref.decision.eventId !== null) {
          await tx
            .insert(dailyEventDisclosures)
            .values({ eventId: ref.decision.eventId, userId: ref.userId })
            .onConflictDoNothing();
        }

        const seqs = inserted.map((row) => row.seq);

        this.kickExpectations(ref.conversationId);

        return seqs;
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);

      if (err instanceof LostTheRace) return null;

      if (message.includes('companion_initiations_dedupe_unique')) {
        this.logger.debug(
          `Already reached out about ${ref.decision.dedupeKey} for ${ref.userId}`,
        );
        return null;
      }

      throw err;
    }
  }

  private kickExpectations(conversationId: string): void {
    try {
      void this.expectations.drain(conversationId).catch((error) => {
        this.logger.warn(
          `Could not read ${conversationId} for expectations: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      });
    } catch (error) {
      this.logger.warn(
        `Could not start reading ${conversationId} for expectations: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  private async deliver(
    userId: string,
    companionId: string,
    burst: { text: string; typingMs: number }[],
    seqs: number[],
    attachment: MessageAttachment | null = null,
  ): Promise<void> {
    const watching = this.gateway.isPairConnected(userId, companionId);

    for (const [index, message] of burst.entries()) {
      if (watching && message.typingMs > 0) {
        this.gateway.sendToPair(
          userId,
          companionId,
          'companion:activity',
          { state: 'composing' },
          true,
        );
        await new Promise((resolve) =>
          setTimeout(resolve, message.typingMs).unref(),
        );
      }

      this.gateway.sendToPair(
        userId,
        companionId,
        'response:chunk',
        {
          content: message.text,
          seq: seqs[index],
          ...(index === 0 && attachment ? { attachments: [attachment] } : {}),
        },
        true,
      );
    }

    this.gateway.sendToPair(
      userId,
      companionId,
      'response:end',
      { timestamp: new Date().toISOString() },
      true,
    );

    void this.push.notifyAway(userId, companionId, {
      messages: burst.map((message) => message.text),
      photo: attachment?.isImage === true,
    });
  }

  private photoAttachment(photo: TakenPhoto): MessageAttachment {
    return {
      url: resolvePublicAssetUrl(photo.path),
      name: photo.path.split('/').pop() ?? 'photo.png',
      size: photo.bytes,
      isImage: true,
      isVideo: false,
    };
  }

  private async conversationId(
    userId: string,
    companionId: string,
  ): Promise<string | null> {
    const [row] = await this.db
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(
          eq(conversations.userId, userId),
          eq(conversations.companionId, companionId),
        ),
      )
      .limit(1);

    return row?.id ?? null;
  }

  private async lastMessage(
    userId: string,
    companionId: string,
  ): Promise<{ at: Date | null; theirs: boolean }> {
    const conversationId = await this.conversationId(userId, companionId);
    if (!conversationId) return { at: null, theirs: false };

    const [row] = await this.db
      .select({ createdAt: messagesTable.createdAt, role: messagesTable.role })
      .from(messagesTable)
      .where(eq(messagesTable.conversationId, conversationId))
      .orderBy(desc(messagesTable.seq))
      .limit(1);

    const inGroup = await this.groups
      ?.lastActivityWith(userId, companionId)
      .catch(() => null);
    if (row?.createdAt && inGroup && inGroup > row.createdAt) {
      return { at: inGroup, theirs: false };
    }

    return { at: row?.createdAt ?? null, theirs: row?.role === 'user' };
  }

  private async lastTheirsAt(
    userId: string,
    companionId: string,
  ): Promise<Date | null> {
    const conversationId = await this.conversationId(userId, companionId);
    if (!conversationId) return null;

    const [row] = await this.db
      .select({ createdAt: messagesTable.createdAt })
      .from(messagesTable)
      .where(
        and(
          eq(messagesTable.conversationId, conversationId),
          eq(messagesTable.role, 'user'),
        ),
      )
      .orderBy(desc(messagesTable.seq))
      .limit(1);

    return row?.createdAt ?? null;
  }

  private async theirsSince(
    userId: string,
    companionId: string,
    since: Date,
  ): Promise<number> {
    const conversationId = await this.conversationId(userId, companionId);
    if (!conversationId) return 0;

    const [row] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(messagesTable)
      .where(
        and(
          eq(messagesTable.conversationId, conversationId),
          eq(messagesTable.role, 'user'),
          gte(messagesTable.createdAt, since),
        ),
      );

    return row?.n ?? 0;
  }

  private async amendsSince(
    userId: string,
    companionId: string,
    since: Date,
  ): Promise<boolean> {
    const [row] = await this.db
      .select({ id: companionInitiations.id })
      .from(companionInitiations)
      .where(
        and(
          eq(companionInitiations.userId, userId),
          eq(companionInitiations.companionId, companionId),
          eq(companionInitiations.reason, 'amends'),
          gte(companionInitiations.createdAt, since),
        ),
      )
      .limit(1);

    return row !== undefined;
  }

  private async lastInitiationAt(
    userId: string,
    companionId: string,
  ): Promise<Date | null> {
    const [row] = await this.db
      .select({ createdAt: companionInitiations.createdAt })
      .from(companionInitiations)
      .where(
        and(
          eq(companionInitiations.userId, userId),
          eq(companionInitiations.companionId, companionId),
        ),
      )
      .orderBy(desc(companionInitiations.createdAt))
      .limit(1);

    return row?.createdAt ?? null;
  }
}
