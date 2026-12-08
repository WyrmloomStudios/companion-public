import { Injectable, Inject, Logger } from '@nestjs/common';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { eq, and, gte, sql } from 'drizzle-orm';
import { DB_TOKEN } from '../database/database.tokens';
import * as schema from '../../db/schema';
import { emotionalState, emotionalHistory, companions } from '../../db/schema';
import {
  SentimentService,
  SentimentResult,
} from '../sentiment/sentiment.service';
import { Companion } from '../companions/companions.service';
import {
  applyTurn,
  EmotionConfig,
  EmotionState,
  passTime,
  TurnTrace,
  storable,
} from './emotion.engine';
import { AppraisalService } from '../appraisal/appraisal.service';
import { Appraisal } from '../appraisal/appraisal.types';
import { AppraisalTurn, attributionFrom } from '../appraisal/appraisal.types';
import { interpretAffect } from '../appraisal/appraisal.affect';
import { deriveSignals, EmotionSignals } from './emotion.signals';
import { hasPlayfulDynamic, Temperament, temperamentFor } from './temperament';
import { Intrusion, intrusionOf, NO_INTRUSION } from './intrusion';
import { initialEmotionRow } from './emotion.initial';
import {
  REFLECTION_WINDOW_MS,
  ShortPattern,
  shortWithThem,
  ownsIt,
} from './reflection';
import { ScheduleService } from '../schedule/schedule.service';
import { ConcernsService } from '../concerns/concerns.service';
import { feelAbout, land } from '../concerns/concern.engine';
import {
  feelAboutExpectation,
  feelRevision,
  whatLands,
} from '../expectations/expectations.feel';
import {
  ExpectationsRepository,
  UnfeltExpectation,
} from '../expectations/expectations.repository';
import { trustOwed } from '../expectations/expectations.trust';
import { buildBehavioralBlock, buildEmotionalBlock } from './emotion.narrate';
import { pressingNeedsReading, readsPushes } from './pressing';
import { ageHurt, repairInProgress, soundsLikeMakingUp } from './remorse';
import { seedDrives } from '../drives/drive.seed';
import { DriveKind, SPACE_FREEZE_MS, TurnRead } from '../drives/drives';
import { DrivesRepository } from '../drives/drives.repository';
import {
  apologyFor,
  cruelFrom,
  forAppraisal,
  Grudge,
  GrudgeChange,
  heldNow,
  soundsLikeApology,
} from '../grudges/grudges';
import { GrudgesRepository } from '../grudges/grudges.repository';
import { RestClock, restingFrom } from '../drives/drives.couple';
import { BodyReading, withBody } from '../body/body';
import { BodyService } from '../body/body.service';
import { reassuredBy, rivalWeight } from '../drives/rival';
import { estrangement } from './estrangement';
import {
  ARGUMENT_JOINS_MS,
  ArgumentChange,
  argumentChangeFrom,
  hurtChangeFrom,
  HurtChange,
  soundsLikeContest,
} from '../fights/fights';
import { FightsRepository } from '../fights/fights.repository';
import { DueVice, VICE_EFFECT, viceScale } from '../vices/vices';
import { VicesRepository } from '../vices/vices.repository';
import {
  configFromRow,
  currentState,
  rowToEmotionState,
} from './emotion.utils';

type DbRow = typeof emotionalState.$inferSelect;
type DbInsert = typeof emotionalState.$inferInsert;
type CompanionRow = typeof companions.$inferSelect;
type WorldDataRow = typeof schema.companionWorldData.$inferSelect;

export type { EmotionState } from './emotion.engine';

type MessageEmotion = {
  state: EmotionState;
  prev: EmotionState;
  sentiment: SentimentResult;
  intrusion: Intrusion;
  appraisal: Appraisal;
  signals: EmotionSignals;

  timing?: Record<string, number | string>;

  rival?: number;

  pressed?: TurnTrace['pressed'];

  grudge?: GrudgeChange | null;

  hurt?: HurtChange | null;

  argument?: ArgumentChange | null;
};

@Injectable()
export class EmotionService {
  private readonly logger = new Logger(EmotionService.name);

  private chains = new Map<string, Promise<unknown>>();

  private companionNames = new Map<string, string | null>();

