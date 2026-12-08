import { Appraisal } from '../appraisal/appraisal.types';
import { Injectable, Inject, Logger } from '@nestjs/common';
import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';
import { cueToday, viceToday } from '../director/daily-events';
import { PRESS_FADE_MS } from '../emotion/pressing';
import { cueHeldBack, cueLine } from '../vices/vices';
import { VicesRepository } from '../vices/vices.repository';
import { buildMakingBlock, craftOf, stanceFor } from '../making/making';
import { MakingRepository } from '../making/making.repository';
import { BetweenItem, buildBetweenBlock, coldNow } from '../between/between';
import { BetweenRepository } from '../between/between.repository';
import {
  buildGrudgeBlock,
  Grudge,
  GrudgeChange,
  heldNow,
  Incident,
  stungNow,
  withChange,
} from '../grudges/grudges';
import { GrudgesRepository } from '../grudges/grudges.repository';
import {
  ArgumentChange,
  buildFightBlock,
  FightView,
  stageOf,
  HurtChange,
  relevantOf,
  withTurn,
} from '../fights/fights';
import { FightsRepository } from '../fights/fights.repository';
import {
  Companion,
  CompanionsService,
} from 'src/companions/companions.service';
import { EmotionService, EmotionState } from '../emotion/emotion.service';
import { ScheduleService } from '../schedule/schedule.service';
import {
  LifeContext,
  StoryDirectorService,
} from '../director/story-director.service';
import { RelationshipService } from '../relationship/relationship.service';
import { ClaimsRepository } from '../memory/claims.repository';
import { currentAt } from '../life/life';
import { KnowledgeRepository } from '../knowledge/knowledge.repository';
import { buildSteerBlock, steerFor } from '../chat/steer';
import { configFromCompanion } from '../emotion/emotion.utils';
import { temperamentFor } from '../emotion/temperament';
import { buildWantsBlock } from '../wants/wants.narrate';
import { WantsService } from '../wants/wants.service';
import { renderWondering } from '../curiosity/curiosity';
import { CuriosityService } from '../curiosity/curiosity.service';
import { renderKnowledge } from '../knowledge/knowledge';
import { LifeRepository } from '../life/life.repository';
import { ConcernsService } from '../concerns/concerns.service';
import { worlds } from '../../db/schema';
import { intrusionOf } from '../emotion/intrusion';
import {
  ExpectationView,
  buildExpectationsBlock,
} from '../expectations/expectations.narrate';
import {
  ExpectationsService,
  Raisable,
} from '../expectations/expectations.service';
import { PeopleRepository } from '../people/people.repository';
import { KnownPerson, nameKey, peopleLines } from '../people/people';
import {
  buildMetBlock,
  localDateIn,
  Met,
  metLines,
} from '../meetings/meetings';
import { MeetingsRepository } from '../meetings/meetings.repository';
import { buildTripBlock, Trip } from '../trips/trips';
import { TripsRepository } from '../trips/trips.repository';
import { Body, buildBodyBlock, energyDrain } from '../body/body';
import { BodyService } from '../body/body.service';
import { buildNumbersBlock, Contact } from '../numbers/numbers';
import { NumbersRepository } from '../numbers/numbers.repository';
import { buildLatelyInGroups } from '../groups/groups';
import { GroupsRepository } from '../groups/groups.repository';
import { estrangement } from '../emotion/estrangement';
import {
  buildReflectionBlock,
  QUIET_IN_DISTRESS,
  reflectionToShow,
} from '../emotion/reflection';
import { buildSecretBlock, Secret, secretToTell } from '../companions/secrets';
import { DriveKind } from '../drives/drives';
import { buildDrivesBlock } from '../drives/drives.narrate';
import { DrivesRepository, ShownDrive } from '../drives/drives.repository';
import {
  buildArcBlock,
  buildAvailabilityBlock,
  buildConcernsBlock,
  buildWokenBlock,
  buildDailyEventsBlock,
  buildPeopleBlock,
  buildFewShotBlock,
  buildClaimsBlock,
  buildMemoryBlock,
  buildPersonaBlock,
  buildRelationshipBlock,
  buildResponseInstructionBlock,
  buildScheduleBlock,
  buildTimeBlock,
  buildWorldBlock,
} from './prompt.blocks';

export type { WorldDataRow } from './prompt.blocks';
import { eq } from 'drizzle-orm';
import { DB_TOKEN } from 'src/database/database.module';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';

