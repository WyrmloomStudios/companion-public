import { withAttachmentNotes } from './attachments';
import { buildOwnedPrompt, OWNING, ownedFrom } from '../emotion/reflection';
import { buildToldPrompt, toldFrom } from '../companions/secrets';
import { userLinkAttachments } from './user-links';
import { oembedFor } from '../links/oembed';
import { Fit, looksNow, toAppearance, toLora } from '../companions/appearance';
import { WhereSheIs, cannotRightNow } from '../images/plausible-photo';
import { ConfigService } from '@nestjs/config';
import { ImageStore } from '../images/image-store';
import { ImagesRepository } from '../images/images.repository';
import { PhotoService } from '../images/photo.service';
import { PendingPhotoService } from '../images/pending-photo.service';
import { BetweenItem, knownForExtraction } from '../between/between';
import { BetweenRepository } from '../between/between.repository';
import { GrudgesRepository } from '../grudges/grudges.repository';
import { FightsRepository } from '../fights/fights.repository';
import { VicesRepository } from '../vices/vices.repository';
import { MakingRepository } from '../making/making.repository';
import {
  ALREADY_SHOWING,
  NOTHING_TO_SHOW,
  SHOW_WORK_NAME,
  SHOW_WORK_TOOL,
  SHOWING_IT,
} from '../making/show-work.tool';
import { resolvePublicAssetUrl } from '../companions/companions.service';
import { PhotoContext, TakenPhoto } from './photo-context';
import {
  SEND_PHOTO_TOOL,
  WITHHOLD_PHOTO_TOOL,
  photoWhat,
} from './send-photo.tool';
import {
  ALREADY_TAKING_ONE,
  NOTHING_TO_WITHHOLD,
  takingIt,
  withHeldPhotos,
  withheld,
  withoutStandIns,
  isTakingIt,
} from './held-photo.told';
import {
  canLookAtPhoto,
  Found,
  glanceAt,
  latestPicture,
  lookAt,
  LOOK_AT_PHOTO_TOOL,
} from './look-at-photo.tool';
import { pictureBytes } from './picture-bytes';
import { DevUploadService } from '../dev-upload/dev-upload.service';
import { ExpectationsService } from '../expectations/expectations.service';
import { PushService } from '../push/push.service';
import {
  LOOK_UP_FOR_MY_LIFE_TOOL,
  PLAN_TRIP_TOOL,
  SETTLE_LIFE_DETAIL_TOOL,
  settleChange,
  wrapLifeSearch,
} from './my-life.tools';
import { mayPlanChat, toChatTrip, tripDay } from '../trips/trips';
import { mentionsUser } from '../meetings/meetings';
import { whoseToSay } from '../meetings/catch-up';
import { MeetingsRepository } from '../meetings/meetings.repository';
import { TripsRepository } from '../trips/trips.repository';
import { NumbersRepository } from '../numbers/numbers.repository';
import {
  GroupStart,
  GroupToolContext,
  GroupTools,
  Known,
  startGroupTool,
  toStart,
} from '../groups/group.tools';
import { cleanReply } from '../groups/groups';
import { GroupChatService } from '../groups/group-chat.service';
import { GroupRefusal, GroupsRepository } from '../groups/groups.repository';
import {
  FACT_LOOKUP_TOOL,
  LORE_LOOKUP_TOOL,
  STEP_AWAY_MAX_SECONDS,
  STEP_AWAY_TOOL,
} from './conversation.tools';
import { worthRetrying } from './worth-retrying';
import { breaksMute, decideSilence, isStruggling, receiptFor } from './silence';
import { MuteService } from '../mute/mute.service';
import { PeopleRepository } from '../people/people.repository';
import { toPersonMention } from '../people/people';
import { asRecord, asTimeZone } from '../common/untrusted';
import { Raisable } from '../expectations/expectations.service';
import { RAISED_IT_TOOL } from '../expectations/raised.tool';
import { FinderService } from '../found/finder.service';
import { DrivesRepository } from '../drives/drives.repository';
import {
  FoundRepository,
  FoundSeed,
  seedAttachment,
} from '../found/found.repository';
import {
  buildSendLinkTool,
  LinkContext,
  toLinkRequest,
} from './send-link.tool';
import {
  ALREADY_SENDING_ONE,
  CANNOT_SEND_A_LINK,
  LOOKED_ALREADY,
  NOTHING_WORTH_SENDING,
  sendingIt,
} from './send-link.told';
import { recentForAppraisal } from '../appraisal/appraisal.prompt';
import { CuriosityService } from '../curiosity/curiosity.service';
import { alreadyRaised } from './steer';
import { readStaleness } from './staleness';
import { mayMute, MUTE_TOOL, muteHours } from '../mute/mute';
import { temperamentFor } from '../emotion/temperament';
import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { PhotoFeedbackService } from '../images/photo-feedback.service';
import { EmotionService } from '../emotion/emotion.service';
import { ScheduleService } from '../schedule/schedule.service';
import { blockNow } from '../schedule/schedule.time';
import { Taken, whenTaken } from '../images/taken';
import { whereSheWas as whereSheWasThen } from '../images/taken-where';
import { WEEK_TEMPLATES } from '../schedule/week-templates';
import { ClaimsRepository, KnownClaim } from '../memory/claims.repository';
import {
  KnowledgeRepository,
  KnownThing,
} from '../knowledge/knowledge.repository';
import {
  MOST_TOOL_CALLS_PER_TURN,
  NOTHING_LEFT_TODAY,
} from '../search/search-budget';

const SCENE_LOOKBACK = 12;
import { SearchBudgetService } from '../search/search-budget.service';
import { CompressedMemory, MemoryService } from '../memory/memory.service';
import { PromptService } from '../prompt/prompt.service';
import { describeError, LlmService } from '../llm/llm.service';
import { ExaService } from '../exa/exa.service';
import { circumstancesOf } from '../companions/companion-persona';
import { currentAt } from '../life/life';
import {
  didNotSeeIt,
  howSheWouldKnow,
  WhatSheHasAround,
} from '../knowledge/plausible';
import { LifeRepository } from '../life/life.repository';
import { CompanionsService } from '../companions/companions.service';
import { StoryDirectorService } from '../director/story-director.service';
import { WeekSeeder } from '../director/week-seeder';
import {
  MessageRepository,
  MessageAttachment,
  MessageTx,
  HistoryMessage,
} from '../database/message.repository';
import OpenAI from 'openai';
import { RelationshipService } from '../relationship/relationship.service';
import { applyTexting, seededRandom, textingStyleFor } from './texting';
import { MAX_BURST_MS, splitIntoBurst } from './burst';
import { separateNames } from './punctuation';
import { slowest, TurnTimer } from './turn-timing';
import { ConcernsService } from '../concerns/concerns.service';
import { WantsService } from '../wants/wants.service';
import { mentioned } from '../concerns/concern.mention';
import { needsThinking } from './routing';
import { WorldStateService } from '../world-state/world-state.service';
import { fetchPage } from 'src/utils/fetch-page';
import { CODEX_WORLD, getCodexUrl } from 'src/config/codex.config';

interface BufferedMessage {
  role: string;
  content: string;
  attachments?: MessageAttachment[];
  timestamp: Date;

  seq: number;
}

export interface ChatClient {
  readonly id: string;
  readonly connected: boolean;
  emit(event: string, payload?: unknown): void;
}

interface Intake {
  message: BufferedMessage;
  client: ChatClient;
  timezone?: string;

  fromChannel?: boolean;
}

interface CompressionJob {
  id: string;
  messages: BufferedMessage[];

  payload?: CompressedMemory;

  known?: KnownClaim[];

  worldSoFar?: KnownThing[];

  between?: {
    known: BetweenItem[];
    userName: string | null;
    companionName: string;
  } | null;

  fromSeq: number;

  upToSeq: number;
  attempts: number;
  nextAttemptAt: number;
}

export interface UnsolicitedContext {
  readonly recent: readonly BufferedMessage[];

  record(messages: BufferedMessage[]): void;
}

type Emits = { emit: (event: string, payload: unknown) => void };

interface PairSession {
  userId: string;
  companionId: string;

  ready: Promise<void>;
  conversationId: string | null;

  caughtUpThrough: number;

  recent: BufferedMessage[];

  pending: BufferedMessage[];
  jobs: CompressionJob[];

  draining?: Promise<void>;

  cursorCeiling?: number;

  cursorSeq: number;

  turnChain: Promise<void>;
  intakeChain: Promise<void>;
  inbox: Intake[];

  loose: Promise<void>;

  sockets: Set<string>;

  inFlightTurns: number;

  pendingIntakes: number;

  generating: {
    abort: AbortController;
    committed: boolean;
  } | null;

  lastActivity: number;

  discarded: boolean;
}

function delta(next: number, prev: number): number {
  return +(next - prev).toFixed(3);
}

function pairKey(userId: string, companionId: string): string {
  return `${userId}:${companionId}`;
}

function asText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function toBuffered(row: HistoryMessage): BufferedMessage {
  return {
    role: row.role,
    content: row.content,
    attachments: row.attachments,
    timestamp: row.createdAt,
    seq: row.seq,
  };
}

@Injectable()
export class ChatHandlerService implements OnModuleInit, OnModuleDestroy {
  private logger = new Logger('ChatHandler');

  private sessions = new Map<string, PairSession>();

  private deleting = new Map<string, Promise<void>>();

  private sweepTimer?: NodeJS.Timeout;

  private shuttingDown = false;

  private readonly BUFFER_FLUSH_THRESHOLD = 30;

  private readonly MAX_HISTORY_MESSAGES = 10;

  private readonly MAX_RECENT_MESSAGES = 40;

  private readonly SWEEP_INTERVAL_MS = 60_000;

  private readonly SESSION_TTL_MS = 30 * 60_000;

  private readonly MAX_COMPRESSION_ATTEMPTS = 5;

  private readonly MAX_QUEUED_TURNS = 5;

  private readonly RECOVERY_PAGE_SIZE = 100;

  private readonly MAX_RECOVERY_PAGES = 20;

  onModuleInit(): void {
    this.sweepTimer = setInterval(() => this.sweep(), this.SWEEP_INTERVAL_MS);

    this.sweepTimer.unref?.();

    this.groupChat.attachTools(this.groupTools());
  }

  async onModuleDestroy(): Promise<void> {
    if (this.sweepTimer) clearInterval(this.sweepTimer);

    this.shuttingDown = true;

    await Promise.allSettled(
      [...this.sessions.values()].map(async (session) => {
        await session.turnChain;
        await this.finalizeSession(session);
      }),
    );
  }