  constructor(
    @Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>,
    private sentiment: SentimentService,
    private appraisal: AppraisalService,
    private schedule: ScheduleService,
    private concerns: ConcernsService,

    private expectations: ExpectationsRepository,

    private drives: DrivesRepository,

    private body?: BodyService,

    private grudges?: GrudgesRepository,

    private fights?: FightsRepository,

    private vices?: VicesRepository,
  ) {}

  async getState(userId: string, companionId: string): Promise<EmotionState> {
    const row = await this.loadOrInitRow(userId, companionId);

    const temperament = temperamentFor(
      await this.companionName(companionId),
      configFromRow(row),
    );
    const owed = await this.owedTrust(userId, companionId, temperament);

    const restStart = row.updatedAt ?? new Date();
    const rest = withBody(
      restingFrom(await this.drivesOf(userId, companionId), restStart, {
        distress: 0,
      }),
      await this.bodyReadingOf(userId, companionId),
      restStart,
    );
    const state = currentState(row, temperament, Date.now(), rest);
    return owed === 0 ? state : composeTrust(state, owed);
  }

  private async settlePending(
    userId: string,
    companionId: string,
    state: EmotionState,
    config: EmotionConfig,
    lastFeltAt: Date | null,

    restFrom?: (start: Date) => RestClock,
  ): Promise<{
    state: EmotionState;
    asOf: number;
    felt: { concerns: string[]; expectations: string[]; vices: string[] };
  }> {
    const unchanged = {
      state,
      asOf: lastFeltAt?.getTime() ?? Date.now(),
      felt: {
        concerns: [] as string[],
        expectations: [] as string[],
        vices: [] as string[],
      },
    };

    const dueBy = new Date();

    try {
      const [concerns, agreements, flaws] = await Promise.all([
        this.concerns.unfelt(userId, companionId),

        this.expectations
          .unfelt(userId, companionId)
          .catch((err: unknown): UnfeltExpectation[] => {
            this.logger.warn(
              `Could not read unfelt expectations for ${userId}/${companionId}: ${
                err instanceof Error ? err.message : String(err)
              }`,
            );
            return [];
          }),

        this.vices
          ? this.vices
              .due({ userId, companionId }, dueBy)
              .catch((): DueVice[] => [])
          : Promise.resolve<DueVice[]>([]),
      ]);

      if (!concerns.length && !agreements.length && !flaws.length)
        return unchanged;

      const temperament = temperamentFor(
        await this.companionName(companionId),
        config,
      );

      const steps = [
        ...concerns.map(({ event, concern }) => ({
          at: event.occurredAt.getTime(),
          id: event.id,
          from: 'concern' as const,
          feel: (on: EmotionState, elapsedMs: number, rest?: RestClock) =>
            feelAbout(
              on,
              { kind: event.kind, weight: concern.weight },
              config,
              temperament,
              elapsedMs,
              rest,
            ),
        })),
        ...agreements.map((one) => {
          const landing = whatLands(one, one);
          return {
            at: one.noticedAt.getTime(),
            id: one.id,
            from: 'expectation' as const,

            feel: landing
              ? (on: EmotionState, elapsedMs: number, rest?: RestClock) =>
                  'feeling' in landing
                    ? feelAboutExpectation(
                        on,
                        landing.feeling,
                        one.weight,
                        config,
                        temperament,
                        elapsedMs,
                        rest,
                      )
                    : feelRevision(
                        on,
                        landing.before,
                        landing.after,
                        one.weight,
                        config,
                        temperament,
                        elapsedMs,
                        rest,
                      )
              : null,
          };
        }),

        ...flaws.map((flaw) => ({
          at: flaw.at.getTime(),
          id: flaw.id,
          from: 'vice' as const,
          feel: (on: EmotionState, elapsedMs: number, rest?: RestClock) =>
            land(
              on,
              VICE_EFFECT[flaw.feels],
              viceScale(flaw.weight, temperament),
              config,
              temperament,
              elapsedMs,
              rest,
            ),
        })),
      ].sort((a, b) => a.at - b.at);

      let next = state;
      let since = unchanged.asOf;

      for (const step of steps) {
        if (!step.feel) continue;

        next = step.feel(
          next,
          Math.max(0, step.at - since),
          restFrom?.(new Date(since)),
        );

        since = Math.max(since, step.at);
      }

      return {
        state: next,
        asOf: since,
        felt: {
          concerns: concerns.map((one) => one.event.id),
          expectations: agreements.map((one) => one.id),
          vices: flaws.map((one) => one.id),
        },
      };
    } catch (err) {
      this.logger.warn(
        `Could not settle what has happened to ${userId}/${companionId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return unchanged;
    }
  }

  async settledState(
    userId: string,
    companionId: string,
  ): Promise<EmotionState> {
    const key = pairKey(userId, companionId);

    const settled = await this.runExclusive(key, async () => {
      const row = await this.loadOrInitRow(userId, companionId);
      const config = configFromRow(row);
      const temperament = temperamentFor(
        await this.companionName(companionId),
        config,
      );

      const stored = rowToEmotionState(row);
      const pairDrives = await this.drivesOf(userId, companionId);
      const bodyReading = await this.bodyReadingOf(userId, companionId);
      const restFrom = (start: Date): RestClock =>
        withBody(
          restingFrom(pairDrives, start, {
            distress: 0,
          }),
          bodyReading,
          start,
        );

      const settled = await this.settlePending(
        userId,
        companionId,
        stored,
        config,
        row.updatedAt,
        restFrom,
      );

      if (
        !settled.felt.concerns.length &&
        !settled.felt.expectations.length &&
        !settled.felt.vices.length
      ) {
        return {
          state: currentState(
            row,
            temperament,
            Date.now(),
            restFrom(row.updatedAt ?? new Date()),
          ),
          temperament,
        };
      }

      const at = new Date();
      const now = passTime(
        settled.state,
        config,
        temperament,
        Math.max(0, at.getTime() - settled.asOf),
        restFrom(new Date(settled.asOf)),
      );

      await this.persist(userId, companionId, now, settled.felt, undefined, at);
      return { state: now, temperament };
    });

    return this.withOwedTrust(
      userId,
      companionId,
      settled.state,
      settled.temperament,
    );
  }

  private async withOwedTrust(
    userId: string,
    companionId: string,
    state: EmotionState,
    temperament?: Temperament,
  ): Promise<EmotionState> {
    const owed = await this.owedTrust(userId, companionId, temperament);

    return owed === 0 ? state : composeTrust(state, owed);
  }

  private async owedTrust(
    userId: string,
    companionId: string,

    temperament?: Temperament,
  ): Promise<number> {
    try {
      const now = new Date();
      const undertakings = await this.expectations.undertakingsFor(
        userId,
        companionId,
        now,
      );

      return trustOwed(
        undertakings,
        now.getTime(),
        temperament && {
          build: temperament.trustBuildRate,
          erode: temperament.trustErodeRate,
        },
      );
    } catch (err: unknown) {
      this.logger.warn(
        `Could not read undertakings for trust: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return 0;
    }
  }

  async getConfig(userId: string, companionId: string): Promise<EmotionConfig> {
    return configFromRow(await this.loadOrInitRow(userId, companionId));
  }

  async processMessage(
    userId: string,
    companionId: string,
    content: string,
    recentTurns: readonly AppraisalTurn[] = [],
    options?: {
      signal?: AbortSignal;

      decide?: (result: MessageEmotion, owedTrust: number) => Promise<boolean>;

      sinceTheySpokeMs?: number | null;

      group?: boolean;

      addressed?: boolean;

      batch?: readonly { seq: number; content: string }[];
    },
  ): Promise<{
    state: EmotionState;
    prev: EmotionState;
    sentiment: SentimentResult;

    intrusion: Intrusion;

    appraisal: Appraisal;

    signals: EmotionSignals;
  }> {
    const key = pairKey(userId, companionId);
    const asked = Date.now();

    return this.runExclusive(key, async () => {
      options?.signal?.throwIfAborted();

      const lockedAt = Date.now();
      const timing: Record<string, number | string> = {
        lock: lockedAt - asked,
      };

      const [rowResult, sentimentOutcome] = await Promise.allSettled([
        this.loadOrInitRow(userId, companionId),
        this.sentiment.analyze(content, key, {
          signal: options?.signal,

          remember: false,
        }),
      ]);
      if (rowResult.status === 'rejected') throw rowResult.reason;
      if (sentimentOutcome.status === 'rejected') throw sentimentOutcome.reason;
      let since = Date.now();

      timing.sentiment = since - lockedAt;
      options?.signal?.throwIfAborted();

      const row = rowResult.value;
      let sentimentResult = sentimentOutcome.value;

      const config = configFromRow(row);

      const companionName = await this.companionName(companionId);
      const temperament = temperamentFor(companionName, config);

      const owedTrust = await this.owedTrust(userId, companionId, temperament);

      const stored = rowToEmotionState(row);
      const pairDrives = await this.drivesOf(userId, companionId);

      const bodyReading = await this.bodyReadingOf(userId, companionId);
      const restFrom =
        (distress: number) =>
        (start: Date): RestClock =>
          withBody(
            restingFrom(pairDrives, start, {
              distress,
            }),
            bodyReading,
            start,
          );

      const settled = await this.settlePending(
        userId,
        companionId,
        stored,
        config,
        row.updatedAt,
        restFrom(0),
      );
      timing.settle = Date.now() - since;
      const prev = settled.state;
      let signals = deriveSignals(sentimentResult, content);

      const openHurt = ageHurt(
        prev.hurtAge,
        row.updatedAt === null ? 0 : Date.now() - settled.asOf,
      );

      const openPressing = pressingNeedsReading(
        prev,
        row.updatedAt === null ? 0 : Date.now() - settled.asOf,
        !readsPushes(options),
      );

      const heldBefore =
        options?.group || !this.grudges
          ? []
          : heldNow(
              await this.grudges
                .unsettled(userId, companionId)
                .catch((): Grudge[] => []),
              new Date(),
              temperament.grudgeDays,
            );

      const herZone = heldBefore.length
        ? await this.zoneOf(userId, companionId)
        : 'UTC';
      const heldShown = forAppraisal(heldBefore, new Date(), herZone);

      const arguing =
        options?.group || !this.fights
          ? null
          : await this.fights
              .activeArgument({ userId, companionId }, new Date())
              .catch(() => null);

      since = Date.now();

      const appraisal = await this.appraisal.appraise(
        content,
        signals,
        recentTurns,
        companionName ?? 'the companion',

        (prev.askedOfCompanion ?? false) ||
          repairInProgress(openHurt) ||
          (openHurt !== null && soundsLikeMakingUp(content)) ||
          (prev.rivalAge ?? null) !== null ||
          openPressing ||
          (heldBefore.length > 0 && soundsLikeApology(content)) ||
          arguing !== null ||
          (!options?.group && soundsLikeContest(content)),
        options?.signal,
        heldShown.map(({ key, kind, cause, ago }) => ({
          key,
          kind,
          cause,
          ago,
        })),
      );

      sentimentResult = interpretAffect(sentimentResult, appraisal, content);
      signals = deriveSignals(sentimentResult, content);

      timing.appraiser = Date.now() - since;

      timing.read = appraisal.source;

      const felt = new Date();
      const elapsedMs =
        row.updatedAt === null ? 0 : Math.max(0, felt.getTime() - settled.asOf);

      since = Date.now();
      const intrusion = await this.schedule
        .getScheduleState(userId, companionId)
        .then(intrusionOf)
        .catch(() => NO_INTRUSION);

      const rival = options?.group
        ? 0
        : rivalWeight(appraisal, {
            closeness: prev.closeness,

            estrangement: estrangement(composeTrust(prev, owedTrust)).level,
            distress: signals.distress,
            observed: signals.observed,
          });
      const possessiveness =
        (pairDrives.find((d) => d.kind === 'have_them')?.strength ?? 0) / 100;

      const { next, trace } = applyTurn(prev, {
        config,
        elapsedMs,
        owedTrust,
        possessiveness,
        reassurance: reassuredBy(appraisal),

        rest: restFrom(signals.distress)(new Date(settled.asOf)),
        intrusion,
        temperament,
        sentiment: sentimentResult,
        signals,
        attribution: attributionFrom(
          appraisal,
          hasPlayfulDynamic(prev.closeness),
          rival,
        ),
        bid: appraisal.bid,
        uptake: appraisal.uptake,
        stance: appraisal.stance,

        refusal: readsPushes(options) ? appraisal.refusal : 'none',
        pressRomantic:
          appraisal.ask === 'romantic' || appraisal.bid === 'flirtation',
        ask: appraisal.ask,
        repair: appraisal.repair,
      });
      timing.rest = Date.now() - since;

      const batch = options?.batch ?? [];

      const opened = options?.group
        ? null
        : cruelFrom(appraisal, batch, {
            playfulDynamic: hasPlayfulDynamic(prev.closeness),
          });
      const settledId = options?.group
        ? null
        : apologyFor(appraisal, heldShown);
      const lastSeq = batch.length ? batch[batch.length - 1].seq : null;
      const settleKey = lastSeq === null ? null : `message:${lastSeq}`;

      const already = async (key: string) =>
        this.grudges
          ? this.grudges
              .spent(userId, companionId, key)
              .catch(() => ({ opened: true, settled: true }))
          : { opened: true, settled: true };
      const openNow =
        opened && !(await already(opened.sourceKey)).opened ? opened : null;
      const settleNow =
        settledId && settleKey && !(await already(settleKey)).settled
          ? { id: settledId, sourceKey: settleKey }
          : null;
      const grudge: GrudgeChange | null =
        openNow || settleNow
          ? {
              open: openNow ? { kind: 'cruel', ...openNow } : null,
              settle: settleNow,
            }
          : null;

      const read = argumentChangeFrom(appraisal, batch, {
        room: options?.group === true,
        companionName: companionName ?? '',
      });

      const readKey = read?.peace?.sourceKey ?? read?.push?.sourceKey ?? null;
      const argued =
        read && readKey && this.fights
          ? (await this.fights
              .argumentSeen({ userId, companionId }, readKey)
              .catch(() => true))
            ? null
            : read
          : read;

      const argument: ArgumentChange | null =
        argued?.push &&
        arguing &&
        arguing.pushes === 1 &&
        !arguing.sources.includes(argued.push.sourceKey) &&
        felt.getTime() - arguing.lastAt.getTime() < ARGUMENT_JOINS_MS
          ? {
              ...argued,
              promotes: {
                firstSource: arguing.firstSource,
                openedAt: arguing.openedAt,
                about: arguing.about ?? argued.push.about,
                quote: arguing.quote ?? argued.push.quote,
              },
            }
          : argued;
      const hurt = hurtChangeFrom(openHurt, next.hurtAge, appraisal, batch, {
        room: options?.group === true,
        now: new Date(),
      });
      const result = {
        state: next,
        prev,
        sentiment: sentimentResult,
        intrusion,
        appraisal,
        signals,
        timing,
        rival,
        pressed: trace.pressed,
        grudge,
        hurt,
        argument,
      };
      options?.signal?.throwIfAborted();
      if (!options?.decide || (await options.decide(result, owedTrust))) {
        options?.signal?.throwIfAborted();
        await this.persist(
          userId,
          companionId,
          next,
          settled.felt,
          {
            turn: {
              affection:
                trace.signals.affection * (1 - trace.attribution.elsewhere),
              hostility: trace.signals.hostility,
              bid: appraisal.bid,
              uptake: appraisal.uptake,

              sinceTheySpokeMs:
                options?.sinceTheySpokeMs !== undefined
                  ? options.sinceTheySpokeMs
                  : row.updatedAt === null
                    ? null
                    : elapsedMs,

              rival: trace.rival,
              closeness: prev.closeness,
              space:
                prev.askedForSpaceAge !== null &&
                prev.askedForSpaceAge !== undefined &&
                prev.askedForSpaceAge < SPACE_FREEZE_MS,
            },
            seeds: () => Promise.resolve(seedDrives({ temperament })),
            room: options?.group ?? false,
            grudge,
            hurt,
            argument,
            grudgeDays: temperament.grudgeDays,
            source: settleKey,
            estranged: estrangement(composeTrust(next, owedTrust)).level,
          },
          felt,
        );
        this.sentiment.remember(key, sentimentResult);
      }
      return result;
    });
  }

  async prepareMessage(
    userId: string,
    companionId: string,
    content: string,
    recentTurns: readonly AppraisalTurn[],
    signal: AbortSignal,

    hints: {
      sinceTheySpokeMs?: number | null;
      group?: boolean;
      addressed?: boolean;
      batch?: readonly { seq: number; content: string }[];
    } = {},
  ): Promise<{
    value: MessageEmotion;
    commit: () => Promise<void>;
    discard: () => Promise<void>;
  }> {
    signal.throwIfAborted();
    let choose!: (commit: boolean) => void;
    const decision = new Promise<boolean>((resolve) => {
      choose = resolve;
    });

    type Drafted = { value: MessageEmotion; owed: number };
    let publish!: (drafted: Drafted) => void;
    let fail!: (error: unknown) => void;
    const ready = new Promise<Drafted>((resolve, reject) => {
      publish = resolve;
      fail = reject;
    });
    const abort = () => choose(false);
    signal.addEventListener('abort', abort, { once: true });
    const finished = this.processMessage(
      userId,
      companionId,
      content,
      recentTurns,
      {
        signal,
        sinceTheySpokeMs: hints.sinceTheySpokeMs,
        group: hints.group ?? false,
        addressed: hints.addressed,
        batch: hints.batch,
        decide: (value, owed) => {
          publish({ value, owed });
          return decision;
        },
      },
    ).finally(() => signal.removeEventListener('abort', abort));
    void finished.catch(fail);
    const { value, owed } = await ready;

    const shown: MessageEmotion =
      owed === 0
        ? value
        : {
            ...value,
            state: composeTrust(value.state, owed),
            prev: composeTrust(value.prev, owed),
          };

    return {
      value: shown,
      commit: async () => {
        signal.throwIfAborted();
        choose(true);
        await finished;
      },
      discard: async () => {
        choose(false);

        await finished.catch(() => undefined);
      },
    };
  }

  private runExclusive<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.chains.get(key) ?? Promise.resolve();
    const result = previous.then(fn);

    const settled = result.then(
      () => undefined,
      () => undefined,
    );
    this.chains.set(key, settled);
    void settled.then(() => {
      if (this.chains.get(key) === settled) this.chains.delete(key);
    });
    return result;
  }