const COMPANION_CACHE_TTL_MS = 5 * 60 * 1000;

interface CachedCompanion {
  companion: Companion;
  cachedAt: number;
}

dayjs.extend(utc);
dayjs.extend(timezone);

@Injectable()
export class PromptService {
  private readonly logger = new Logger(PromptService.name);

  constructor(
    private companionsService: CompanionsService,
    private emotion: EmotionService,
    private scheduleService: ScheduleService,
    private storyDirector: StoryDirectorService,
    private relationshipService: RelationshipService,
    private concerns: ConcernsService,
    private wants: WantsService,
    private claims: ClaimsRepository,
    private knowledge: KnowledgeRepository,
    private curiosity: CuriosityService,
    private life: LifeRepository,
    @Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>,

    private expectations: ExpectationsService,
    private people: PeopleRepository,

    private drives: DrivesRepository,

    private meetings: MeetingsRepository,

    private trips: TripsRepository,

    private numbers: NumbersRepository,

    private groups: GroupsRepository,

    private body?: BodyService,

    private between?: BetweenRepository,

    private grudgeStore?: GrudgesRepository,

    private fightStore?: FightsRepository,

    private vicesStore?: VicesRepository,

    private makingStore?: MakingRepository,
  ) {}

  private async grudgeHistory(
    userId: string,
    companionId: string,
    now: Date,
  ): Promise<{ incidents: Incident[]; complete: boolean }> {
    if (!this.grudgeStore) return { incidents: [], complete: true };
    try {
      return await this.grudgeStore.history(userId, companionId, now);
    } catch {
      return { incidents: [], complete: true };
    }
  }

  private async openHurtOf(
    userId: string,
    companionId: string,
    now: Date,
  ): Promise<{ id: string; sourceKey: string; fightId: string | null } | null> {
    if (!this.fightStore) return null;
    try {
      return await this.fightStore.openHurt({ userId, companionId }, now);
    } catch {
      return null;
    }
  }

  private async recentFights(
    userId: string,
    companionId: string,
    now: Date,
    grudgeDays: number,
  ): Promise<FightView[]> {
    if (!this.fightStore) return [];
    try {
      return await this.fightStore.recent(
        { userId, companionId },
        now,
        grudgeDays,
      );
    } catch {
      return [];
    }
  }

  private companionCache = new Map<string, CachedCompanion>();
  private worldCache = new Map<
    string,
    { world: typeof worlds.$inferSelect; cachedAt: number }
  >();

  private async heldGrudges(
    userId: string,
    companionId: string,
  ): Promise<Grudge[]> {
    if (!this.grudgeStore) return [];
    try {
      await this.expectations.repairLetDowns(userId, companionId);
    } catch {
      void 0;
    }
    try {
      return await this.grudgeStore.unsettled(userId, companionId);
    } catch {
      return [];
    }
  }