  constructor(
    private emotion: EmotionService,

    private schedule: ScheduleService,

    private mute: MuteService,

    private people: PeopleRepository,
    private memory: MemoryService,
    private claims: ClaimsRepository,
    private knowledge: KnowledgeRepository,
    private budget: SearchBudgetService,
    private life: LifeRepository,
    private prompt: PromptService,
    private llm: LlmService,
    private exa: ExaService,
    private companions: CompanionsService,
    private messageRepo: MessageRepository,
    private storyDirector: StoryDirectorService,
    private concerns: ConcernsService,
    private wants: WantsService,

    private finder: FinderService,
    private found: FoundRepository,

    private drives: DrivesRepository,
    private relationship: RelationshipService,
    private worldState: WorldStateService,
    private photos: PhotoService,

    private pendingPhotos: PendingPhotoService,

    private images: ImagesRepository,
    private store: ImageStore,
    private config: ConfigService,

    private push: PushService,

    private expectations: ExpectationsService,

    private curiosity: CuriosityService,

    private uploads: DevUploadService,

    private weeks: WeekSeeder,

    private trips: TripsRepository,

    private numbers: NumbersRepository,

    private groups: GroupsRepository,

    private met: MeetingsRepository,

    private groupChat: GroupChatService,

    @Optional()
    @Inject(PhotoFeedbackService)
    private photoFeedback: PhotoFeedbackService | null = null,

    @Optional()
    @Inject(BetweenRepository)
    private between: BetweenRepository | null = null,

    @Optional()
    @Inject(GrudgesRepository)
    private grudges: GrudgesRepository | null = null,

    @Optional()
    @Inject(FightsRepository)
    private fights: FightsRepository | null = null,

    @Optional()
    @Inject(VicesRepository)
    private vices: VicesRepository | null = null,

    @Optional()
    @Inject(MakingRepository)
    private making: MakingRepository | null = null,
  ) {}

  private async betweenFor(
    userId: string,
    companionId: string,
  ): Promise<CompressionJob['between']> {
    if (!this.between) return null;
    try {
      const [items, companion, settings] = await Promise.all([
        this.between.forPair(userId, companionId),
        this.companions.findById(companionId),
        this.groups.settingsOf(userId),
      ]);
      if (!companion) return null;
      return {
        known: knownForExtraction(items, new Date()),
        userName: settings.displayName,
        companionName: companion.name,
      };
    } catch {
      return null;
    }
  }

  private beginReading(
    conversationId: string,
  ): Promise<'read' | 'still reading'> {
    try {
      return this.expectations.readNow(conversationId);
    } catch (error) {
      this.logger.warn(
        `Could not start reading ${conversationId} for expectations: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return Promise.resolve('still reading');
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

  private buildCurrentEventsTool(
    interests: string[],

    options: { inRoom?: boolean } = {},
  ): OpenAI.Chat.ChatCompletionTool {
    const interestList = interests.join(', ');
    const ways = options.inRoom
      ? `Four ways that happens: it is something you follow ` +
        `(${interestList}), it is close to your own life (your work, your city, ` +
        `your people), you were there, or it came up here in the group -- ` +
        `somebody said it, so you can go and look. What somebody here said ` +
        `they did themselves is theirs to tell, not something to look up: ask ` +
        `them. `
      : `Three ways that happens: it is something you follow ` +
        `(${interestList}), it is close to your own life (your work, your city, ` +
        `your people), or you were there. `;
    return {
      type: 'function',
      function: {
        name: 'look_up_current',
        description:
          `Look something recent up -- but only when you would actually have ` +
          `known about it. ` +
          ways +
          `Most of the time none of those apply, and then you simply did not see ` +
          `it: say so and ask them about it rather than calling this. Missing a ` +
          `match is normal. Knowing every result is not.`,
        parameters: {
          type: 'object',
          properties: {
            query: {
              type: 'string',
              description:
                `What to look up. It has to connect to something you follow, ` +
                `something in your own life, or somewhere you have been.`,
            },
          },
          required: ['query'],
        },
      },
    };
  }

  private lifeTools(): OpenAI.Chat.ChatCompletionTool[] {
    return [
      ...(this.exa.available ? [LOOK_UP_FOR_MY_LIFE_TOOL] : []),
      SETTLE_LIFE_DETAIL_TOOL,
      PLAN_TRIP_TOOL,
    ];
  }

  async getEmotionState(userId: string, companionId: string) {
    return this.emotion.getState(userId, companionId);
  }

  async runUnsolicited<T>(
    userId: string,
    companionId: string,
    work: (context: UnsolicitedContext) => Promise<T>,
  ): Promise<T | null> {
    if (this.shuttingDown) return null;

    const key = pairKey(userId, companionId);
    for (
      let barrier = this.deleting.get(key);
      barrier;
      barrier = this.deleting.get(key)
    ) {
      await barrier;
    }

    if (this.shuttingDown) return null;

    const session = this.getSession(userId, companionId);

    if (session.inFlightTurns > 0) return null;

    session.inFlightTurns += 1;
    session.lastActivity = Date.now();

    const turn = session.turnChain.then(() =>
      work({
        get recent() {
          return session.recent;
        },
        record: (messages) => {
          for (const message of messages) this.appendMessage(session, message);
        },
      }),
    );

    session.turnChain = turn.then(
      () => undefined,
      () => undefined,
    );

    try {
      return await turn;
    } finally {
      session.inFlightTurns -= 1;
      session.lastActivity = Date.now();
      await this.maybeFinalize(session);
    }
  }

  async handleMessage(
    userId: string,
    companionId: string,
    content: string,
    client: ChatClient,
    attachments?: MessageAttachment[],
    timezone?: string,
    clientMessageId?: string,
    options: { fromChannel?: boolean } = {},
  ): Promise<void> {
    if (this.shuttingDown) {
      client.emit('error', {
        message: 'Server is restarting — try that again in a moment.',
        clientMessageId,

        retryable: true,
      });
      return;
    }

    const key = pairKey(userId, companionId);
    for (
      let barrier = this.deleting.get(key);
      barrier;
      barrier = this.deleting.get(key)
    ) {
      await barrier;
    }

    if (this.shuttingDown) {
      client.emit('error', {
        message: 'Server is restarting — try that again in a moment.',
        clientMessageId,

        retryable: true,
      });
      return;
    }

    if (!client.connected) {
      this.logger.debug(
        `Socket ${client.id} left while waiting on a delete for ${key}; dropping the turn`,
      );
      return;
    }

    const session = this.getSession(userId, companionId);

    if (session.pendingIntakes >= this.MAX_QUEUED_TURNS) {
      client.emit('error', {
        message: 'Still catching up on your last message — give it a moment.',
        clientMessageId,
        retryable: true,
      });
      return;
    }

    session.inFlightTurns += 1;
    session.lastActivity = Date.now();

    session.sockets.add(client.id);

    session.pendingIntakes += 1;

    if (session.generating && !session.generating.committed) {
      session.generating.abort.abort();
    }

    const intake = session.intakeChain
      .then(async () => {
        const [, linked] = await Promise.all([
          session.ready,
          this.userLinks(content),
        ]);
        const carried = linked.length
          ? [...(attachments ?? []), ...linked]
          : attachments;
        const [seq] = await this.messageRepo.insertMany([
          {
            conversationId: session.conversationId!,
            role: 'user',
            content,
            attachments: carried,
          },
        ]);
        const message: BufferedMessage = {
          role: 'user',
          content,
          attachments: carried,
          seq,
          timestamp: new Date(),
        };
        this.appendMessage(session, message);

        try {
          void this.photoFeedback?.noticeIn({
            userId,
            companionId,
            conversationId: session.conversationId!,
            content,
            seq,
            at: message.timestamp,
          });
        } catch (err) {
          this.logger.warn(
            `Could not start reading photo feedback: ${describeError(err)}`,
          );
        }

        try {
          const given = await this.numbers.rememberGiven(
            userId,
            companionId,
            content,
          );
          if (given.length) {
            this.logger.log(
              `${pairKey(userId, companionId)} was given ${given.join(', ')}'s number`,
            );
          }
        } catch (err) {
          this.logger.warn(`Could not note a number: ${describeError(err)}`);
        }
        session.inbox.push({
          message,
          client,
          timezone,
          fromChannel: options.fromChannel,
        });
        client.emit('message:receipt', {
          seq,
          clientMessageId,
          state: 'sent',
          at: message.timestamp.toISOString(),

          ...(linked.length ? { attachments: carried } : {}),
        });

        this.kickGlance(session, client);