  async forgetConversation(userId: string, companionId: string): Promise<void> {
    const key = pairKey(userId, companionId);
    await this.runExclusive(key, () => {
      this.sentiment.resetConversation(key);
      return Promise.resolve();
    });
  }

  async endSession(userId: string, companionId: string): Promise<void> {
    const rows = await this.db
      .select()
      .from(emotionalState)
      .where(
        and(
          eq(emotionalState.userId, userId),
          eq(emotionalState.companionId, companionId),
        ),
      )
      .limit(1);

    if (!rows[0]) return;

    const state = currentState(
      rows[0],
      temperamentFor(
        await this.companionName(companionId),
        configFromRow(rows[0]),
      ),
    );

    await this.db.insert(emotionalHistory).values({
      userId,
      companionId,
      warmth: state.warmth,
      energy: state.energy,
      guard: state.guard,
      trigger: 'session_end',
    });
  }

  async reflection(
    userId: string,
    companionId: string,
    now = new Date(),
  ): Promise<{
    pattern: ShortPattern | null;
    reflectedAt: Date | null;

    owns: boolean;
  } | null> {
    const [row] = await this.db
      .select()
      .from(emotionalState)
      .where(
        and(
          eq(emotionalState.userId, userId),
          eq(emotionalState.companionId, companionId),
        ),
      )
      .limit(1);
    if (!row) return null;
    const turns = await this.db
      .select({
        frustration: emotionalHistory.frustration,
        at: emotionalHistory.recordedAt,
      })
      .from(emotionalHistory)
      .where(
        and(
          eq(emotionalHistory.userId, userId),
          eq(emotionalHistory.companionId, companionId),
          eq(emotionalHistory.trigger, 'turn'),
          gte(
            emotionalHistory.recordedAt,
            new Date(now.getTime() - REFLECTION_WINDOW_MS),
          ),
        ),
      );
    return {
      pattern: shortWithThem(
        turns,
        configFromRow(row).baseline.frustration,
        now,
      ),
      reflectedAt: row.reflectedAt ?? null,
      owns: ownsIt(
        `${userId}:${companionId}`,
        now.toISOString().slice(0, 10),
        temperamentFor(
          await this.companionName(companionId),
          configFromRow(row),
        ).empathy,
      ),
    };
  }