  async assemble(
    _userId: string,
    emotionState: EmotionState,
    memories: string[],
    companionId: string,
    timezone?: string,
    worldId?: string | null,

    ask: Appraisal['ask'] = 'none',

    opening = false,

    stale = false,

    raisedAlready?: (question: string) => boolean,

    turn: {
      sinceTheySpokeMs: number | null;
      distress: number;

      desire?: number;

      said?: string;

      grudge?: GrudgeChange | null;

      hurt?: HurtChange | null;

      argument?: ArgumentChange | null;
    } = {
      sinceTheySpokeMs: null,
      distress: 0,
    },

    group?: {
      privacy: 'realistic' | 'private';
      block: string;

      groupId?: string;

      userName?: string;
    },
  ): Promise<{
    prompt: string;
    offeredEventIds: string[];
    raisable?: Raisable | null;

    timing?: Record<string, number>;

    driveShown?: DriveKind | null;

    reflection?: 'shown' | 'kept' | null;

    secretShown?: Secret | null;

    grudgesShown?: string[];

    fightShown?: string | null;

    viceCue?: { date: string; viceId: string } | null;

    making?: { sessionId: string; tool: boolean; offer: boolean } | null;
  }> {
    const inGroup = group !== undefined;
    const keptPrivate = group?.privacy === 'private';

    const timing: Record<string, number> = {};
    const timed = <T>(name: string, read: Promise<T>): Promise<T> => {
      const started = Date.now();
      return read.finally(() => {
        timing[name] = Date.now() - started;
      });
    };

    const [
      companion,
      scheduleState,
      lifeContext,
      worldData,
      world,
      concerns,
      wanting,
      known,
      wondering,
      herTimezone,
      agreed,
      pairDrives,
      bodyNow,
      ours,
      heldStored,
    ] = await Promise.all([
      timed('companion', this.getCompanion(companionId)),
      timed(
        'schedule',
        this.scheduleService
          .getScheduleState(_userId, companionId)
          .catch(() => null),
      ),
      timed(
        'life context',
        this.storyDirector
          .getLifeContext(_userId, companionId)

          .catch((): LifeContext => ({ arcs: [], dailyEvents: [] })),
      ),
      timed(
        'relationship',
        worldId
          ? this.relationshipService
              .getWorldData(_userId, companionId, worldId)
              .catch(() => null)
          : Promise.resolve(null),
      ),
      timed(
        'world',
        worldId
          ? this.getWorld(worldId).catch(() => null)
          : Promise.resolve(null),
      ),

      timed(
        'concerns',
        this.concerns.forPrompt(_userId, companionId).catch(() => []),
      ),

      timed(
        'wants',
        this.wants
          .forPrompt(
            _userId,
            companionId,
            new Date(),

            emotionState.closeness,
          )
          .catch(() => ({
            want: null,
            heeded: { settled: 0, saidYes: 0, cameThrough: 0, agreed: 0 },
          })),
      ),

      timed(
        'knowledge',
        this.knowledge.forPrompt(_userId, companionId).catch(() => []),
      ),

      timed(
        'curiosity',
        this.curiosity.forPrompt(_userId, companionId).catch(() => null),
      ),

      timed(
        'timezone',
        this.scheduleService
          .timezoneOf(_userId, companionId)
          .catch((): string | null => null),
      ),

      timed(
        'expectations',
        this.expectations
          .forPrompt(_userId, companionId, new Date())
          .catch((): ExpectationView[] => []),
      ),

      timed(
        'drives',
        opening
          ? Promise.resolve<ShownDrive[]>([])
          : this.drives
              .load(_userId, companionId)
              .catch((): ShownDrive[] => []),
      ),

      timed(
        'body',
        this.body
          ? this.body.now(_userId, companionId).catch((): Body | null => null)
          : Promise.resolve<Body | null>(null),
      ),

      timed(
        'between',
        keptPrivate || !this.between
          ? Promise.resolve<BetweenItem[]>([])
          : this.between
              .forPair(_userId, companionId)
              .catch((): BetweenItem[] => []),
      ),

      timed(
        'grudges',
        group
          ? Promise.resolve<Grudge[]>([])
          : this.heldGrudges(_userId, companionId),
      ),
    ]);

    if (!companion) {
      throw new Error(`Companion not found: ${companionId}`);
    }

    const life = await timed(
      'life',
      this.life
        .ensureSeeded(_userId, companionId, companion.persona?.life ?? [])
        .catch(() => null),
    );

    const persona = buildPersonaBlock(
      companion,
      life ? currentAt(life, new Date()).map((f) => f.detail) : undefined,
    );
    const emotional = this.emotion.buildEmotionalBlock(emotionState);
    const behavioral = this.emotion.buildBehavioralBlock(
      emotionState,
      worldData,
      companion,
      group ? 'none' : ask,
      group ? 0 : (turn.desire ?? 0),
      Boolean(group),
    );
    const memory = buildMemoryBlock(memories);

    const claimsBlock = buildClaimsBlock(
      await timed(
        'claims',
        keptPrivate
          ? group?.groupId
            ? this.claims.forPromptInGroup(_userId, companionId, group.groupId)
            : Promise.resolve([])
          : this.claims.forPrompt(_userId, companionId),
      ),
    );

    const heldAt = new Date();
    const grudgeDays = temperamentFor(
      companion.name,
      configFromCompanion(companion),
    ).grudgeDays;
    const held = heldNow(
      withChange(heldStored, turn.grudge, heldAt),
      heldAt,
      grudgeDays,
    );

    const [fightViews, past] = group
      ? [[], { incidents: [], complete: true }]
      : await Promise.all([
          this.recentFights(_userId, companionId, heldAt, grudgeDays),
          this.grudgeHistory(_userId, companionId, heldAt),
        ]);
    const pastIncidents = past.incidents;
    const historyPartial = !past.complete;
    const history = turn.grudge?.open
      ? [
          ...pastIncidents,
          {
            id: `draft:${turn.grudge.open.sourceKey}`,
            kind: turn.grudge.open.kind,
            openedAt: heldAt,
          },
        ]
      : pastIncidents;
    const fightNow = group
      ? null
      : relevantOf(
          withTurn(
            fightViews,
            {
              grudgeOpen:
                turn.grudge?.open?.kind === 'cruel'
                  ? {
                      sourceKey: turn.grudge.open.sourceKey,
                      cause: turn.grudge.open.cause,
                    }
                  : null,
              grudgeSettle: turn.grudge?.settle?.id ?? null,
              hurt: turn.hurt ?? null,
              argument: turn.argument ?? null,

              openHurt: turn.hurt?.refresh
                ? await this.openHurtOf(_userId, companionId, heldAt)
                : undefined,
            },
            heldAt,
            estrangement(emotionState).level,
          ),
          heldAt,
        );
    const fightBlock = buildFightBlock(fightNow, {
      now: heldAt,
      distressed: turn.distress >= QUIET_IN_DISTRESS,
      zone: herTimezone ?? scheduleState?.timezone ?? timezone,
      quietOnly: opening,
      history,
      historyPartial,
    });
    const covered = new Set(fightBlock.text ? fightBlock.covers : []);
    const grudgeBlock = buildGrudgeBlock(
      held.filter((g) => !covered.has(g.id)),
      {
        now: heldAt,
        distressed: turn.distress >= QUIET_IN_DISTRESS,
        zone: herTimezone ?? scheduleState?.timezone ?? timezone,

        quietOnly: opening,
        history,
        historyPartial,
      },
    );
    const betweenOptions = {
      now: new Date(),
      cold:
        coldNow(emotionState, estrangement(emotionState).level) ||
        stungNow(held, heldAt),

      zone: herTimezone ?? scheduleState?.timezone ?? timezone,
    };

    const betweenBlock = group
      ? group.privacy === 'realistic' && group.userName
        ? buildBetweenBlock(ours, {
            ...betweenOptions,
            room: { userName: group.userName },
          })
        : ''
      : buildBetweenBlock(ours, betweenOptions);
    const responseInstructions = buildResponseInstructionBlock();
    const fewShot = buildFewShotBlock(companion);
    const timeContext = buildTimeBlock(
      timezone,
      herTimezone ?? scheduleState?.timezone,
    );
    const schedule = buildScheduleBlock(
      scheduleState ?? null,
      bodyNow ? energyDrain(bodyNow) : 0,
    );
    const bodyBlock = bodyNow ? buildBodyBlock(bodyNow) : '';
    const availability = buildAvailabilityBlock();
    const woken = buildWokenBlock(intrusionOf(scheduleState ?? null));
    const arcsBlock = buildArcBlock(lifeContext.arcs);

    const herDay = inGroup
      ? lifeContext.dailyEvents.filter((event) => !event.craftId)
      : lifeContext.dailyEvents;
    const dailyBlock = buildDailyEventsBlock(herDay);
    const [herPeople, met] = await Promise.all([
      timed(
        'people',
        this.people.known(_userId, companionId).catch((): KnownPerson[] => []),
      ),
      timed(
        'met',
        this.meetings.metBy(_userId, companionId).catch((): Met[] => []),
      ),
    ]);

    const metNames = new Set(met.map((m) => nameKey(m.name)));
    const peopleBlock = buildPeopleBlock(
      peopleLines(herPeople.filter((p) => !metNames.has(nameKey(p.name)))),
    );
    const tripNow = new Date();
    const [onTrip, nextTrip, homeZone] = await Promise.all([
      this.trips
        .at(_userId, companionId, tripNow)
        .catch((): Trip | null => null),
      this.trips
        .next(_userId, companionId, tripNow)
        .catch((): Trip | null => null),
      this.scheduleService
        .homeTimezoneOf(_userId, companionId)
        .catch((): string | null => null),
    ]);

    const tripBlock = buildTripBlock(
      onTrip,
      nextTrip,
      homeZone ?? herTimezone ?? 'UTC',
      tripNow,
    );
    const [ownNumber, contacts] = await Promise.all([
      this.numbers.ownNumber(companionId).catch((): string | null => null),
      this.numbers.contactsOf(_userId, companionId).catch((): Contact[] => []),
    ]);
    const numbersBlock = buildNumbersBlock(ownNumber, contacts, new Date());

    const rawNow: Parameters<typeof cueHeldBack>[0] = {
      distress: turn.distress,
      estranged: estrangement(emotionState).level,
      hurtOpen:
        (emotionState.hurtAge ?? null) !== null || Boolean(turn.hurt?.open),

      grudgeHeld: held.length > 0,
      arguing: Boolean(turn.argument?.push || turn.argument?.peace),
      fightLive: fightNow
        ? ['open', 'repairing'].includes(
            stageOf(fightNow.fight, fightNow.members, heldAt),
          )
        : false,
      pressed:
        (emotionState.pressedCount ?? 0) > 0 &&
        (emotionState.pressedAge ?? Infinity) < PRESS_FADE_MS,
    };
    const viceCue = await this.viceCueFor(_userId, companionId, {
      group: inGroup,
      opening,
      companion,
      homeZone: homeZone ?? herTimezone ?? 'UTC',
      reading: rawNow,
    });

    const craft = craftOf(companion.persona?.makes);
    const makingNow =
      inGroup || opening || !craft || !this.makingStore
        ? null
        : await this.makingStore
            .view({ userId: _userId, companionId }, new Date())
            .catch(() => null);
    const makingStance = makingNow
      ? stanceFor({
          visible: makingNow.visible,
          shows: craft?.shows ?? 'shy',
          trust: emotionState.trustScore,
          closeness: emotionState.closeness,
          heldBack: cueHeldBack(rawNow),
        })
      : null;
    const makingBlock =
      makingNow && makingStance
        ? buildMakingBlock(
            makingNow,
            makingStance.stance,
            new Date(),
            homeZone ?? herTimezone ?? 'UTC',
          )
        : '';

    const groupsBlock = inGroup
      ? ''
      : buildLatelyInGroups(
          await this.groups
            .latelyFor(_userId, companionId, new Date(Date.now() - 86_400_000))
            .catch(() => []),
        );
    const metBlock = buildMetBlock(
      metLines(
        met,
        new Date(),
        localDateIn(herTimezone ?? scheduleState?.timezone),
      ),
    );
    const concernsBlock = buildConcernsBlock(concerns);
    const knowledgeBlock = renderKnowledge(known);

    const {
      steer,
      wondering: open,
      stance,
    } = steerFor({
      stale,
      wondering,
      concerns,
      raisedAlready,

      want:
        wanting.want?.status === 'forming' &&
        !raisedAlready?.(wanting.want.what),
    });
    const wonderingBlock = renderWondering(open, stance);
    const steerBlock = buildSteerBlock(steer);
    const wantsBlock = buildWantsBlock(
      wanting.want,
      this.wants.stanceFor(wanting.want, {
        steered: steer?.toward === 'want',
      }),
      companion
        ? temperamentFor(companion.name, configFromCompanion(companion))
        : { dominance: 0.3, assertiveness: 0.7 },
      wanting.heeded,
    );

    const now = new Date();
    const drivesShown = buildDrivesBlock({
      drives: pairDrives,
      now: new Date(),
      closeness: emotionState.closeness,
      estrangement: estrangement(emotionState).level,
      distress: turn.distress,
      sinceTheySpokeMs: turn.sinceTheySpokeMs,

      rivalAge: emotionState.rivalAge ?? null,
    });
    const drivesBlock = drivesShown.block;

    const looking =
      inGroup || opening
        ? null
        : await timed(
            'reflection',
            Promise.resolve()
              .then(() => this.emotion.reflection(_userId, companionId, now))
              .catch(() => null),
          );
    const reflected = reflectionToShow({
      pattern: looking?.pattern ?? null,
      reflectedAt: looking?.reflectedAt ?? null,
      now,
      distress: turn.distress,
      estrangement: estrangement(emotionState).level,
    });

    const reflection = reflected
      ? looking?.owns
        ? ('shown' as const)
        : ('kept' as const)
      : null;
    const reflectionBlock = buildReflectionBlock(
      reflection === 'shown' ? reflected : null,
    );

    const told =
      inGroup || opening
        ? new Set<string>()
        : await timed(
            'secrets',
            Promise.resolve()
              .then(() => this.emotion.secretsTold(_userId, companionId))
              .catch(() => new Set<string>()),
          );
    const secret =
      inGroup || opening || turn.distress >= QUIET_IN_DISTRESS
        ? null
        : secretToTell(
            companion.persona?.secrets ?? [],
            told,
            emotionState.trustScore,
            turn.said ?? '',
          );
    const secretBlock = buildSecretBlock(secret);

    const expectationsBlock = buildExpectationsBlock(agreed);
    const relationshipBlock = buildRelationshipBlock(worldData);
    const worldBlock = buildWorldBlock(world);

    const prompt = [
      persona,
      worldBlock,
      fewShot,
      emotional,
      behavioral,

      inGroup ? '' : reflectionBlock,

      inGroup ? '' : grudgeBlock.text,

      inGroup ? '' : fightBlock.text,

      viceCue ? cueLine(viceCue.withThem) : '',
      memory,

      claimsBlock,

      betweenBlock,

      keptPrivate ? '' : knowledgeBlock,

      inGroup ? '' : wonderingBlock,

      inGroup ? '' : steerBlock,
      timeContext,

      tripBlock,
      schedule,

      availability,
      woken,

      bodyBlock,
      keptPrivate ? '' : arcsBlock,
      dailyBlock,

      peopleBlock,
      metBlock,

      numbersBlock,

      inGroup ? '' : groupsBlock,

      concernsBlock,

      makingBlock,

      inGroup ? '' : wantsBlock,

      inGroup ? '' : drivesBlock,

      inGroup ? '' : secretBlock,
      inGroup ? '' : expectationsBlock,
      relationshipBlock,
      responseInstructions,

      group?.block ?? '',
    ]
      .filter(Boolean)
      .join('\n\n');

    return {
      prompt,
      offeredEventIds: herDay.map((event) => event.id),
      raisable: inGroup
        ? null
        : (agreed.find((view) => view.askable)?.raising ?? null),
      timing,
      driveShown: inGroup ? null : drivesShown.shown,
      reflection: inGroup ? null : reflection,
      secretShown: inGroup ? null : secret,
      grudgesShown: inGroup ? [] : grudgeBlock.shown,
      fightShown:
        inGroup || !fightBlock.shown ? null : (fightNow?.fight.id ?? null),
      viceCue: viceCue ? { date: viceCue.date, viceId: viceCue.viceId } : null,
      making:
        makingNow?.sessionId && makingStance
          ? {
              sessionId: makingNow.sessionId,
              tool: makingStance.tool,
              offer: makingStance.offer,
            }
          : null,
    };
  }