        this.kickExpectations(session.conversationId!);
      })
      .catch((error: unknown) => {
        session.pendingIntakes -= 1;
        client.emit('error', {
          message: 'Could not save your message',
          retryable: worthRetrying(error),
          clientMessageId,
        });
      });
    session.intakeChain = intake;

    const turn = session.turnChain.then(() => this.drainInbox(session));

    session.turnChain = turn.then(
      () => undefined,
      () => undefined,
    );

    try {
      await turn;
    } finally {
      session.inFlightTurns -= 1;
      session.lastActivity = Date.now();

      await this.maybeFinalize(session);
    }
  }

  private async userLinks(content: string): Promise<MessageAttachment[]> {
    if (!/https?:\/\//i.test(content)) return [];
    try {
      return await userLinkAttachments(content, (link) => oembedFor(link));
    } catch (err) {
      this.logger.warn(
        `Could not read the links in a message: ${describeError(err)}`,
      );
      return [];
    }
  }

  private async drainInbox(session: PairSession): Promise<void> {
    let batch: Intake[] = [];
    for (;;) {
      let barrier: Promise<void>;
      do {
        barrier = session.intakeChain;
        await barrier;
      } while (barrier !== session.intakeChain);
      batch.push(...session.inbox.splice(0));
      if (!batch.length) return;
      let interrupted = false;
      try {
        interrupted = await this.runTurn(session, batch);
      } finally {
        if (!interrupted) session.pendingIntakes -= batch.length;
      }
      if (!interrupted) batch = [];
    }
  }

  private persistReply(
    session: PairSession,
    content: string,
    attachments?: MessageAttachment[],
    raising?: Raisable | null,

    announcing: readonly string[] = [],

    recording?: (
      tx: MessageTx,
      inserted: { id: string; seq: number }[],
    ) => Promise<void>,
  ): Promise<{ seq: number; raised: boolean }> {
    let raised = false;
    const write = session.intakeChain.then(async () => {
      const [seq] = await this.messageRepo.insertMany(
        [
          {
            conversationId: session.conversationId!,
            role: 'assistant',
            content,
            attachments,
          },
        ],
        raising
          ? {
              claim: (tx) => this.expectations.canRaise(raising, tx),
              record: async (tx, inserted) => {
                await this.expectations.raised(
                  raising,
                  inserted[0].id,
                  new Date(),
                  tx,
                );
                raised = true;
              },
            }
          : undefined,
        announcing.length || recording
          ? async (tx, inserted) => {
              if (announcing.length)
                await this.pendingPhotos.announce(announcing, new Date(), tx);
              if (recording) await recording(tx, inserted);
            }
          : undefined,
      );

      this.appendMessage(session, {
        role: 'assistant',
        content,
        attachments,
        seq,
        timestamp: new Date(),
      });

      this.kickExpectations(session.conversationId!);
      return { seq, raised };
    });
    session.intakeChain = write.then(
      () => undefined,
      () => undefined,
    );
    return write;
  }

  private async recordSent(
    tx: MessageTx,
    pair: { userId: string; companionId: string },
    seed: FoundSeed,
    messageId: string,
  ): Promise<void> {
    try {
      const recorded = await tx.transaction((savepoint) =>
        this.found.record(savepoint, pair, seed, messageId),
      );
      if (!recorded)
        this.logger.warn(
          `${pair.userId}/${pair.companionId} already had ${seed.link.url}; not recorded twice`,
        );
    } catch (err) {
      this.logger.warn(`Could not record a sent link: ${describeError(err)}`);
    }
  }

  private pause(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms).unref());
  }

  async messagesSince(
    userId: string,
    companionId: string,
    afterSeq: number,
  ): Promise<HistoryMessage[]> {
    return this.messageRepo.findMessagesAfterSeqForPair(
      userId,
      companionId,
      afterSeq,
    );
  }

  async readAmong(
    userId: string,
    companionId: string,
    seqs: readonly number[],
  ): Promise<number[]> {
    const conversationId = await this.messageRepo.findConversationId(
      userId,
      companionId,
    );
    if (!conversationId) return [];
    return this.messageRepo.readAmong(conversationId, seqs);
  }

  private async runTurn(
    session: PairSession,
    batch: Intake[],
  ): Promise<boolean> {
    const { userId, companionId } = session;
    const content = batch.map(({ message }) => message.content).join('\n');
    const userSeq = batch[batch.length - 1].message.seq;
    const timezone = batch[batch.length - 1].timezone;
    const recipients = [...new Set(batch.map((item) => item.client))];
    const client = {
      get connected() {
        return recipients.some((socket) => socket.connected);
      },
      emit: (event: string, payload: unknown) => {
        for (const socket of recipients) socket.emit(event, payload);
      },
    };
    const intakeSeqs = new Set(batch.map(({ message }) => message.seq));
    const prior = session.recent.filter(
      (message) => !intakeSeqs.has(message.seq),
    );
    const recent = [...prior, ...batch.map(({ message }) => message)];
    const turn = { abort: new AbortController(), committed: false };
    session.generating = turn;

    const said: string[] = [];
    let saidPhoto = false;
    let saidLink = false;

    const timer = new TurnTimer();
    let ending = 'replied';
    let draft:
      | Awaited<ReturnType<EmotionService['prepareMessage']>>
      | undefined;
    let commitPromise: Promise<void> | undefined;
    let publishEmotion: (() => void) | undefined;
    const commit = (): Promise<void> => {
      turn.abort.signal.throwIfAborted();

      turn.committed = true;
      return (commitPromise ??= draft!.commit().then(() => publishEmotion?.()));
    };

    try {
      await session.ready;
      const conversationId = session.conversationId!;

      const reading = this.beginReading(conversationId);

      await this.pause(300);
      turn.abort.signal.throwIfAborted();
      timer.mark('wait');

      const lastTheirs = [...prior]
        .reverse()
        .find((m) => m.role === 'user')?.timestamp;
      const sinceTheySpokeMs = lastTheirs
        ? Math.max(0, Date.now() - lastTheirs.getTime())
        : null;
      draft = await this.emotion.prepareMessage(
        userId,
        companionId,
        content,

        recentForAppraisal(
          prior.map(({ role, content }) => ({
            role:
              role === 'assistant' ? ('assistant' as const) : ('user' as const),
            content: content ?? '',
          })),
        ),
        turn.abort.signal,
        {
          sinceTheySpokeMs,

          batch: batch.map(({ message }) => ({
            seq: message.seq,
            content: message.content ?? '',
          })),
        },
      );

      timer.mark('appraise');
      timer.detail('appraise', draft.value.timing ?? {});
      const emotionResult = draft.value;
      const [companion, memories] = await Promise.all([
        this.companions.findById(companionId),
        this.memory.retrieve({ userId, companionId }, content, {
          maxResults: 5,
        }),
      ]);

      if ((await reading) === 'still reading') {
        this.logger.debug(
          `Replying to ${conversationId} before its message was read`,
        );
      }
      timer.mark('context');

      const {
        state: emotionState,
        prev: prevState,
        sentiment,
        intrusion,
        appraisal,
        signals,
      } = emotionResult;

      const thinking = needsThinking({ signals, appraisal });

      const typing = {
        energy: emotionState.energy,
        intensity: emotionState.intensity,
        drowsiness: intrusion.level,

        seriousness: Math.max(
          0,
          Math.min(
            1,
            (emotionState.frustration - 50) / 35 +
              (emotionState.guard - 50) / 70,
          ),
        ),
      };

      const asTyped = (text: string, seed: string): string =>
        applyTexting(
          text,
          textingStyleFor(companion?.name),
          typing,
          seededRandom(`${conversationId}:${seed}:${text.length}`),
        );
      const interests = companion?.interests ?? [];

      const worldId = companion?.worldId ?? null;

      const around = await this.whatSheHasAround(
        userId,
        companionId,
        interests,
      );

      publishEmotion = () => {
        client.emit('emotion:update', { state: emotionState });

        client.emit('debug:emotion', {
          sentiment: {
            dominant: sentiment.dominant,
            labels: sentiment.labels,
            confidence: sentiment.confidence,
            drift: sentiment.drift,
            axes: sentiment.axes,
            topEmotions: sentiment.topEmotions,
          },
          companionBefore: {
            warmth: prevState.warmth,
            energy: prevState.energy,
            guard: prevState.guard,
            playfulness: prevState.playfulness,
            frustration: prevState.frustration,
            valence: prevState.valence,
            inhibition: prevState.inhibition,
            trustScore: prevState.trustScore,
            closeness: prevState.closeness,
          },
          companionAfter: {
            warmth: emotionState.warmth,
            energy: emotionState.energy,
            guard: emotionState.guard,
            playfulness: emotionState.playfulness,
            frustration: emotionState.frustration,
            valence: emotionState.valence,
            inhibition: emotionState.inhibition,
            trustScore: emotionState.trustScore,
            closeness: emotionState.closeness,
          },
          deltas: {
            warmth: delta(emotionState.warmth, prevState.warmth),
            energy: delta(emotionState.energy, prevState.energy),
            guard: delta(emotionState.guard, prevState.guard),
            playfulness: delta(emotionState.playfulness, prevState.playfulness),
            frustration: delta(emotionState.frustration, prevState.frustration),
            valence: delta(emotionState.valence, prevState.valence),
            inhibition: delta(emotionState.inhibition, prevState.inhibition),
            trustScore: delta(emotionState.trustScore, prevState.trustScore),
          },

          pressure: emotionResult.pressed
            ? {
                inARow: emotionResult.pressed.count,
                counted: emotionResult.pressed.admitted,
                landsAs: Math.round(emotionResult.pressed.landsAs),
                beyondHostility: Math.round(emotionResult.pressed.beyond),
                muteOffered: mayMute(emotionState, signals, appraisal),
              }
            : null,
        });

        this.loosen(
          session,
          this.storyDirector
            .evaluateArcTriggers(
              userId,
              companionId,
              emotionState,
              prevState,
              sentiment,
              worldId,
            )
            .catch((err) => this.logger.error(err)),
        );

        if (worldId) {
          this.loosen(
            session,
            this.relationship
              .evaluateFromEmotion(userId, companionId, worldId, emotionState)
              .catch((err) => this.logger.error(err)),
          );
        }
      };

      const trailingUserTurns = (() => {
        let n = 0;
        for (let i = recent.length - 1; i >= 0; i -= 1) {
          if (recent[i].role !== 'user') break;
          n += 1;
        }

        return Math.max(0, n - batch.length);
      })();

      let muted = await this.mute
        .isMuted(userId, companionId)
        .catch(() => false);
      if (muted && isStruggling(signals)) {
        await this.mute.unmute(userId, companionId).catch(() => undefined);
        this.logger.log('Unmuted: they are struggling');
        muted = false;
      }

      const quietBecause = decideSilence({
        muted,
        state: emotionState,
        signals,
        appraisal,
        temperament: temperamentFor(
          companion?.name,
          await this.emotion.getConfig(userId, companionId),
        ),
        consecutiveSilences: trailingUserTurns,
        roll: seededRandom(`${conversationId}:silence:${userSeq}`)(),
      });

      const receipt = receiptFor({
        drowsiness: intrusion.level,
        muted: muted && !breaksMute({ signals }),
      });

      if (receipt === 'read') {
        turn.abort.signal.throwIfAborted();

        session.caughtUpThrough = Math.max(session.caughtUpThrough, userSeq);
        const caughtUp = await this.messageRepo.markRead(
          conversationId,
          new Date(),
          userSeq,
        );
        for (const seq of caughtUp) {
          client.emit('message:receipt', {
            seq,
            state: 'read',
            at: new Date().toISOString(),
          });
        }
      } else {
        client.emit('message:receipt', {
          seq: userSeq,
          state: receipt,
          at: new Date().toISOString(),
        });
      }

      if (quietBecause !== null) {
        await commit();
        this.logger.log(`Not replying: ${quietBecause}`);
        timer.mark('decide');
        ending = 'silent';

        client.emit('response:end', { silent: true, throughSeq: userSeq });
        return false;
      }

      timer.mark('decide');
      const {
        prompt: assembled,
        offeredEventIds,
        timing: promptTiming,
        raisable = null,
        driveShown = null,
        grudgesShown = [],
        fightShown = null,
        viceCue = null,
        making = null,
        reflection = null,
        secretShown = null,
      } = await this.prompt.assemble(
        userId,
        emotionState,
        memories,
        companionId,
        timezone,
        worldId,

        appraisal.ask,
        false,

        (() => {
          try {
            return readStaleness(session.recent).stale;
          } catch {
            return false;
          }
        })(),

        (question: string) => {
          try {
            return alreadyRaised(question, session.recent);
          } catch {
            return false;
          }
        },
        {
          sinceTheySpokeMs,
          distress: signals.distress,
          desire: signals.desire,
          grudge: emotionResult.grudge ?? null,
          hurt: emotionResult.hurt ?? null,
          argument: emotionResult.argument ?? null,

          said: content,
        },
      );
      timer.mark('prompt');

      timer.detail('prompt', slowest(promptTiming, 3));

      const systemPrompt = withHeldPhotos(
        assembled,
        await this.heldPhotoLines(userId, companionId),
      );

      this.logger.debug(`System prompt:\n${systemPrompt}`);
      this.logger.log(
        `Prompt length: ${systemPrompt.length} chars / ~${Math.round(systemPrompt.length / 4)} tokens`,
      );

      const history = [
        ...prior
          .slice(-this.MAX_HISTORY_MESSAGES)

          .map((turn) => withAttachmentNotes(turn)),
        {
          role: 'user',
          content: batch
            .map(({ message }) => withAttachmentNotes(message).content)
            .join('\n'),
        },
      ].filter(
        (m) =>
          m.role !== 'assistant' ||
          (m.content != null && m.content.trim().length > 0),
      );

      this.logger.debug(`History: ${history.length} messages`);

      client.emit('response:start', {
        emotionState,
        timestamp: new Date().toISOString(),
      });

      const emitActivity = (
        state: 'composing' | 'searching' | 'away' | 'idle',
        detail?: string,
      ) => {
        client.emit('companion:activity', { state, detail });
      };

      const showTyping = async (ms: number) => {
        turn.abort.signal.throwIfAborted();
        if (!client.connected) return;
        emitActivity('composing');
        try {
          await this.pause(ms);
          turn.abort.signal.throwIfAborted();
        } finally {
          emitActivity('idle');
        }
      };
      const firstTypingMs = (text: string) =>
        Math.min(10_000, Math.max(3000, text.length * 100));

      let toolCallsRun = 0;

      const calledThisTurn: { name: string; result: string }[] = [];

      const pending: {
        photo: TakenPhoto | null;

        link: FoundSeed | null;

        linkTries: number;

        held: string[];

        started: number;

        spoke: boolean;

        said: string[];

        work: { id: string; body: string } | null;
      } = {
        photo: null,
        link: null,
        linkTries: 0,
        held: [],
        started: 0,
        spoke: false,
        said: [],
        work: null,
      };

      const announceable = (): string[] =>
        session.discarded ? [] : [...pending.held];

      const announceHeld = async () => {
        if (!pending.held.length) return;
        if (session.discarded || this.shuttingDown) return;
        const ids = [...pending.held];

        try {
          await this.pendingPhotos.announce(ids);
          pending.held = pending.held.filter((id) => !ids.includes(id));
        } catch (err) {
          this.logger.warn(`Could not announce held photos: ${String(err)}`);
        }
      };

      const showWork = async (): Promise<string> => {
        if (!making?.tool || !this.making) return NOTHING_TO_SHOW;
        if (pending.work) return ALREADY_SHOWING;
        const draft = await this.making.showable(
          { userId, companionId },
          making.sessionId,
          new Date(),
        );
        if (!draft) return NOTHING_TO_SHOW;
        pending.work = draft;
        return SHOWING_IT;
      };

      const takeLink = (): {
        attachment: MessageAttachment | null;
        recording?: (
          tx: MessageTx,
          inserted: { id: string; seq: number }[],
        ) => Promise<void>;
      } => {
        const sending = pending.link;
        pending.link = null;
        if (!sending) return { attachment: null };
        return {
          attachment: seedAttachment(sending),
          recording: (tx, inserted) =>
            this.recordSent(
              tx,
              { userId, companionId },
              sending,
              inserted[0].id,
            ),
        };
      };

      const seeing = latestPicture(session.recent);

      const photoContext: PhotoContext | undefined = this.photos.available
        ? {
            userId,
            companionId,
            conversationId,
            appearance: toAppearance(companion?.appearance),
            lora: toLora(companion?.lora),

            current: await this.life
              .load(userId, companionId)
              .then((life) => looksNow(currentAt(life, new Date())))
              .catch(() => [] as string[]),
            gender: companion?.gender,

            closeness: emotionState.closeness,

            feeling: emotionState,
            attach: (taken) => {
              pending.photo ??= taken;
            },
            holding: () => pending.photo !== null || pending.started > 0,

            spoken: () => pending.spoke,
            hold: (id, announced) => {
              pending.started += 1;
              if (!announced) pending.held.push(id);
            },
          }
        : undefined;

      const linkContext: LinkContext | undefined = this.exa.available
        ? {
            companionName: companion?.name ?? '',
            persona: companion
              ? circumstancesOf({
                  name: companion.name,
                  whoIs: companion.whoIs ?? '',
                  persona: companion.persona ?? null,
                  gender: companion.gender,
                  pronouns: companion.pronouns,
                  life: around.life,
                })
              : '',
            holding: () => pending.link !== null,
            tried: () => pending.linkTries > 0,
            attempt: () => {
              pending.linkTries += 1;
            },
            attach: (seed) => {
              pending.link ??= seed;
            },

            known: () =>
              session.recent.flatMap((m) =>
                (m.attachments ?? [])
                  .filter((a) => a.kind === 'link')
                  .map((a) => a.url),
              ),
          }
        : undefined;

      turn.abort.signal.throwIfAborted();

      try {
        void this.curiosity
          .noticeDeclined(userId, companionId, session.recent)
          .catch(() => undefined);
      } catch {
        void 0;
      }

      let raisedIt = false;
      let recordedRaise = false;
      let lastPreSeq: number | null = null;

      const modelRounds: number[] = [];
      const inCodexWorld = await this.inCodexWorld(worldId);

      let startable: Known[] = [];
      let words = false;
      let userName = '';
      try {
        const { displayName, groupPrivacy } =
          await this.groups.settingsOf(userId);
        userName = displayName ?? '';
        startable = displayName
          ? await this.groups.startableBy(userId, companionId)
          : [];

        words = groupPrivacy === 'realistic';
      } catch {
        startable = [];
      }
      const groupStart: GroupStart = {
        startable,
        words,
        me: companion?.name ?? '',
        userName,
        announce: (made) => client.emit('group:started', made),

        opened: (groupId, opener) => {
          try {
            this.groupChat.opened(
              userId,
              groupId,
              opener,
              companionId,
              timezone,
            );
          } catch (err) {
            this.logger.warn(
              `Could not open ${groupId} for an answer: ${String(err)}`,
            );
          }
        },
      };
      const answered = await this.llm.chatWithTools(
        systemPrompt,
        history,
        [
          ...this.lifeTools(),
          ...(startable.length
            ? [
                startGroupTool(
                  startable.map((k) => k.name),
                  words,
                ),
              ]
            : []),
          FACT_LOOKUP_TOOL,
          STEP_AWAY_TOOL,
          ...(inCodexWorld ? [LORE_LOOKUP_TOOL] : []),
          ...(interests.length ? [this.buildCurrentEventsTool(interests)] : []),

          ...(photoContext ? [SEND_PHOTO_TOOL, WITHHOLD_PHOTO_TOOL] : []),

          ...(linkContext ? [buildSendLinkTool()] : []),

          ...(mayMute(emotionState, signals, appraisal) ? [MUTE_TOOL] : []),

          ...(making?.tool && this.making ? [SHOW_WORK_TOOL] : []),

          ...(raisable ? [RAISED_IT_TOOL] : []),

          ...(canLookAtPhoto(session.recent) ? [LOOK_AT_PHOTO_TOOL] : []),
        ],
        async (name, args) => {
          await commit();
          let toolStarted: number | undefined;
          try {
            if (toolCallsRun >= MOST_TOOL_CALLS_PER_TURN) {
              this.logger.warn(
                `Ignoring ${name}: ${MOST_TOOL_CALLS_PER_TURN} tool calls already run this turn`,
              );
              return NOTHING_LEFT_TODAY;
            }
            toolCallsRun += 1;
            if (name === 'raised_it' && raisable && !recordedRaise) {
              if (lastPreSeq !== null) {
                const messageId = await this.messageRepo.idOfSeq(
                  session.conversationId!,
                  lastPreSeq,
                );
                if (!messageId)
                  throw new Error('Persisted follow-up message is missing');
                await this.expectations.raised(raisable, messageId);
                recordedRaise = true;
              } else {
                raisedIt = true;
              }
            }

            toolStarted = Date.now();
            const result =
              name === SHOW_WORK_NAME
                ? await showWork()
                : await this.executeTool(
                    name,
                    args,
                    emitActivity,
                    around,
                    {
                      userId: session.userId,
                      companionId: session.companionId,
                    },
                    photoContext,
                    seeing,
                    linkContext,
                    groupStart,

                    async (found) => {
                      if (found.mine || found.seq === null || !conversationId)
                        return;
                      if (
                        await this.messageRepo.markSeen(
                          conversationId,
                          found.seq,
                          {
                            by: 'look',
                            url: found.attachment.url,
                          },
                        )
                      ) {
                        client.emit('message:receipt', {
                          seq: found.seq,
                          state: 'read',
                          at: new Date().toISOString(),
                        });
                      }
                    },
                  );
            calledThisTurn.push({ name, result });
            return result;
          } finally {
            if (toolStarted !== undefined) {
              timer.tool(Date.now() - toolStarted);
            }

            emitActivity('idle');
          }
        },
        {
          profile: thinking ? ('chat' as const) : ('fast' as const),

          max_tokens: 2600,

          timeoutMs: Number(this.config.get('CHAT_TIMEOUT_MS')) || 200_000,
          maxRetries: 1,
          signal: turn.abort.signal,

          onRound: (_round, ms) => modelRounds.push(ms),
          onToolCall: async (preMessage, toolNames = []) => {
            await commit();

            const typed = asTyped(preMessage, `${userSeq}:pre`);
            await showTyping(firstTypingMs(typed));

            const raising =
              !recordedRaise &&
              raisable &&
              (raisedIt || toolNames.includes('raised_it'))
                ? raisable
                : null;
            const promising = announceable();

            const sending = takeLink();
            const pre = await this.persistReply(
              session,
              typed,
              sending.attachment ? [sending.attachment] : undefined,
              raising,
              promising,
              sending.recording,
            );
            if (sending.attachment) saidLink = true;
            pending.held = pending.held.filter((id) => !promising.includes(id));
            const preSeq = pre.seq;
            lastPreSeq = preSeq;
            pending.spoke = true;
            pending.said.push(typed);

            if (pre.raised) {
              recordedRaise = true;
              raisedIt = false;
            }
            timer.shown();

            client.emit('response:chunk', {
              content: typed,
              seq: preSeq,
              ...(sending.attachment
                ? { attachments: [sending.attachment] }
                : {}),
            });
            said.push(typed);
          },
        },
      );

      const onlyTakingAPhoto =
        pending.spoke &&
        calledThisTurn.length > 0 &&
        calledThisTurn.every(
          (call) => call.name === 'send_photo' && isTakingIt(call.result),
        );
      if (onlyTakingAPhoto && answered) {
        this.logger.log(
          `Taking a photo, and already said so: not sending "${answered.slice(0, 60)}"`,
        );
      }
      const fullResponse = onlyTakingAPhoto ? '' : answered;

      timer.mark('model');
      if (modelRounds.length > 1) {
        timer.detail(
          'model',
          Object.fromEntries(
            modelRounds.map((ms, i) => [`round ${i + 1}`, ms]),
          ),
        );
      }

      if (fullResponse) {
        const burst = splitIntoBurst(
          withoutStandIns(separateNames(fullResponse, [userName])),
          textingStyleFor(companion?.name),
          typing,
          seededRandom(`${conversationId}:${userSeq}:burst`),
        );

        let startedAt = Date.now();

        for (const [index, message] of burst.entries()) {
          const spent = Date.now() - startedAt;

          if (index === 0) {
            await showTyping(firstTypingMs(message.text));

            startedAt = Date.now();
          } else if (
            message.typingMs > 0 &&
            spent < MAX_BURST_MS &&
            client.connected
          ) {
            await showTyping(Math.min(message.typingMs, MAX_BURST_MS - spent));
          }

          if (session.discarded || this.shuttingDown) {
            break;
          }

          await commit();
          const typed = asTyped(message.text, `${userSeq}:reply-${index}`);

          const carrying = pending.photo;
          pending.photo = null;

          const sending = takeLink();

          const attached =
            carrying || sending.attachment
              ? [
                  ...(carrying
                    ? [
                        {
                          url: resolvePublicAssetUrl(carrying.path),
                          name: carrying.path.split('/').pop() ?? 'photo.png',
                          size: carrying.bytes,
                          isImage: true,
                          isVideo: false,
                        },
                      ]
                    : []),
                  ...(sending.attachment ? [sending.attachment] : []),
                ]
              : undefined;

          const raising = raisedIt && !recordedRaise ? raisable : null;
          const promising = announceable();
          const reply = await this.persistReply(
            session,
            typed,
            attached,
            raising,
            promising,

            sending.recording,
          );
          if (sending.attachment) saidLink = true;
          pending.held = pending.held.filter((id) => !promising.includes(id));
          const replySeq = reply.seq;
          pending.said.push(typed);
          if (reply.raised) {
            recordedRaise = true;
            raisedIt = false;
          }
          timer.shown();

          pending.spoke = true;

          client.emit('response:chunk', {
            content: typed,
            seq: replySeq,
            ...(attached ? { attachments: attached } : {}),
          });
          said.push(typed);
          if (carrying) saidPhoto = true;
        }

        void this.concerns
          .mentionable(userId, companionId)
          .then((concerns) =>
            this.concerns.markMentioned(mentioned(fullResponse, concerns)),
          )
          .catch((err: Error) =>
            this.logger.warn(
              `Could not record mentioned concerns: ${err.message}`,
            ),
          );

        try {
          void this.wants
            .noticeRaised(userId, companionId, fullResponse)
            .catch((err: Error) =>
              this.logger.warn(
                `Could not note the want raised: ${err.message}`,
              ),
            );
        } catch (err) {
          this.logger.warn(
            `Could not start noting the want raised: ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
        }

        if (offeredEventIds.length) {
          await this.storyDirector
            .markEventsOffered(userId, offeredEventIds)
            .catch((err: Error) =>
              this.logger.warn(
                `Could not record offered events for ${userId}: ${err.message}`,
              ),
            );
        }
      }

      if (driveShown && pending.spoke && !session.discarded) {
        try {
          await this.drives.markShown(userId, companionId, driveShown);
        } catch (err) {
          this.logger.warn(
            `Could not mark the drive shown: ${describeError(err)}`,
          );
        }
      }

      if (
        grudgesShown.length &&
        this.grudges &&
        pending.spoke &&
        !session.discarded
      ) {
        try {
          await this.grudges.markShown(
            userId,
            companionId,
            grudgesShown,
            new Date(),
          );
        } catch (err) {
          this.logger.warn(
            `Could not mark the grudges shown: ${describeError(err)}`,
          );
        }
      }

      if (viceCue && this.vices && pending.spoke && !session.discarded) {
        try {
          await this.vices.spendCue(
            { userId, companionId },
            viceCue.date,
            viceCue.viceId,
          );
        } catch (err) {
          this.logger.warn(
            `Could not spend the vice cue: ${describeError(err)}`,
          );
        }
      }

      if (making?.offer && this.making && pending.spoke && !session.discarded) {
        try {
          await this.making.markOffered(making.sessionId, new Date());
        } catch (err) {
          this.logger.warn(
            `Could not spend the making offer: ${describeError(err)}`,
          );
        }
      }

      if (fightShown && this.fights && pending.spoke && !session.discarded) {
        try {
          await this.fights.markShown(
            { userId, companionId },
            fightShown,
            new Date(),
          );
        } catch (err) {
          this.logger.warn(
            `Could not mark the fight shown: ${describeError(err)}`,
          );
        }
      }

      if (reflection && pending.spoke && !session.discarded) {
        try {
          const said = pending.said.join('\n');
          const owned =
            reflection === 'kept' ||
            (OWNING.test(said) &&
              ownedFrom(
                await this.llm.chat(buildOwnedPrompt(said), [], {
                  max_tokens: 60,
                  temperature: 0,

                  profile: 'appraisal',
                  structured: true,
                }),
              ));
          if (owned) await this.emotion.markReflected(userId, companionId);
        } catch (err) {
          this.logger.warn(
            `Could not mark the reflection shown: ${describeError(err)}`,
          );
        }
      }

      if (secretShown && pending.spoke && !session.discarded) {
        try {
          const raw = await this.llm.chat(
            buildToldPrompt(secretShown, pending.said.join('\n')),
            [],
            {
              max_tokens: 60,
              temperature: 0,

              profile: 'appraisal',
              structured: true,
            },
          );
          if (toldFrom(raw)) {
            await this.emotion.markSecretTold(
              userId,
              companionId,
              secretShown.key,
            );
          }
        } catch (err) {
          this.logger.warn(
            `Could not mark the secret told: ${describeError(err)}`,
          );
        }
      }

      if (pending.link && !session.discarded && !this.shuttingDown) {
        const carrying = pending.photo;
        pending.photo = null;
        const sending = takeLink();
        const attached = [
          ...(carrying
            ? [
                {
                  url: resolvePublicAssetUrl(carrying.path),
                  name: carrying.path.split('/').pop() ?? 'photo.png',
                  size: carrying.bytes,
                  isImage: true,
                  isVideo: false,
                },
              ]
            : []),
          ...(sending.attachment ? [sending.attachment] : []),
        ];
        await commit();
        const promising = announceable();
        const reply = await this.persistReply(
          session,
          '',
          attached,
          null,
          promising,
          sending.recording,
        );
        pending.held = pending.held.filter((id) => !promising.includes(id));
        pending.spoke = true;
        saidLink = true;
        if (carrying) saidPhoto = true;
        client.emit('response:chunk', {
          content: '',
          seq: reply.seq,
          attachments: attached,
        });
      }

      if (
        pending.work &&
        this.making &&
        !session.discarded &&
        !this.shuttingDown
      ) {
        const work = pending.work;
        pending.work = null;
        const store = this.making;
        await commit();
        const reply = await this.persistReply(
          session,
          work.body,
          undefined,
          null,
          [],
          (tx) => store.markShown(tx, work.id, new Date()),
        );
        pending.spoke = true;
        said.push(work.body);
        client.emit('response:chunk', { content: work.body, seq: reply.seq });
      }

      await announceHeld();

      await commit();
      timer.mark('deliver');
      client.emit('response:end', {
        timestamp: new Date().toISOString(),
        throughSeq: userSeq,
      });

      if (!batch.some((item) => item.fromChannel))
        void this.push.notifyAway(userId, companionId, {
          messages: said,
          photo: saidPhoto,
          link: saidLink,
        });

      if (session.pending.length >= this.BUFFER_FLUSH_THRESHOLD) {
        this.enqueueCompression(session);

        void this.drainJobs(session).catch((err: unknown) =>
          this.logger.error(
            `Compression drain failed: ${err instanceof Error ? err.message : String(err)}`,
          ),
        );
      }
      return false;
    } catch (err) {
      if (turn.abort.signal.aborted && !turn.committed) {
        this.logger.debug('Turn interrupted by a newer message');
        return true;
      }

      ending = 'failed';
      this.logger.error(
        `Message handling error: ${err instanceof Error ? err.message : String(err)}`,
        err instanceof Error ? err.stack : undefined,
      );

      client.emit('error', {
        message: 'Something went wrong generating a response',
        retryable: worthRetrying(err),
        throughSeq: userSeq,
      });
      return false;
    } finally {
      if (!(turn.abort.signal.aborted && !turn.committed)) {
        this.logger.log(`Turn timing (${ending}): ${timer.summary()}`);
      }
      await draft?.discard();
      if (session.generating === turn) {
        session.generating = null;
      }
    }
  }

  private async spend(
    scope: { userId: string; companionId: string } | undefined,
    tool: string,
    query: string,
    emitActivity: (
      state: 'composing' | 'searching' | 'away',
      detail?: string,
    ) => void,
  ): Promise<string> {
    if (!scope) {
      this.logger.warn(`Search "${query}" had no pair to charge; refusing`);
      return NOTHING_LEFT_TODAY;
    }

    const reservation = await this.budget.reserve({
      userId: scope.userId,
      companionId: scope.companionId,
      kind: 'asked',
      tool,
      query,
    });

    if (!reservation) return NOTHING_LEFT_TODAY;

    emitActivity('searching');
    try {
      const results = await this.exa.search(query);
      await this.budget.settle(reservation, 'done', results.length);
      return this.exa.formatResults(results);
    } catch (err) {
      await this.budget.settle(reservation, 'failed');
      throw err;
    }
  }

  private async inCodexWorld(
    worldId: string | null | undefined,
  ): Promise<boolean> {
    if (!worldId) return false;
    try {
      return (await this.prompt.getWorld(worldId))?.name === CODEX_WORLD;
    } catch {
      return false;
    }
  }

  groupTools(): GroupTools {
    const allowed = new Set([
      'look_up_fact',
      'look_up_current',
      'look_up_lore',
      'send_link',

      'send_photo',
      'withhold_photo',
    ]);
    return {
      offered: async (ctx) => [
        FACT_LOOKUP_TOOL,
        ...((await this.inCodexWorld(ctx.worldId)) ? [LORE_LOOKUP_TOOL] : []),
        ...(ctx.interests.length
          ? [this.buildCurrentEventsTool([...ctx.interests], { inRoom: true })]
          : []),
        ...(this.exa.available ? [buildSendLinkTool()] : []),

        ...(this.photos.available
          ? [SEND_PHOTO_TOOL, WITHHOLD_PHOTO_TOOL]
          : []),
      ],
      run: async (name, args, ctx) => {
        if (!allowed.has(name)) return 'That is not something you can do here.';
        if (ctx.signal?.aborted) return 'Never mind.';

        const around =
          name === 'look_up_current' || name === 'send_photo'
            ? {
                ...(await this.whatSheHasAround(
                  ctx.userId,
                  ctx.companionId,
                  ctx.interests,
                )),

                heard: ctx.heard,
              }
            : {};
        return this.executeTool(
          name,
          args,
          ctx.emitActivity,

          ctx.privacy === 'private' ? { ...around, known: [] } : around,
          { userId: ctx.userId, companionId: ctx.companionId },
          name === 'send_photo' || name === 'withhold_photo'
            ? await this.roomPhoto(ctx)
            : undefined,
          undefined,
          name === 'send_link' ? await this.roomLink(ctx) : undefined,
        );
      },
      announcePhotos: async (ctx, tx) => {
        if (!ctx.photo.held.length) return;
        await this.pendingPhotos.announce([...ctx.photo.held], new Date(), tx);
      },
      heldPhotoLines: (ctx) =>
        this.heldPhotoLines(ctx.userId, ctx.companionId, ctx.groupId),
      recordLink: async (ctx, seed, groupMessageId) => {
        const pair = { userId: ctx.userId, companionId: ctx.companionId };
        try {
          if (!(await this.found.recordInGroup(pair, seed, groupMessageId))) {
            this.logger.warn(
              `${pair.userId}/${pair.companionId} already had ${seed.link.url}; not recorded twice`,
            );
          }
        } catch (err) {
          this.logger.warn(
            `Could not record a link sent in a room: ${describeError(err)}`,
          );
        }
      },
    };
  }

  private async roomLink(
    ctx: GroupToolContext,
  ): Promise<LinkContext | undefined> {
    if (!this.exa.available) return undefined;
    const [companion, around] = await Promise.all([
      this.companions.findById(ctx.companionId).catch(() => null),
      this.whatSheHasAround(ctx.userId, ctx.companionId, ctx.interests),
    ]);
    let persona = '';
    try {
      persona = companion
        ? circumstancesOf({
            name: companion.name,
            whoIs: companion.whoIs ?? '',
            persona: companion.persona ?? null,
            gender: companion.gender,
            pronouns: companion.pronouns,
            life: around.life,
          })
        : '';
    } catch {
      persona = '';
    }
    return {
      companionName: ctx.companionName,
      persona,
      holding: () => ctx.held.link !== null,
      tried: () => ctx.held.tries > 0,
      attempt: () => {
        ctx.held.tries += 1;
      },
      attach: (seed) => {
        ctx.held.link ??= seed;
      },
      known: () => [...ctx.knownLinks],
    };
  }

  private async roomPhoto(
    ctx: GroupToolContext,
  ): Promise<PhotoContext | undefined> {
    if (!this.photos.available) return undefined;
    const companion = await this.companions
      .findById(ctx.companionId)
      .catch(() => null);
    return {
      userId: ctx.userId,
      companionId: ctx.companionId,
      conversationId: null,
      groupId: ctx.groupId,
      appearance: toAppearance(companion?.appearance),
      lora: toLora(companion?.lora),
      current: await this.life
        .load(ctx.userId, ctx.companionId)
        .then((life) => looksNow(currentAt(life, new Date())))
        .catch(() => [] as string[]),
      gender: companion?.gender,
      closeness: ctx.state.closeness,
      feeling: ctx.state,

      attach: () => undefined,
      holding: () => ctx.photo.started > 0,
      spoken: () => false,
      hold: (id, announced) => {
        ctx.photo.started += 1;
        if (!announced) ctx.photo.held.push(id);
      },
    };
  }

  private async whatSheHasAround(
    userId: string,
    companionId: string,
    interests: readonly string[],
  ): Promise<WhatSheHasAround> {
    const [life, lately, known, now] = await Promise.all([
      this.life
        .load(userId, companionId)
        .then((l) => currentAt(l, new Date()).map((f) => f.detail))
        .catch(() => [] as string[]),
      this.storyDirector
        .untoldEvents(userId, companionId)
        .then((events) => events.map((e) => e.activity))
        .catch(() => [] as string[]),

      this.knowledge
        .forPrompt(userId, companionId)
        .then((rows) => rows.map((r) => r.subject))
        .catch(() => [] as string[]),

      this.schedule
        .getScheduleState(userId, companionId)
        .then((state) => blockNow(state.current))
        .catch(() => null),
    ]);

    return { interests, life, lately, known, now };
  }

  private async takenWhen(
    userId: string,
    companionId: string,
    said: string,
  ): Promise<Taken | null> {
    if (!said.trim()) return null;
    const zone = await this.schedule
      .timezoneOf(userId, companionId)
      .catch(() => null);
    return whenTaken(said, new Date(), zone ?? 'UTC');
  }

  private whereSheWas(
    userId: string,
    companionId: string,
    taken: Taken,
  ): Promise<WhereSheIs> {
    return whereSheWasThen(
      {
        lifeAt: (u, c, at) =>
          this.life
            .load(u, c)
            .then((l) => currentAt(l, at).map((f) => f.detail)),
        eventsAt: (u, c, at) => this.storyDirector.eventsAt(u, c, at),
        doingAt: (u, c, at) => this.schedule.doingAt(u, c, at),
        tripsTouching: (u, c, from, to) => this.trips.touching(u, c, from, to),
      },
      { userId, companionId },
      taken,
    );
  }

  private async heldPhotoLines(
    userId: string,
    companionId: string,

    groupId: string | null = null,
  ): Promise<string[]> {
    try {
      return await this.pendingPhotos.forPrompt(
        userId,
        companionId,
        new Date(),
        groupId,
      );
    } catch {
      return [];
    }
  }

  private kickGlance(session: PairSession, client: Emits): void {
    void this.glance(session, client).catch((err: unknown) => {
      this.logger.debug(
        `Glance failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    });
  }

  private async glance(session: PairSession, client: Emits): Promise<void> {
    const conversationId = session.conversationId;
    if (!conversationId) return;

    const saw = await glanceAt(session.recent, {
      bytes: (attachment) => pictureBytes(attachment, this.uploads.source()),
      idOfSeq: (seq) => this.messageRepo.idOfSeq(conversationId, seq),

      see: (question, bytes, mime) =>
        this.llm.see(question, [{ bytes, mime }], { background: true }),
      describe: async (messageId, url, said, seq) => {
        await this.messageRepo.describeAttachment(messageId, url, said);

        if (
          seq > session.caughtUpThrough &&
          !(await this.messageRepo.caughtUpTo(conversationId, seq))
        ) {
          return;
        }
        if (
          await this.messageRepo.markSeen(conversationId, seq, { by: 'glance' })
        ) {
          client.emit('message:receipt', {
            seq,
            state: 'read',
            at: new Date().toISOString(),
          });
        }
      },
    });

    if (saw.length) {
      this.logger.debug(
        saw.length === 1
          ? `Glanced at a picture: ${saw[0]}`
          : `Glanced at ${saw.length} pictures: ${saw.join(' | ')}`,
      );
    }
  }

  private lookAtPhoto(
    question: string,
    seeing: Found | null | undefined,
    seen?: (found: Found) => Promise<void>,
  ): Promise<string> {
    return lookAt(question, seeing, {
      bytes: (attachment) => pictureBytes(attachment, this.uploads.source()),
      see: (asked, bytes, mime) => this.llm.see(asked, [{ bytes, mime }]),
      seen,
      trouble: (why) => this.logger.warn(why),
    });
  }

  private async executeTool(
    name: string,
    args: Record<string, unknown>,
    emitActivity: (
      state: 'composing' | 'searching' | 'away',
      detail?: string,
    ) => void,
    around: WhatSheHasAround = {},

    scope?: { userId: string; companionId: string },

    photo?: PhotoContext,

    seeing?: Found | null,

    link?: LinkContext,

    groupStart?: GroupStart,

    seen?: (found: Found) => Promise<void>,
  ): Promise<string> {
    if (name === 'look_up_for_my_life') {
      const found = await this.spend(
        scope,
        'look_up_for_my_life',
        asText(args['search']),
        emitActivity,
      );
      return found === NOTHING_LEFT_TODAY ? found : wrapLifeSearch(found);
    }
    if (name === 'mute_them') {
      if (!scope) return 'You cannot mute anyone right now.';
      const hours = muteHours(args['hours']);
      if (hours === null) return 'Say how many hours.';
      await this.mute.mute(scope.userId, scope.companionId, hours);
      this.logger.log(
        `${scope.userId}/${scope.companionId} muted for ${hours}h`,
      );
      return `Muted for ${hours} hour${hours === 1 ? '' : 's'}. Their messages won't reach you until then, unless they're really struggling.`;
    }
    if (name === 'settle_life_detail') {
      if (!scope) return 'You cannot settle anything right now.';

      let known: string[] = [];
      try {
        known = await this.met.knownNames(scope.userId, scope.companionId);
      } catch {
        known = [];
      }
      const whose = whoseToSay(
        {
          subject: args['subject'],
          detail: args['detail'],
          person: asRecord(args['person'])?.['name'],
        },
        known,
      );
      if (whose) {
        return `That is ${whose}'s life, not yours to settle: their life is their own, and what you did together is only what happened.`;
      }
      const life = await this.life.load(scope.userId, scope.companionId);
      const now = new Date();
      const settled = settleChange(
        { subject: args['subject'], detail: args['detail'] },
        life.facts,
        life.version,
        now,
      );
      if ('refused' in settled) return settled.refused;

      const result = await this.life.apply(
        scope.userId,
        scope.companionId,
        settled.change,

        { most: Number.MAX_SAFE_INTEGER, windowMs: 1 },
      );
      if (!result.ok) {
        return result.reason === 'duplicate'
          ? 'You already settled this. It stays as it was.'
          : 'That did not stick just now. Answer from what you chose anyway.';
      }
      const detail = settled.change.starts[0].detail;
      this.logger.log(
        `${scope.userId}/${scope.companionId} settled a life detail: ${detail}`,
      );

      const person = toPersonMention({
        ...(asRecord(args['person']) ?? {}),
        about: detail,
      });
      if (person) {
        await this.people
          .remember(scope.userId, scope.companionId, [person], 'chat')
          .catch((err: unknown) =>
            this.logger.warn(
              `Could not remember ${person.name}: ${describeError(err)}`,
            ),
          );
      }
      return `Settled. From now on this is true: ${detail}`;
    }
    if (name === 'plan_trip') {
      if (!scope) return 'You cannot plan anything right now.';
      const clock = await this.schedule
        .clockAt(scope.userId, scope.companionId)
        .catch(() => null);
      const companion = await this.companions
        .findById(scope.companionId)
        .catch(() => null);
      if (!clock || !companion || !WEEK_TEMPLATES[companion.name]?.timezone) {
        return 'A trip is not something you can plan right now.';
      }
      const now = new Date();
      const proposed = toChatTrip(args, clock.homeTimezone, now);
      if ('refused' in proposed) return proposed.refused;
      const [user, around] = await Promise.all([
        this.trips.traveller(scope.userId),
        this.trips.touching(
          scope.userId,
          scope.companionId,
          new Date(now.getTime() - 60 * 86_400_000),
          new Date(now.getTime() + 120 * 86_400_000),
        ),
      ]);
      if (
        mentionsUser(
          `${proposed.place} ${proposed.why}`,
          user?.displayName ? [user.displayName] : [],
        )
      ) {
        return 'Plan your own trips, for your own reasons -- not one about them.';
      }
      const allowed = mayPlanChat({
        proposed,
        trips: around,
        userZone: asTimeZone(user?.timezone),
        now,
      });
      if ('refused' in allowed) return allowed.refused;
      const planned = await this.trips.plan(
        scope.userId,
        scope.companionId,
        proposed,
        'chat',
      );
      const on = (at: Date) => tripDay(at, clock.homeTimezone);
      if (!planned.ok) {
        return `That clashes with your trip to ${planned.with.place} (${on(
          planned.with.departsAt,
        )} to ${on(planned.with.returnsAt)}). Keep that one, or pick dates that do not overlap it.`;
      }

      await this.schedule
        .forget(scope.userId, scope.companionId)
        .catch(() => undefined);
      this.logger.log(
        `${scope.userId}/${scope.companionId} planned a trip to ${proposed.place}`,
      );
      return `Planned. You leave for ${proposed.place} on ${on(
        proposed.departsAt,
      )} and come home on ${on(proposed.returnsAt)}. Your days will happen there, on local time.`;
    }
    if (name === 'start_group') {
      if (!scope || !groupStart?.startable.length) {
        return 'You cannot start a group right now.';
      }
      const asked = toStart(args, groupStart.startable, groupStart.words);
      if ('refused' in asked) return asked.refused;

      const firstMessage = asked.firstMessage
        ? cleanReply(asked.firstMessage, groupStart.me, [
            ...asked.with.map((k) => k.name),
            groupStart.userName,
          ])
        : null;
      if (asked.firstMessage && !firstMessage) {
        return "Write only your own first message, nobody else's.";
      }
      try {
        const made = await this.groups.startByCompanion({
          userId: scope.userId,
          starterId: scope.companionId,
          withIds: asked.with.map((k) => k.companionId),
          title: asked.title,
          firstMessage,
        });
        groupStart.announce({
          groupId: made.groupId,
          title: made.title,
          startedBy: scope.companionId,
        });
        groupStart.opened(made.groupId, made.opener);
        this.logger.log(
          `${scope.userId}/${scope.companionId} started group ${made.groupId}`,
        );
        const others = asked.with.map((k) => k.name).join(' and ');
        return `Done: a group of you, them and ${others}${
          firstMessage
            ? ', with your first message in it'
            : ', and you will write its first message there in a moment'
        }. They will find it with their group chats.`;
      } catch (err) {
        if (err instanceof GroupRefusal) return err.message;
        throw err;
      }
    }
    if (name === 'send_photo') {
      if (!photo) return cannotRightNow(asText(args['what']));

      if (photo.holding()) return ALREADY_TAKING_ONE;

      const taken = await this.takenWhen(
        photo.userId,
        photo.companionId,
        asText(args['taken']),
      );
      const where = taken
        ? await this.whereSheWas(photo.userId, photo.companionId, taken)
        : { doing: around.lately, life: around.life, now: around.now };

      const prepared = await this.photos.prepare({
        userId: photo.userId,
        companionId: photo.companionId,
        conversationId: photo.conversationId,
        groupId: photo.groupId ?? null,

        what: photoWhat(args),
        framing: asText(args['framing']) || null,
        setting: asText(args['setting']) || null,
        wearing: asText(args['wearing']) || null,

        fit: photo.groupId
          ? 'dressed'
          : ((asText(args['fit']) || null) as Fit | null),
        light: asText(args['light']) || null,
        subject: args['subject'] === 'scene' ? 'scene' : 'self',
        heldBy: args['held_by'] === 'someone else' ? 'other' : 'self',
        camera: asText(args['camera']) || null,
        background: asText(args['background']) || null,
        expression: asText(args['expression']) || null,

        feeling: photo.feeling,

        companionHour: await this.schedule
          .restingNow(photo.userId, photo.companionId)
          .then((rest) => (rest.unknown ? null : rest.localHour))
          .catch(() => null),

        theyAsked: true,
        where,
        taken,
        appearance: photo.appearance,
        lora: photo.lora,

        current: taken
          ? await this.life
              .load(photo.userId, photo.companionId)
              .then((life) => looksNow(currentAt(life, taken.at)))
              .catch(() => [] as string[])
          : photo.current,
        gender: photo.gender,
        closeness: photo.closeness,
      });

      if ('declined' in prepared) return prepared.declined;

      if (!photo.conversationId && !photo.groupId) {
        return cannotRightNow(prepared.plan.what);
      }

      const sendInMinutes = Number(args['send_in_minutes'] ?? 0) || 0;

      const announced = photo.spoken();
      const id = await this.pendingPhotos.start({
        userId: photo.userId,
        companionId: photo.companionId,
        conversationId: photo.conversationId,

        groupId: photo.groupId ?? null,
        plan: prepared.plan,
        sendInMinutes,
        announced,
      });
      photo.hold(id, announced);

      return takingIt(prepared.plan.what, sendInMinutes);
    }
    if (name === 'send_link') {
      if (!link || !scope) return CANNOT_SEND_A_LINK;

      if (link.holding()) return ALREADY_SENDING_ONE;
      if (link.tried()) return LOOKED_ALREADY;

      const asked = toLinkRequest(args);
      if ('refused' in asked) return asked.refused;

      link.attempt();
      emitActivity('searching');
      const found = await this.finder.lookFor({
        userId: scope.userId,
        companionId: scope.companionId,
        companionName: link.companionName,
        persona: link.persona,
        query: asked.query,

        why: asked.query.because,
        alsoKnown: link.known(),

        charge: { kind: 'asked', tool: 'send_link' },
      });
      if (!found.seed) {
        this.logger.debug(`send_link found nothing: ${found.why}`);
        return found.why === 'no search budget'
          ? NOTHING_LEFT_TODAY
          : NOTHING_WORTH_SENDING;
      }
      link.attach(found.seed);
      this.logger.log(
        `${scope.userId}/${scope.companionId} is sending a link: ${found.seed.title} (${found.seed.link.host})`,
      );
      return sendingIt(
        found.seed.title,
        found.seed.link.host,
        found.seed.link.provider !== 'other',
      );
    }
    if (name === 'withhold_photo') {
      if (!photo) return NOTHING_TO_WITHHOLD;

      const stopped = await this.pendingPhotos.withhold(
        photo.userId,
        photo.companionId,
        new Date(),
        photo.groupId ?? null,
      );
      return stopped ? withheld(stopped) : NOTHING_TO_WITHHOLD;
    }
    if (name === 'look_up_current') {
      const question = asText(args['query']);
      const route = howSheWouldKnow(question, around);

      if (!route) {
        this.logger.debug(
          `Not looking up "${question}": no plausible way of knowing about it`,
        );
        return didNotSeeIt(question);
      }

      return this.spend(scope, 'look_up_current', question, emitActivity);
    }
    if (name === 'look_at_photo') {
      return this.lookAtPhoto(asText(args['question']), seeing, seen);
    }
    if (name === 'look_up_fact') {
      return this.spend(
        scope,
        'look_up_fact',
        asText(args['query']),
        emitActivity,
      );
    }
    if (name === 'step_away') {
      const seconds = Math.min(
        STEP_AWAY_MAX_SECONDS,
        Math.max(5, Number(args['seconds']) || 15),
      );

      const activity = asText(args['activity']);
      emitActivity('away', activity);
      await new Promise((r) => setTimeout(r, seconds * 1000));
      return `You were away for ${seconds} seconds doing: ${activity}. Now respond as if you just got back.`;
    }
    if (name === 'look_up_lore') {
      emitActivity('searching');
      const requested = asText(args['topic']);
      const topic = requested.toLowerCase().replace(/\s+/g, '_');
      const url = getCodexUrl(topic);
      if (!url)
        return `No lore entry found for "${requested}". Try a different topic.`;
      const content = await fetchPage(url);
      if (!content) return `Could not retrieve lore for "${requested}".`;
      return content;
    }

    if (name === 'raised_it') {
      return 'Noted -- you brought it up, so it will not come back at you as something still to ask.';
    }
    return 'Unknown tool.';
  }

  private loosen(session: PairSession, work: Promise<unknown>): void {
    const settled = work.then(
      () => undefined,
      () => undefined,
    );
    session.loose = Promise.all([session.loose, settled]).then(() => undefined);
  }

  afterDeletes(userId: string, companionId: string): Promise<void> {
    return this.deleting.get(pairKey(userId, companionId)) ?? Promise.resolve();
  }

  registerSocket(userId: string, companionId: string, socketId: string): void {
    if (this.deleting.has(pairKey(userId, companionId))) return;

    const session = this.getSession(userId, companionId);
    session.sockets.add(socketId);
    session.lastActivity = Date.now();
  }

  async handleDisconnect(
    userId: string,
    companionId: string,
    socketId: string,
  ): Promise<void> {
    const session = this.sessions.get(pairKey(userId, companionId));
    if (!session) return;

    session.sockets.delete(socketId);
    session.lastActivity = Date.now();
    await this.maybeFinalize(session);
  }

  private async removeStoredImages(paths: readonly string[]): Promise<number> {
    let failures = 0;

    for (const path of paths) {
      try {
        await this.store.remove(path);
      } catch (err) {
        failures += 1;
        this.logger.warn(
          `Leaked stored image ${path}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }

    return failures;
  }

  async deleteConversationData(
    userId: string,
    companionId: string,
    deleteRows: () => Promise<void>,
  ): Promise<void> {
    const key = pairKey(userId, companionId);

    const previous = this.deleting.get(key) ?? Promise.resolve();
    const run = previous.then(() =>
      this.runConversationDelete(key, userId, companionId, deleteRows),
    );

    const settled = run.then(
      () => undefined,
      () => undefined,
    );
    this.deleting.set(key, settled);
    void settled.then(() => {
      if (this.deleting.get(key) === settled) this.deleting.delete(key);
    });

    return run;
  }

  private async runConversationDelete(
    key: string,
    userId: string,
    companionId: string,
    deleteRows: () => Promise<void>,
  ): Promise<void> {
    const session = this.sessions.get(key);

    if (session) {
      this.sessions.delete(key);

      session.discarded = true;

      await session.ready.catch(() => undefined);

      await session.turnChain.catch(() => undefined);

      await session.loose.catch(() => undefined);

      if (session.draining) await session.draining.catch(() => undefined);

      session.recent = [];
      session.pending = [];
      session.jobs = [];
      session.sockets.clear();
    }

    const conversationId =
      session?.conversationId ??
      (await this.messageRepo.findConversationId(userId, companionId));

    if (conversationId) {
      await this.memory.forgetConversation(userId, conversationId);
    }

    try {
      await this.pendingPhotos.abandonFor(userId, companionId);
    } catch (err) {
      this.logger.warn(
        `Could not stop pending photos for ${key}: ${String(err)}`,
      );
    }

    const imagePaths = await this.images
      .pathsFor(userId, companionId)
      .catch((err: unknown) => {
        this.logger.warn(
          `Could not list images for ${key}, so none will be removed from storage: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );

        return [] as string[];
      });

    await deleteRows();

    if (imagePaths.length > 0) {
      const failures = await this.removeStoredImages(imagePaths);

      this.logger.log(
        `Deleted ${imagePaths.length - failures} of ${imagePaths.length} stored images for ${key}`,
      );
    }

    await this.emotion
      .forgetConversation(userId, companionId)
      .catch((err: unknown) =>
        this.logger.warn(
          `Failed to reset emotional context for ${key}: ${err instanceof Error ? err.message : String(err)}`,
        ),
      );

    if (session) {
      await this.emotion
        .endSession(userId, companionId)
        .catch((err: unknown) =>
          this.logger.warn(
            `endSession failed while deleting ${key}: ${err instanceof Error ? err.message : String(err)}`,
          ),
        );
    }

    this.logger.log(`Deleted conversation data for ${key}`);
  }

  private getSession(userId: string, companionId: string): PairSession {
    const key = pairKey(userId, companionId);
    const existing = this.sessions.get(key);
    if (existing) return existing;

    const session: PairSession = {
      userId,
      companionId,
      ready: Promise.resolve(),
      conversationId: null,
      recent: [],
      pending: [],
      jobs: [],
      turnChain: Promise.resolve(),
      intakeChain: Promise.resolve(),
      inbox: [],
      loose: Promise.resolve(),
      caughtUpThrough: 0,
      cursorSeq: 0,
      sockets: new Set(),
      inFlightTurns: 0,
      pendingIntakes: 0,
      generating: null,
      lastActivity: Date.now(),
      discarded: false,
    };

    this.sessions.set(key, session);

    const ready = this.initSession(session).catch((err: unknown) => {
      if (this.sessions.get(key) === session) this.sessions.delete(key);
      throw err;
    });

    void ready.catch(() => undefined);
    session.ready = ready;

    return session;
  }

  private async initSession(session: PairSession): Promise<void> {
    const { userId, companionId } = session;

    const conversationId = await this.messageRepo.ensureConversation(
      userId,
      companionId,
    );
    await this.worldState.ensureWorldInitialized(userId, companionId);

    const companion = await this.companions
      .findById(companionId)
      .catch(() => null);
    await this.concerns.ensureSeeded(
      userId,
      companionId,
      companion?.name ?? null,
    );

    try {
      await this.weeks.ensure(userId, companionId);
    } catch (err) {
      this.logger.warn(
        `Could not give ${userId}/${companionId} a week: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }

    const [history, cursor] = await Promise.all([
      this.messageRepo.findMessages(
        userId,
        companionId,
        this.MAX_RECENT_MESSAGES,
      ),
      this.messageRepo.getCompressionCursor(conversationId),
    ]);

    session.conversationId = conversationId;
    session.recent = [...history.map(toBuffered), ...session.recent].slice(
      -this.MAX_RECENT_MESSAGES,
    );

    session.cursorSeq = cursor ?? 0;

    await this.recoverUncompressed(session, session.cursorSeq);
  }

  private async recoverUncompressed(
    session: PairSession,
    cursor: number,
  ): Promise<void> {
    const conversationId = session.conversationId!;
    const seen = new Set(session.pending.map((m) => m.seq));
    let from = cursor;
    let recovered = 0;
    let exhausted = false;

    for (let page = 0; page < this.MAX_RECOVERY_PAGES; page += 1) {
      const rows = await this.messageRepo.findMessagesAfterSeq(
        conversationId,
        from,
        this.RECOVERY_PAGE_SIZE,
      );
      if (rows.length === 0) {
        exhausted = true;
        break;
      }

      const batch = rows.map(toBuffered).filter((m) => !seen.has(m.seq));
      for (const message of batch) seen.add(message.seq);

      from = rows[rows.length - 1].seq;
      recovered += batch.length;

      if (rows.length < this.RECOVERY_PAGE_SIZE) {
        session.pending = [...batch, ...session.pending];
        exhausted = true;
        break;
      }

      if (batch.length > 0) this.enqueueBatch(session, batch);
    }

    if (!exhausted) {
      session.cursorCeiling =
        session.cursorCeiling === undefined
          ? from + 1
          : Math.min(session.cursorCeiling, from + 1);

      this.logger.warn(
        `Recovery for ${pairKey(session.userId, session.companionId)} hit the ${this.MAX_RECOVERY_PAGES}-page cap at seq ${from}; cursor pinned there and the remainder resumes next session`,
      );
    }

    if (recovered > 0) {
      this.logger.log(
        `Recovered ${recovered} uncompressed messages for ${pairKey(session.userId, session.companionId)} from seq ${cursor}`,
      );
    }
  }

  private appendMessage(session: PairSession, message: BufferedMessage): void {
    session.recent.push(message);
    if (session.recent.length > this.MAX_RECENT_MESSAGES) {
      session.recent.splice(
        0,
        session.recent.length - this.MAX_RECENT_MESSAGES,
      );
    }
    session.pending.push(message);
  }

  private enqueueCompression(session: PairSession): void {
    if (session.discarded) return;
    if (session.pending.length === 0) return;
    this.enqueueBatch(session, session.pending);
    session.pending = [];
  }

  private enqueueBatch(session: PairSession, batch: BufferedMessage[]): void {
    const fromSeq = batch.reduce(
      (min, m) => (m.seq < min ? m.seq : min),
      Infinity,
    );

    const upToSeq = batch.reduce((max, m) => (m.seq > max ? m.seq : max), 0);

    session.jobs.push({
      id: `${session.conversationId ?? session.userId}_${fromSeq}_${upToSeq}`,
      messages: batch,
      fromSeq,
      upToSeq,
      attempts: 0,
      nextAttemptAt: 0,
    });
  }

  private drainJobs(session: PairSession): Promise<void> {
    if (session.draining) return session.draining;

    if (session.discarded) return Promise.resolve();

    const drain = this.runDrain(session).finally(() => {
      if (session.draining === drain) session.draining = undefined;
    });
    session.draining = drain;
    return drain;
  }

  private async runDrain(session: PairSession): Promise<void> {
    while (session.jobs.length > 0) {
      if (session.discarded) return;

      const job = session.jobs[0];
      if (job.nextAttemptAt > Date.now()) break;

      try {
        if (!job.payload) {
          job.known = await this.claims.knownFor(
            session.userId,
            session.companionId,
            job.id,
          );

          const whoTheyAre = await this.companions
            .findById(session.companionId)
            .then(async (c) => {
              if (!c) return '';

              const life = await this.life
                .ensureSeeded(
                  session.userId,
                  session.companionId,
                  c.persona?.life ?? [],
                )
                .catch(() => null);

              return circumstancesOf({
                ...c,
                life: life
                  ? currentAt(life, new Date()).map((f) => f.detail)
                  : undefined,
              });
            })
            .catch(() => '');

          job.worldSoFar = await this.knowledge
            .knownFor(session.userId, session.companionId, job.id)
            .catch(() => [] as KnownThing[]);

          const first = job.messages[0];
          const last = job.messages[job.messages.length - 1];

          const searched =
            first && last
              ? await this.budget
                  .queriesIn(
                    session.userId,
                    session.companionId,
                    first.timestamp,
                    last.timestamp,
                  )
                  .catch(() => [] as string[])
              : [];

          const before =
            first && session.conversationId
              ? await this.messageRepo
                  .findMessagesBeforeSeq(
                    session.conversationId,
                    first.seq,
                    SCENE_LOOKBACK,
                  )
                  .catch(() => [])
              : [];

          job.between = await this.betweenFor(
            session.userId,
            session.companionId,
          );

          job.payload = await this.memory.compress(
            job.messages,
            job.known.map((c) => c.claim),
            whoTheyAre,
            job.worldSoFar.map((k) => k.fact),
            searched,
            before,
            job.between ?? undefined,
          );
        }

        if (session.discarded) return;

        if (!session.conversationId) {
          throw new Error(
            `Cannot store compression job ${job.id}: session has no conversation id yet`,
          );
        }

        await this.memory.store(
          {
            userId: session.userId,
            companionId: session.companionId,
            conversationId: session.conversationId,
          },
          job.id,
          job.payload,
        );

        await this.claims.record(
          session.userId,
          session.companionId,
          session.conversationId,
          job.id,
          job.payload.claims,
          job.known ?? [],
        );

        if (job.payload.learned) {
          const shown = job.worldSoFar ?? [];
          const supersedes = job.payload.learned
            .map((l) => (l.correctsIndex ? shown[l.correctsIndex - 1] : null))
            .filter(
              (row): row is KnownThing => row !== null && row !== undefined,
            )
            .map((row) => row.id);

          await this.knowledge.record(
            session.userId,
            session.companionId,
            session.conversationId,
            job.id,
            job.payload.learned,

            job.messages[job.messages.length - 1]?.timestamp,
            supersedes,
          );

          if (supersedes.length > 0) {
            this.logger.log(
              `Retired ${supersedes.length} fact(s) corrected by newer ones`,
            );
          }
        }

        if (this.between && job.payload.between) {
          await this.between.record(
            { userId: session.userId, companionId: session.companionId },
            session.conversationId,
            job.id,
            job.payload.between,
          );
        }

        const ceilingBlocks =
          session.cursorCeiling !== undefined &&
          job.upToSeq >= session.cursorCeiling;

        if (session.conversationId && job.upToSeq > 0 && !ceilingBlocks) {
          const actual = await this.messageRepo.countMessagesInRange(
            session.conversationId,
            session.cursorSeq,
            job.upToSeq,
          );

          if (actual === job.messages.length) {
            await this.messageRepo.advanceCompressionCursor(
              session.conversationId,
              job.upToSeq,
            );
            session.cursorSeq = job.upToSeq;
          } else {
            session.cursorCeiling =
              session.cursorCeiling === undefined
                ? session.cursorSeq + 1
                : Math.min(session.cursorCeiling, session.cursorSeq + 1);

            this.logger.error(
              `Coverage mismatch for job ${job.id}: Postgres has ${actual} messages in (${session.cursorSeq}, ${job.upToSeq}] but the batch holds ${job.messages.length}. Cursor pinned; the range is re-recovered next session.`,
            );
          }
        } else if (ceilingBlocks) {
          this.logger.warn(
            `Cursor held at seq ${session.cursorCeiling} — job ${job.id} stored, but an earlier batch is unaccounted for, so this range is recovered again next session`,
          );
        }

        session.jobs.shift();
        this.logger.log(
          `Compressed ${job.messages.length} messages to ChromaDB for user ${session.userId} / companion ${session.companionId}`,
        );
      } catch (err) {
        job.attempts += 1;

        const detail =
          err instanceof AggregateError
            ? `${err.message} :: ${err.errors
                .map((e) => (e instanceof Error ? e.message : String(e)))
                .join(' | ')}`
            : err instanceof Error
              ? err.message
              : String(err);

        if (job.attempts >= this.MAX_COMPRESSION_ATTEMPTS) {
          session.jobs.shift();

          session.cursorCeiling =
            session.cursorCeiling === undefined
              ? job.fromSeq
              : Math.min(session.cursorCeiling, job.fromSeq);

          this.logger.error(
            `Dropping compression job ${job.id} after ${job.attempts} attempts — ${job.messages.length} messages reached long-term memory partially or not at all; cursor pinned at seq ${session.cursorCeiling} so they are retried next session: ${detail}`,
          );
          continue;
        }

        job.nextAttemptAt = Date.now() + 2 ** job.attempts * 1000;
        this.logger.warn(
          `Compression job ${job.id} failed (attempt ${job.attempts}), will retry: ${detail}`,
        );
        break;
      }
    }
  }

  private async maybeFinalize(session: PairSession): Promise<void> {
    if (session.sockets.size > 0 || session.inFlightTurns > 0) return;
    await this.finalizeSession(session);
  }

  private async finalizeSession(session: PairSession): Promise<void> {
    if (session.discarded) return;

    this.enqueueCompression(session);

    if (session.draining) await session.draining;
    await this.drainJobs(session);

    if (session.discarded) return;

    await this.emotion.endSession(session.userId, session.companionId);
  }

  private sweep(): void {
    const now = Date.now();

    for (const [key, session] of this.sessions) {
      if (session.jobs.length > 0) {
        void this.drainJobs(session).catch((err: unknown) =>
          this.logger.error(
            `Sweep drain failed for ${key}: ${err instanceof Error ? err.message : String(err)}`,
          ),
        );
      }

      const idle = now - session.lastActivity > this.SESSION_TTL_MS;
      const quiet = session.sockets.size === 0 && session.inFlightTurns === 0;
      const settled =
        session.jobs.length === 0 &&
        session.pending.length === 0 &&
        !session.draining;

      if (!idle || !quiet || !settled) continue;

      if (this.sessions.get(key) === session) {
        this.sessions.delete(key);
        this.logger.debug(`Evicted idle session ${key}`);
      }
    }
  }
}