  async secretsTold(userId: string, companionId: string): Promise<Set<string>> {
    const [row] = await this.db
      .select({ told: emotionalState.secretsTold })
      .from(emotionalState)
      .where(
        and(
          eq(emotionalState.userId, userId),
          eq(emotionalState.companionId, companionId),
        ),
      )
      .limit(1);
    return new Set(row?.told ?? []);
  }

  async markSecretTold(
    userId: string,
    companionId: string,
    key: string,
  ): Promise<void> {
    await this.db
      .update(emotionalState)
      .set({
        secretsTold: sql`array_append(${emotionalState.secretsTold}, ${key})`,
      })
      .where(
        and(
          eq(emotionalState.userId, userId),
          eq(emotionalState.companionId, companionId),
          sql`not (${key} = any(${emotionalState.secretsTold}))`,
        ),
      );
  }

  async markReflected(
    userId: string,
    companionId: string,
    at = new Date(),
  ): Promise<void> {
    await this.db
      .update(emotionalState)
      .set({ reflectedAt: at })
      .where(
        and(
          eq(emotionalState.userId, userId),
          eq(emotionalState.companionId, companionId),
        ),
      );
  }

  public buildEmotionalBlock(state: EmotionState): string {
    return buildEmotionalBlock(state);
  }

  public buildBehavioralBlock(
    emotionState: EmotionState,
    worldData: WorldDataRow | null,
    companion: Companion,
    ask: Appraisal['ask'] = 'none',
    desire = 0,
    inGroup = false,
  ): string {
    return buildBehavioralBlock(
      emotionState,
      worldData,
      companion,
      ask,
      desire,
      inGroup,
    );
  }