  private async viceCueFor(
    userId: string,
    companionId: string,
    at: {
      group: boolean;
      opening: boolean;
      companion: Companion;
      homeZone: string;
      reading: Parameters<typeof cueHeldBack>[0];
    },
  ): Promise<{ date: string; viceId: string; withThem: string } | null> {
    if (at.group || at.opening || !this.vicesStore) return null;
    try {
      const date = dayjs().tz(at.homeZone).format('YYYY-MM-DD');
      const vice = viceToday(companionId, date, at.companion.persona?.vices);
      if (!vice?.withThem || !cueToday(userId, companionId, date, vice))
        return null;
      const held = cueHeldBack(at.reading);
      if (held) {
        this.logger.debug(
          `Vice cue for ${userId}/${companionId} held back today: ${held}`,
        );
        return null;
      }
      if (await this.vicesStore.cueSpent({ userId, companionId }, date))
        return null;

      if (
        this.fightStore &&
        (await this.fightStore.activeArgument(
          { userId, companionId },
          new Date(),
        ))
      )
        return null;
      this.logger.debug(
        `Vice cue for ${userId}/${companionId} offered today: ${vice.id}`,
      );
      return { date, viceId: vice.id, withThem: vice.withThem };
    } catch {
      return null;
    }
  }
  private async getCompanion(companionId: string): Promise<Companion> {
    const cached = this.companionCache.get(companionId);
    const isExpired =
      !cached || Date.now() - cached.cachedAt > COMPANION_CACHE_TTL_MS;

    if (isExpired) {
      const companion = await this.companionsService.findById(companionId);
      if (!companion) throw new Error(`Companion not found: ${companionId}`);
      this.companionCache.set(companionId, { companion, cachedAt: Date.now() });
      return companion;
    }

    return cached.companion;
  }

  async getWorld(worldId: string): Promise<typeof worlds.$inferSelect | null> {
    const cached = this.worldCache.get(worldId);
    const isExpired =
      !cached || Date.now() - cached.cachedAt > COMPANION_CACHE_TTL_MS;

    if (!isExpired) return cached.world;

    const [world] = await this.db
      .select()
      .from(worlds)
      .where(eq(worlds.id, worldId))
      .limit(1);

    if (!world) return null;

    this.worldCache.set(worldId, { world, cachedAt: Date.now() });
    return world;
  }
}