  private async companionName(companionId: string): Promise<string | null> {
    if (!this.companionNames.has(companionId)) {
      const [row] = await this.db
        .select({ name: companions.name })
        .from(companions)
        .where(eq(companions.id, companionId))
        .limit(1);
      this.companionNames.set(companionId, row?.name ?? null);
    }

    return this.companionNames.get(companionId) ?? null;
  }

  private async loadOrInitRow(
    userId: string,
    companionId: string,
  ): Promise<DbRow> {
    const rows = await this.db
      .select()
      .from(emotionalState)
      .where(
        and(
          eq(emotionalState.userId, userId),
          eq(emotionalState.companionId, companionId),
        ),
      )
      .limit(1);

    if (rows[0]) return rows[0];

    const companionRows = await this.db
      .select()
      .from(companions)
      .where(eq(companions.id, companionId))
      .limit(1);

    const c = companionRows[0];
    const insert: DbInsert = this.buildInitialRow(userId, companionId, c);

    const [inserted] = await this.db
      .insert(emotionalState)
      .values(insert)
      .onConflictDoNothing()
      .returning();

    if (inserted) return inserted;

    const [existing] = await this.db
      .select()
      .from(emotionalState)
      .where(
        and(
          eq(emotionalState.userId, userId),
          eq(emotionalState.companionId, companionId),
        ),
      )
      .limit(1);

    return existing;
  }

  private buildInitialRow(
    userId: string,
    companionId: string,
    c: CompanionRow | undefined,
  ): DbInsert {
    return initialEmotionRow(userId, companionId, c);
  }

  private async persist(
    userId: string,
    companionId: string,
    state: EmotionState,
    felt: { concerns: string[]; expectations: string[]; vices?: string[] } = {
      concerns: [],
      expectations: [],
    },

    drives?: {
      turn: TurnRead;

      seeds: () => Promise<{ kind: DriveKind; strength: number }[]>;

      room?: boolean;

      grudge?: GrudgeChange | null;

      hurt?: HurtChange | null;

      argument?: ArgumentChange | null;

      grudgeDays?: number;

      source?: string | null;

      estranged?: number;
    },

    at = new Date(),
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx
        .update(emotionalState)

        .set({
          warmth: storable(state.warmth),
          energy: storable(state.energy),
          guard: storable(state.guard),
          playfulness: storable(state.playfulness),
          frustration: storable(state.frustration),
          valence: storable(state.valence),
          intensity: storable(state.intensity),
          inhibition: storable(state.inhibition),
          closeness: storable(state.closeness),
          trustScore: storable(state.trustScore),
          familiarity: storable(state.familiarity),
          interactionCount: state.interactionCount,
          userEmotionProfile: state.userEmotionProfile,
          recentBids: state.recentBids ?? [],
          askedForSpaceAge: state.askedForSpaceAge ?? null,
          hurtAge: state.hurtAge ?? null,
          rivalAge: state.rivalAge ?? null,
          pressedCount: state.pressedCount ?? 0,
          pressedAge: state.pressedAge ?? null,
          compliance: storable(state.compliance ?? 0.5),
          askedOfCompanion: state.askedOfCompanion ?? false,
          learningAgeMs: state.learningAgeMs ?? 0,
          pendingDeference: state.pendingDeference ?? null,
          pendingDominance: state.pendingDominance ?? null,
          deferenceDrift: storable(state.deferenceDrift ?? 0),
          dominanceDrift: storable(state.dominanceDrift ?? 0),
          updatedAt: at,
        })
        .where(
          and(
            eq(emotionalState.userId, userId),
            eq(emotionalState.companionId, companionId),
          ),
        );

      if (drives) {
        await tx.insert(emotionalHistory).values({
          userId,
          companionId,
          warmth: storable(state.warmth),
          energy: storable(state.energy),
          guard: storable(state.guard),
          frustration: storable(state.frustration),
          trigger: drives.room ? 'group_turn' : 'turn',
          recordedAt: at,
        });
      }

      await this.concerns.markFelt(felt.concerns, tx);
      await this.expectations.markFelt(felt.expectations, tx);
      if (this.vices && felt.vices?.length)
        await this.vices.markFelt(tx, felt.vices, at);

      if (drives && this.drives) {
        const now = at;
        if (!(await this.drives.load(userId, companionId, tx)).length)
          await this.drives.seed(
            userId,
            companionId,
            await drives.seeds(),
            tx,
            now,
          );
        const events = await this.drives.feed(
          tx,
          userId,
          companionId,
          drives.turn,
          now,
        );
        if (events.length)
          this.logger.debug(
            `Drives for ${userId}/${companionId}: ${events
              .map((e) => `${e.kind} ${e.by > 0 ? '+' : ''}${e.by}`)
              .join(', ')}`,
          );
      }

      if (drives?.grudge && this.grudges) {
        await this.grudges.record(
          tx,
          { userId, companionId },
          drives.grudge,
          at,
        );
        this.logger.debug(
          `Grudge for ${userId}/${companionId}: ${drives.grudge.open ? 'opened' : ''}${drives.grudge.settle ? ' settled' : ''}`,
        );
      }

      if (this.fights && drives) {
        const pair = { userId, companionId };
        const days = drives.grudgeDays ?? 7;
        const written = drives.hurt
          ? await this.fights.recordHurt(tx, pair, drives.hurt, at)
          : { opened: null, closed: null };
        const argued =
          drives.argument && !drives.room
            ? await this.fights.recordArgument(tx, pair, drives.argument, at)
            : { promoted: null, settled: null };
        if (!drives.room) {
          await this.fights.place(
            tx,
            pair,
            {
              grudgeSource:
                drives.grudge?.open?.kind === 'cruel'
                  ? drives.grudge.open.sourceKey
                  : null,
              hurtId: written.opened ?? written.unplaced ?? null,
              argumentId: argued.promoted,
            },
            at,
            days,
          );
          if (drives.estranged !== undefined)
            await this.fights.reconcile(
              tx,
              pair,
              at,
              days,
              drives.estranged,
              drives.source ?? `turn:${at.toISOString()}`,
            );
        }
      }
    });
  }

  private async zoneOf(userId: string, companionId: string): Promise<string> {
    try {
      return (await this.schedule.timezoneOf(userId, companionId)) ?? 'UTC';
    } catch {
      return 'UTC';
    }
  }

  private async drivesOf(userId: string, companionId: string) {
    if (!this.drives) return [];
    return this.drives.load(userId, companionId).catch(() => []);
  }

  private async bodyReadingOf(
    userId: string,
    companionId: string,
  ): Promise<BodyReading | null> {
    if (!this.body) return null;
    return this.body.readingAt(userId, companionId).catch(() => null);
  }
}

export function pairKey(userId: string, companionId: string): string {
  return `${userId}:${companionId}`;
}

function composeTrust(state: EmotionState, owed: number): EmotionState {
  return {
    ...state,
    trustScore: Math.min(1, Math.max(0, state.trustScore + owed)),
  };
}
