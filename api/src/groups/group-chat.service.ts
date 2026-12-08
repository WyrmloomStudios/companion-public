import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';

import { Appraisal } from '../appraisal/appraisal.types';

import { applyTexting, seededRandom, textingStyleFor } from '../chat/texting';
import { splitIntoBurst } from '../chat/burst';
import { separateNames } from '../chat/punctuation';
import {
  isTakingIt,
  withHeldPhotos,
  withoutStandIns,
} from '../chat/held-photo.told';
import type { MessageAttachment } from '../database/message.repository';
import { circumstancesOf } from '../companions/companion-persona';
import { CompanionsService } from '../companions/companions.service';
import { ConcernsService } from '../concerns/concerns.service';
import { StoryDirectorService } from '../director/story-director.service';
import { WeekSeeder } from '../director/week-seeder';
import { EmotionState } from '../emotion/emotion.engine';
import { EmotionService } from '../emotion/emotion.service';
import { LlmService } from '../llm/llm.service';
import { feelsNow, Met } from '../meetings/meetings';
import { MeetingsRepository } from '../meetings/meetings.repository';
import { ClaimsRepository } from '../memory/claims.repository';
import { MemoryService } from '../memory/memory.service';
import { currentAt } from '../life/life';
import { LifeRepository } from '../life/life.repository';
import { MuteService } from '../mute/mute.service';
import { PromptService } from '../prompt/prompt.service';
import { PushService } from '../push/push.service';
import { ScheduleService } from '../schedule/schedule.service';
import { WorldStateService } from '../world-state/world-state.service';
import { GroupNews } from './group-news';
import { FoundSeed, seedAttachment } from '../found/found.repository';
import {
  ADD_TO_GROUP,
  addToGroupTool,
  GroupLinkHold,
  GroupPhotoHold,
  GroupToolContext,
  GroupTools,
  Known,
  toAddition,
} from './group.tools';
import {
  addressedTo,
  appraisalTurns,
  buildDirectorPrompt,
  buildGroupBlock,
  ChatTurn,
  cleanReply,
  groupEpisode,
  GROUP_MIN_COMPANIONS,
  GROUP_TAIL,
  GroupPrivacy,
  heardIn,
  historyFor,
  Line,
  lineText,
  userLabelFor,
  Member,
  quietest,
  shuffled,
  speakersByRule,
  toDirected,
  wantsAnAnswer,
  ONLY_YOURS,
  wroteTheRoom,
} from './groups';
import {
  GroupMessageView,
  GroupRefusal,
  GroupsRepository,
  GroupTx,
  MemberCard,
} from './groups.repository';

export interface GroupSink {
  toGroup(groupId: string, event: string, payload: unknown): void;
  toSocket(socketId: string, event: string, payload: unknown): void;
  toGroupExcept(
    groupId: string,
    socketId: string,
    event: string,
    payload: unknown,
  ): void;
}

interface Pending {
  line: GroupMessageView;
  timezone?: string;
}

interface GroupSession {
  groupId: string;
  userId: string;

  intake: Promise<void>;

  turn: Promise<void>;
  inbox: Pending[];

  arriving: number;
  generating: { abort: AbortController; committed: boolean } | null;

  telling: Promise<void>;

  opening: Promise<void>;

  busy: number;

  idleAt: number;
}

interface Reading {
  state: EmotionState;
  ask: Appraisal['ask'];
  distress: number;

  drowsiness: number;
  commit(): Promise<void>;
  discard(): Promise<void>;
}

interface SentLink {
  seed: FoundSeed;
  record: (groupMessageId: string) => Promise<void>;
}

interface HeldPhotos {
  announce: (tx?: GroupTx) => Promise<void>;
}

export type Landed = 'sent' | 'busy' | 'gone' | 'lost';

interface Turn {
  added: boolean;

  said: { name: string; content: string; imageUrl: string }[];

  lastSeq?: number;
}

const DEBOUNCE_MS = 1200;
const MAX_QUEUED = 5;

const MOST_FIRST_TYPING_MS = 6000;

const OPENER_PAUSE_MS = 8000;

const IDLE_SESSION_MS = 30 * 60 * 1000;

const REMEMBER_EVERY_LINES = 20;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function pairKey(userId: string, companionId: string): string {
  return `${userId}:${companionId}`;
}

function merged(turns: readonly ChatTurn[]): ChatTurn[] {
  const out: ChatTurn[] = [];
  for (const t of turns) {
    const last = out[out.length - 1];
    if (last && last.role === t.role) last.content += `\n${t.content}`;
    else out.push({ ...t });
  }
  return out;
}

export function wire(m: GroupMessageView) {
  return { ...m, createdAt: m.createdAt.toISOString() };
}

@Injectable()
export class GroupChatService implements OnModuleDestroy {
  private readonly logger = new Logger(GroupChatService.name);
  private sessions = new Map<string, GroupSession>();
  private sink: GroupSink | null = null;

  private tools: GroupTools | null = null;
  private fenced = new Map<string, number>();

  private leaving = new Map<string, string[]>();
  private inFlight = new Map<string, Set<Promise<void>>>();

  private started = new Set<string>();
  private shuttingDown = false;

  chunk = { lines: REMEMBER_EVERY_LINES };

  private remembered = new Map<string, number>();

  pace = {
    debounceMs: DEBOUNCE_MS,
    openerMs: OPENER_PAUSE_MS,
    typing: true,
    roughUp: true,
  };

  constructor(
    private groups: GroupsRepository,
    private emotion: EmotionService,
    private prompt: PromptService,
    private llm: LlmService,
    private schedule: ScheduleService,
    private mute: MuteService,
    private memory: MemoryService,
    private companions: CompanionsService,
    private meetings: MeetingsRepository,
    private storyDirector: StoryDirectorService,
    private worldState: WorldStateService,
    private concerns: ConcernsService,
    private weeks: WeekSeeder,
    private push: PushService,
    private claims: ClaimsRepository,
    private life: LifeRepository,
  ) {}

  attach(sink: GroupSink): void {
    this.sink = sink;
  }

  attachTools(tools: GroupTools): void {
    this.tools = tools;

    this.logger.log('Tools in a room: attached');
  }

  closed(groupId: string): void {
    this.sink?.toGroup(groupId, 'group:changed', {});
    this.sessions.delete(groupId);
  }

  async settled(groupId: string): Promise<void> {
    const session = this.sessions.get(groupId);
    if (!session) return;
    await session.opening;
    await session.intake;
    await session.turn;
    await session.telling;
  }

  async onModuleDestroy(): Promise<void> {
    this.shuttingDown = true;
    await Promise.allSettled([...this.sessions.values()].map((s) => s.turn));
  }

  async quiesce(userId: string, companionId: string): Promise<void> {
    const key = pairKey(userId, companionId);
    this.fenced.set(key, (this.fenced.get(key) ?? 0) + 1);
    this.leaving.set(
      key,
      await this.groups.groupsOf(userId, companionId).catch(() => []),
    );
    await Promise.allSettled([...(this.inFlight.get(key) ?? [])]);

    await Promise.allSettled(
      (this.leaving.get(key) ?? []).map(
        (g) => this.sessions.get(g)?.telling ?? Promise.resolve(),
      ),
    );
  }

  release(userId: string, companionId: string): void {
    const key = pairKey(userId, companionId);
    const left = (this.fenced.get(key) ?? 1) - 1;
    if (left > 0) this.fenced.set(key, left);
    else this.fenced.delete(key);
    for (const groupId of this.leaving.get(key) ?? []) {
      this.sink?.toGroup(groupId, 'group:changed', {});
    }
    this.leaving.delete(key);

    this.started.delete(key);
  }

  private isFenced(userId: string, companionId: string): boolean {
    return (this.fenced.get(pairKey(userId, companionId)) ?? 0) > 0;
  }

  handleMessage(
    userId: string,
    groupId: string,
    content: string,
    socketId: string,
    clientMessageId?: string,
    timezone?: string,
  ): void {
    const text = content.trim();
    if (!text) return;
    if (this.shuttingDown) {
      this.sink?.toSocket(socketId, 'error', {
        message: 'Restarting, try again in a moment',
        retryable: true,
        clientMessageId,
      });
      return;
    }
    const session = this.sessionFor(groupId, userId);
    if (session.inbox.length + session.arriving >= MAX_QUEUED) {
      this.sink?.toSocket(socketId, 'error', {
        message: 'Slow down a little',
        retryable: true,
        clientMessageId,
      });
      return;
    }

    if (session.generating && !session.generating.committed) {
      session.generating.abort.abort();
    }

    session.arriving += 1;
    session.intake = this.track(
      session,
      session.intake.then(async () => {
        try {
          const members = await this.groups.members(groupId);
          if (members.length < GROUP_MIN_COMPANIONS) {
            this.sink?.toSocket(socketId, 'error', {
              message: 'This group is closed until someone else joins.',
              retryable: false,
              clientMessageId,
            });
            return;
          }
          const line = await this.groups.insert(groupId, userId, {
            companionId: null,
            kind: 'text',
            content: text,
          });
          session.inbox.push({ line, timezone });
          this.sink?.toSocket(socketId, 'message:receipt', {
            seq: line.seq,
            clientMessageId,
            at: line.createdAt.toISOString(),
          });

          this.sink?.toGroupExcept(groupId, socketId, 'group:message', {
            message: wire(line),
          });
        } catch (err) {
          this.logger.warn(
            `Could not save a group line in ${groupId}: ${String(err)}`,
          );
          this.sink?.toSocket(socketId, 'error', {
            message: 'Could not save your message',
            retryable: true,
            clientMessageId,
          });
        } finally {
          session.arriving -= 1;
        }
      }),
    );
    session.turn = this.track(
      session,
      session.turn
        .then(() => this.drain(session))
        .catch((err) =>
          this.logger.error(`Group turn failed in ${groupId}: ${String(err)}`),
        ),
    );
  }

  private sessionFor(groupId: string, userId: string): GroupSession {
    let session = this.sessions.get(groupId);
    if (!session) {
      session = {
        groupId,
        userId,
        intake: Promise.resolve(),
        turn: Promise.resolve(),
        inbox: [],
        arriving: 0,
        generating: null,
        telling: Promise.resolve(),
        opening: Promise.resolve(),
        busy: 0,
        idleAt: Date.now(),
      };
      this.sessions.set(groupId, session);
    }
    return session;
  }

  private track<T>(session: GroupSession, work: Promise<T>): Promise<T> {
    session.busy += 1;
    return work.finally(() => {
      session.busy -= 1;
      if (session.busy === 0) session.idleAt = Date.now();
    });
  }

  @Interval(10 * 60 * 1000)
  evictIdle(now = Date.now()): number {
    let gone = 0;
    for (const [groupId, s] of this.sessions) {
      if (
        s.busy === 0 &&
        !s.inbox.length &&
        !s.arriving &&
        !s.generating &&
        now - s.idleAt > IDLE_SESSION_MS
      ) {
        this.sessions.delete(groupId);
        gone += 1;
      }
    }
    if (gone) {
      this.logger.log(
        `Let go of ${gone} idle group session(s); ${this.sessions.size} held`,
      );
    }
    return gone;
  }

  get sessionsHeld(): number {
    return this.sessions.size;
  }

  opened(
    userId: string,
    groupId: string,

    opener: GroupMessageView | null,
    starterId: string,
    timezone?: string,
  ): void {
    if (this.shuttingDown) return;
    if (opener && opener.speaker?.companionId !== starterId) return;
    const from = starterId;
    const session = this.sessionFor(groupId, userId);
    session.opening = this.track(
      session,
      session.opening
        .then(() => sleep(this.pace.openerMs))
        .then(() => {
          if (this.shuttingDown || this.sessions.get(groupId) !== session) {
            return;
          }
          session.turn = this.track(
            session,
            session.turn
              .then(async () => {
                await session.intake;
                if (session.inbox.length || session.arriving) return;
                const lines = await this.groups.tail(groupId, GROUP_TAIL);
                const after = lines.filter(
                  (l) => l.seq > (opener?.seq ?? 0) && l.kind === 'text',
                );
                if (after.some((l) => l.companionId === null)) return;

                if (!opener && after.some((l) => l.companionId === from)) {
                  return;
                }

                if (
                  session.inbox.length ||
                  session.arriving ||
                  this.shuttingDown ||
                  this.sessions.get(groupId) !== session
                ) {
                  return;
                }
                let line = opener;
                let carried: Turn | undefined;
                if (!line) {
                  const spoke = await this.open(session, from, lines, timezone);
                  if (!spoke) return;
                  line = spoke.line;
                  carried = spoke.turn;
                }
                await this.runTurn(
                  session,
                  [{ line, timezone }],
                  from,
                  carried,
                );
              })
              .catch((err) =>
                this.logger.error(
                  `Group opener failed in ${groupId}: ${String(err)}`,
                ),
              ),
          );
        }),
    );
  }

  private async open(
    session: GroupSession,
    starterId: string,
    lines: Awaited<ReturnType<GroupsRepository['tail']>>,
    timezone?: string,
  ): Promise<{ line: GroupMessageView; turn: Turn } | null> {
    const { groupId, userId } = session;
    const [members, settings] = await Promise.all([
      this.groups.members(groupId),
      this.groups.settingsOf(userId),
    ]);
    const me = members.find((m) => m.companionId === starterId);

    const started = lines.find(
      (l) => l.kind === 'system' && l.seq > (me?.joinedSeq ?? 0),
    );
    if (!me || !started) return null;
    const gen = { abort: new AbortController(), committed: false };
    session.generating = gen;
    const turn: Turn = { added: false, said: [] };
    try {
      await this.speak({
        session,
        gen,
        me,
        second: false,
        members,
        said: [started],
        firstSeq: started.seq,
        privacy: settings.groupPrivacy,
        userName: settings.displayName ?? 'Them',
        timezone,
        turn,
        opening: 'made',
      });
    } finally {
      if (session.generating === gen) session.generating = null;
    }
    const hers = (
      await this.groups.messages(groupId, { after: started.seq })
    ).filter((l) => l.kind === 'text' && l.speaker?.companionId === starterId);
    const line = hers[hers.length - 1];
    if (!line) {
      this.sink?.toGroup(groupId, 'group:end', {
        throughSeq: started.seq,
        silent: true,
      });
      return null;
    }
    return { line, turn };
  }

  private async drain(session: GroupSession): Promise<void> {
    await session.intake;
    if (!session.inbox.length) return;
    await sleep(this.pace.debounceMs);
    await session.intake;
    const batch = session.inbox.splice(0);
    if (!batch.length) return;
    await this.runTurn(session, batch);
  }

  private async runTurn(
    session: GroupSession,
    batch: readonly Pending[],
    from?: string,

    continuing?: Turn,

    options: { optional?: boolean } = {},
  ): Promise<void> {
    const { groupId, userId } = session;

    let gen = { abort: new AbortController(), committed: false };
    session.generating = gen;
    let anySaid = false;
    const throughSeq = batch[batch.length - 1].line.seq;
    const timezone = batch[batch.length - 1].timezone;
    let spoke = 0;
    const turn: Turn = continuing ?? { added: false, said: [] };
    try {
      const [members, settings] = await Promise.all([
        this.groups.members(groupId),
        this.groups.settingsOf(userId),
      ]);
      if (members.length < GROUP_MIN_COMPANIONS) return;
      for (const m of members) await this.ensureStarted(groupId, userId, m);

      const text = batch.map((b) => lineText(b.line)).join('\n');

      const available = (await this.available(userId, members)).filter(
        (m) => m.joinedSeq < throughSeq && m.companionId !== from,
      );
      const lines = await this.groups.tail(groupId, GROUP_TAIL);
      const firstSeq = batch[0].line.seq;
      const before = lines.filter((l) => l.seq < firstSeq);
      const previous = before[before.length - 1] ?? null;

      const fromName = from
        ? (members.find((m) => m.companionId === from)?.name ?? null)
        : null;

      let speakers = options.optional
        ? await this.direct(
            available,
            lines,
            settings.displayName,
            groupId,
            fromName,
          )
        : (speakersByRule({
            text,
            available,

            previous: from ? null : previous,
          }) ??
          (await this.direct(
            available,
            lines,
            settings.displayName,
            groupId,
            fromName,
          )));

      if (
        !speakers.length &&
        !options.optional &&
        (from || wantsAnAnswer(text))
      ) {
        const quiet = quietest(available, lines);
        if (quiet) speakers = [quiet];
      }

      for (let i = 0; i < speakers.length; i++) {
        if (gen.abort.signal.aborted) break;

        if (i > 0 && session.inbox.length) break;
        if (i > 0) {
          gen = { abort: new AbortController(), committed: false };
          session.generating = gen;
        }
        const said = await this.speak({
          session,
          gen,
          me: speakers[i],
          second: i > 0,
          members,
          said: batch.map((b) => b.line),
          firstSeq,
          privacy: settings.groupPrivacy,
          userName: settings.displayName ?? 'Them',
          timezone,
          turn,
          from,
        });
        if (said) {
          spoke += 1;
          anySaid = true;
        }
      }

      if (
        !from &&
        spoke > 0 &&
        !gen.abort.signal.aborted &&
        !session.inbox.length
      ) {
        const now = await this.groups.tail(groupId, GROUP_TAIL);
        const last = now[now.length - 1];
        if (
          last &&
          last.kind === 'text' &&
          last.companionId &&
          last.seq === turn.lastSeq
        ) {
          const others = available.filter(
            (m) => m.companionId !== last.companionId,
          );
          const [reactor] = others.length
            ? await this.direct(
                others,
                now,
                settings.displayName,
                groupId,
                last.name ?? null,
              )
            : [];
          if (reactor && !session.inbox.length) {
            gen = { abort: new AbortController(), committed: false };
            session.generating = gen;
            const said = await this.speak({
              session,
              gen,
              me: reactor,
              second: true,
              members,
              said: [last],
              firstSeq: last.seq,
              privacy: settings.groupPrivacy,
              userName: settings.displayName ?? 'Them',
              timezone,
              turn,
              from: last.companionId,
              reactingTo: last.name ?? undefined,
            });
            if (said) {
              spoke += 1;
              anySaid = true;
            }
          }
        }
      }
    } finally {
      if (session.generating === gen) session.generating = null;

      if (!gen.abort.signal.aborted || anySaid) {
        this.sink?.toGroup(groupId, 'group:end', {
          throughSeq,
          silent: spoke === 0,
        });
      }
      this.tell(session, turn.said);
      this.remember(session, Math.max(throughSeq, turn.lastSeq ?? 0));
    }
  }

  private remember(session: GroupSession, lastSeq: number): void {
    const { groupId } = session;
    const lines = this.chunk.lines;
    const complete = Math.floor(lastSeq / lines);
    const known = this.remembered.get(groupId);

    const from = known === undefined ? complete - 1 : known;
    if (complete <= from) return;
    this.remembered.set(groupId, complete);
    session.telling = this.track(
      session,
      session.telling
        .then(async () => {
          for (let c = from + 1; c <= complete; c++) {
            await this.rememberStretch(session, c, {
              claims: known !== undefined,
            });
          }
        })
        .catch((err) => {
          this.remembered.set(groupId, from);
          this.logger.warn(
            `Could not remember ${groupId} through stretch ${complete}: ${String(err)}`,
          );
        }),
    );
  }

  private async rememberStretch(
    session: GroupSession,
    c: number,
    read: { claims: boolean } = { claims: true },
  ): Promise<void> {
    const { groupId, userId } = session;
    const n = this.chunk.lines;
    const [rows, members, settings, title] = await Promise.all([
      this.groups.messages(groupId, { after: (c - 1) * n }),
      this.groups.members(groupId),
      this.groups.settingsOf(userId),
      this.groups.titleOf(groupId),
    ]);
    const stretch = rows.filter((r) => r.seq <= c * n);
    if (!stretch.length) return;

    const userName = userLabelFor(
      settings.displayName ?? 'Them',
      members.map((m) => m.name),
    );
    const when = stretch[0].createdAt.toISOString().slice(0, 10);
    for (const m of members) {
      const hers = stretch.filter((l) => l.seq > m.joinedSeq);
      if (!hers.some((l) => l.kind === 'text')) continue;
      const others = members
        .filter((x) => x.companionId !== m.companionId)
        .map((x) => x.name);
      const lines = hers.map((l) => ({
        who:
          l.kind === 'system'
            ? null
            : l.speaker === null
              ? userName
              : l.speaker.companionId === m.companionId
                ? 'You'
                : l.speaker.name,

        content: lineText(l),
      }));
      const chunkId = `group_${groupId}_${c}_${m.companionId}`;
      const summary = groupEpisode({ title, userName, others, when, lines });
      await this.memory.store(
        {
          userId,
          companionId: m.companionId,
          conversationId: groupId,
          origin: 'group',
        },
        chunkId,
        { summary, facts: [], claims: [], learned: null },
      );

      const spoke = hers.some(
        (l) => l.kind === 'text' && l.speaker?.companionId === m.companionId,
      );

      if (!spoke || !read.claims || this.isFenced(userId, m.companionId)) {
        continue;
      }
      const known = await this.claims.knownFor(userId, m.companionId, chunkId);
      const found = await this.memory.extractGroupClaims({
        lines,
        me: m.name,
        others,
        userName,
        known: known.map((k) => k.claim),
        persona: await this.circumstancesFor(userId, m.companionId),
      });

      if (this.isFenced(userId, m.companionId)) continue;
      await this.claims.record(
        userId,
        m.companionId,
        null,
        chunkId,
        found,
        known,
        groupId,
      );
    }
  }

  private async circumstancesFor(
    userId: string,
    companionId: string,
  ): Promise<string> {
    try {
      const c = await this.companions.findById(companionId);
      if (!c) return '';
      const life = await this.life
        .ensureSeeded(userId, companionId, c.persona?.life ?? [])
        .catch(() => null);
      return circumstancesOf({
        ...c,
        life: life
          ? currentAt(life, new Date()).map((f) => f.detail)
          : undefined,
      });
    } catch {
      return '';
    }
  }

  private tell(session: GroupSession, said: Turn['said']): void {
    if (!said.length || !this.push.available) return;
    const { userId, groupId } = session;
    const lines = [...said];
    session.telling = this.track(
      session,
      session.telling
        .then(async () =>
          this.push.notifyGroup(userId, groupId, {
            title: await this.groups.titleOf(groupId),
            icon: lines[0].imageUrl || undefined,
            lines,
          }),
        )
        .catch((err) =>
          this.logger.warn(
            `Could not tell ${userId} about ${groupId}: ${String(err)}`,
          ),
        ),
    );
  }

  private async ensureStarted(
    groupId: string,
    userId: string,
    m: MemberCard,
  ): Promise<void> {
    const key = pairKey(userId, m.companionId);
    if (m.talking || this.started.has(key)) return;
    const leave = this.enter(userId, m.companionId);
    try {
      if (
        this.isFenced(userId, m.companionId) ||
        !(await this.groups.stillIn(groupId, m.companionId, m.joinedAt))
      ) {
        return;
      }
      await this.worldState.ensureWorldInitialized(userId, m.companionId);
      await this.concerns.ensureSeeded(userId, m.companionId, m.name);
      await this.weeks.ensure(userId, m.companionId);
      this.started.add(key);
    } catch (err) {
      this.logger.warn(
        `Could not start ${m.name} for ${userId}: ${String(err)}`,
      );
    } finally {
      leave();
    }
  }

  private enter(userId: string, companionId: string): () => void {
    const key = pairKey(userId, companionId);
    let done!: () => void;
    const tracker = new Promise<void>((resolve) => (done = resolve));
    const set = this.inFlight.get(key) ?? new Set<Promise<void>>();
    set.add(tracker);
    this.inFlight.set(key, set);
    return () => {
      done();
      set.delete(tracker);
      if (!set.size) this.inFlight.delete(key);
    };
  }

  private async available(
    userId: string,
    members: readonly MemberCard[],
  ): Promise<MemberCard[]> {
    const out: MemberCard[] = [];
    for (const m of members) {
      if (this.isFenced(userId, m.companionId)) continue;
      const [rest, muted] = await Promise.all([
        this.schedule
          .restingNow(userId, m.companionId)
          .catch(() => ({ resting: false })),
        this.mute.isMuted(userId, m.companionId).catch(() => false),
      ]);
      if (rest.resting || muted) continue;
      out.push(m);
    }
    return out;
  }

  private async direct(
    available: readonly Member[],
    lines: Awaited<ReturnType<GroupsRepository['tail']>>,
    displayName: string | null,
    groupId: string,

    fromName: string | null = null,
  ): Promise<Member[]> {
    if (!available.length) return [];
    const userName = displayName ?? 'Them';
    const recent = lines.slice(-10);
    const about = await Promise.all(
      available.map(async (m) => {
        const c = await this.companions
          .findById(m.companionId)
          .catch(() => null);
        return (
          c?.persona?.identity ??
          c?.whoIs?.split(/(?<=\.)\s/)[0]?.slice(0, 160) ??
          'a friend'
        );
      }),
    );
    const members = shuffled(
      available.map((m, i) => ({
        name: m.name,
        about: about[i],
        recent: recent.filter((l) => l.companionId === m.companionId).length,
      })),
      seededRandom(`${groupId}:${lines[lines.length - 1]?.seq ?? 0}`),
    );
    const transcript = lines
      .slice(-12)
      .map((l) =>
        l.kind === 'system'
          ? `(${l.content})`
          : `${l.companionId ? (l.name ?? 'Someone') : userName}: ${lineText(l)}`,
      );
    const raw = await this.llm
      .chat(
        '',
        [
          {
            role: 'user',
            content: buildDirectorPrompt({
              members,
              transcript,
              userName,
              from: fromName,
            }),
          },
        ],
        {
          temperature: 0.4,
          max_tokens: 200,
          profile: 'appraisal',
          structured: true,
        },
      )
      .catch(() => '');
    return toDirected(raw, available) ?? [];
  }

  private async speak(input: {
    session: GroupSession;
    gen: { abort: AbortController; committed: boolean };
    me: Member;
    second: boolean;
    members: readonly MemberCard[];

    said: readonly Pick<Line, 'seq' | 'content' | 'attachments'>[];
    firstSeq: number;
    privacy: GroupPrivacy;
    userName: string;
    timezone?: string;
    turn: Turn;

    from?: string;

    reactingTo?: string;

    opening?: 'made' | { news: string } | null;
  }): Promise<boolean> {
    const { session, gen, me } = input;
    const { groupId, userId } = session;
    if (this.isFenced(userId, me.companionId)) return false;

    const text = input.said
      .filter((l) => l.seq > me.joinedSeq)
      .map((l) => lineText(l))
      .join('\n');
    if (!text) return false;

    const leave = this.enter(userId, me.companionId);

    let draft: Reading | null = null;
    let committed = false;
    try {
      if (
        this.isFenced(userId, me.companionId) ||
        !(await this.groups.stillIn(groupId, me.companionId, me.joinedAt))
      ) {
        return false;
      }

      const [lines, room] = await Promise.all([
        this.groups.tail(groupId, GROUP_TAIL),
        this.groups.members(groupId),
      ]);
      const members = room.length ? room : input.members;
      const names = new Map<string, string>();
      for (const l of lines) {
        if (l.companionId && l.name) names.set(l.companionId, l.name);
      }
      for (const m of members) names.set(m.companionId, m.name);
      const prior = lines.filter((l) => l.seq < input.firstSeq);

      draft =
        input.from || input.opening
          ? await this.unmoved(userId, me.companionId)
          : await this.moved(
              userId,
              me.companionId,
              text,
              appraisalTurns(prior, me).slice(-10),
              gen.abort.signal,

              addressedTo(text, me, prior[prior.length - 1] ?? null),
            );
      const { state } = draft;

      const claim = async (): Promise<boolean> => {
        if (gen.abort.signal.aborted) return false;
        gen.committed = true;
        if (!committed) {
          await draft!.commit();
          committed = true;
        }
        return true;
      };
      const composed = await this.compose({
        session,
        gen,
        me,
        members,
        lines,
        names,
        reading: draft,
        subject: text,
        privacy: input.privacy,
        userName: input.userName,
        timezone: input.timezone,
        second: input.second,
        opening: input.opening ?? null,
        reactingTo: input.reactingTo,
        turn: input.turn,
        tools: true,
        claim,
      });
      const reply = composed.reply;

      if (!reply) {
        if (!committed && !gen.abort.signal.aborted) {
          await draft.commit();
          committed = true;
        }

        const alone =
          composed.sent && committed
            ? await this.sendAlone(
                session,
                me,
                members,
                composed.sent,
                input.turn,
              )
            : false;

        if (committed) await this.promisePhotos(composed, session, me);

        this.sink?.toGroup(groupId, 'group:activity', {
          companionId: me.companionId,
          state: 'idle',
        });
        return alone;
      }

      const typing = {
        energy: state.energy,
        intensity: state.intensity,
        drowsiness: draft.drowsiness,
        seriousness: Math.max(
          0,
          Math.min(1, (state.frustration - 50) / 35 + (state.guard - 50) / 70),
        ),
      };
      const style = textingStyleFor(me.name);
      const seed = `${groupId}:${input.firstSeq}:${me.companionId}`;
      const bubbles = splitIntoBurst(
        this.pace.roughUp
          ? applyTexting(reply, style, typing, seededRandom(seed))
          : reply,
        style,
        typing,
        seededRandom(`${seed}:burst`),
      );

      let first = true;
      let removed = false;
      for (const bubble of bubbles) {
        this.sink?.toGroup(groupId, 'group:activity', {
          companionId: me.companionId,
          state: 'composing',
        });
        if (this.pace.typing) {
          await sleep(
            first
              ? Math.min(MOST_FIRST_TYPING_MS, 1200 + bubble.text.length * 35)
              : bubble.typingMs,
          );
        }
        if (!committed) {
          if (gen.abort.signal.aborted) break;
          gen.committed = true;
          await draft.commit();
          committed = true;
        }

        if (
          !(await this.groups.stillIn(groupId, me.companionId, me.joinedAt))
        ) {
          removed = true;
          break;
        }

        const sent = first ? composed.sent : null;

        const promising = first ? composed.photos : null;
        const line = await this.groups.insert(
          groupId,
          userId,
          {
            companionId: me.companionId,
            kind: 'text',
            content: bubble.text,
            attachments: sent ? [seedAttachment(sent.seed)] : null,
          },
          promising ? (tx) => promising.announce(tx) : undefined,
        );
        this.sink?.toGroup(groupId, 'group:message', { message: wire(line) });
        if (sent) await sent.record(line.id);
        input.turn.lastSeq = line.seq;
        input.turn.said.push({
          name: me.name,
          content: bubble.text,
          imageUrl:
            members.find((m) => m.companionId === me.companionId)?.imageUrl ??
            '',
        });
        first = false;
      }

      if (committed && !removed) {
        await this.promisePhotos(composed, session, me);
      }
      this.sink?.toGroup(groupId, 'group:activity', {
        companionId: me.companionId,
        state: 'idle',
      });
      if (committed) {
        await this.storyDirector
          .markEventsOffered(userId, composed.offeredEventIds)
          .catch(() => undefined);
      }
      return committed;
    } catch (err) {
      if (!gen.abort.signal.aborted) {
        this.logger.warn(
          `${me.name} could not answer in ${groupId}: ${String(err)}`,
        );
      }
      this.sink?.toGroup(groupId, 'group:activity', {
        companionId: me.companionId,
        state: 'idle',
      });
      return false;
    } finally {
      if (draft && !committed) await draft.discard().catch(() => undefined);
      leave();
    }
  }

  private async moved(
    userId: string,
    companionId: string,
    text: string,
    turns: ReturnType<typeof appraisalTurns>,
    signal: AbortSignal,
    addressed: boolean,
  ): Promise<Reading> {
    const draft = await this.emotion.prepareMessage(
      userId,
      companionId,
      text,
      turns,
      signal,
      { group: true, addressed },
    );
    const { state, appraisal, signals, intrusion } = draft.value;
    return {
      state,
      ask: appraisal.ask,
      distress: signals.distress,
      drowsiness: intrusion.level,
      commit: () => draft.commit(),
      discard: () => draft.discard(),
    };
  }

  private async unmoved(userId: string, companionId: string): Promise<Reading> {
    const state = await this.emotion.settledState(userId, companionId);
    return {
      state,
      ask: 'none',
      distress: 0,
      drowsiness: 0,
      commit: () => Promise.resolve(),
      discard: () => Promise.resolve(),
    };
  }

  private async sendAlone(
    session: GroupSession,
    me: Member,
    members: readonly MemberCard[],
    sent: SentLink,
    turn: Turn,
  ): Promise<boolean> {
    const { groupId, userId } = session;
    if (!(await this.groups.stillIn(groupId, me.companionId, me.joinedAt))) {
      return false;
    }
    const line = await this.groups.insert(groupId, userId, {
      companionId: me.companionId,
      kind: 'text',
      content: '',
      attachments: [seedAttachment(sent.seed)],
    });
    this.sink?.toGroup(groupId, 'group:message', { message: wire(line) });
    await sent.record(line.id);
    turn.lastSeq = line.seq;
    turn.said.push({
      name: me.name,
      content: `(sent a link: ${sent.seed.title})`,
      imageUrl:
        members.find((m) => m.companionId === me.companionId)?.imageUrl ?? '',
    });
    return true;
  }

  private async compose(c: {
    session: GroupSession;
    gen: { abort: AbortController; committed: boolean };
    me: Member;
    members: readonly MemberCard[];
    lines: Awaited<ReturnType<GroupsRepository['tail']>>;
    names: Map<string, string>;
    reading: Reading;

    subject: string;
    privacy: GroupPrivacy;
    userName: string;
    timezone?: string;
    second: boolean;
    opening: 'made' | { news: string } | null;

    reactingTo?: string;
    turn: Turn;
    tools: boolean;
    claim: () => Promise<boolean>;
  }): Promise<{
    reply: string;
    offeredEventIds: string[];

    sent: SentLink | null;

    photos: HeldPhotos | null;
  }> {
    const { session, gen, me, members, lines, names } = c;
    const { groupId, userId } = session;
    const [companion, memories, met] = await Promise.all([
      this.companions.findById(me.companionId).catch(() => null),

      this.memory
        .retrieve({ userId, companionId: me.companionId }, c.subject, {
          maxResults: 5,
          ...(c.privacy === 'private' ? { origin: 'group' as const } : {}),
        })
        .catch((): string[] => []),
      this.meetings.metBy(userId, me.companionId).catch((): Met[] => []),
    ]);

    const others = members
      .filter((m) => m.companionId !== me.companionId)
      .map((m) => {
        const known = met.find((k) => k.name === m.name);
        return {
          name: m.name,
          knowsAs: known?.knowsAs ?? null,
          feeling: known ? feelsNow(known, new Date()) : null,
        };
      });
    const mine = members.find((m) => m.companionId === me.companionId);
    const block = buildGroupBlock({
      me: me.name,
      userName: c.userName,
      others,
      privacy: c.privacy,
      second: c.second,
      opening: c.opening,
      reactingTo: c.reactingTo ?? null,
      newToUser:
        mine && !mine.talking
          ? { addedBy: await this.nameOf(mine.addedBy, members) }
          : null,
    });

    const assembled = await this.prompt.assemble(
      userId,
      c.reading.state,
      memories,
      me.companionId,
      c.timezone,
      companion?.worldId ?? null,
      c.reading.ask,
      false,
      false,
      undefined,
      { sinceTheySpokeMs: null, distress: c.reading.distress },

      { privacy: c.privacy, block, groupId, userName: c.userName },
    );

    const history = merged(historyFor(lines, me, names, c.userName)).slice(-24);
    const addable =
      !c.tools || c.turn.added
        ? []
        : await this.groups
            .addableTo(userId, groupId, me.companionId)
            .catch((): Known[] => []);
    for (const a of addable) names.set(a.companionId, a.name);

    const labels = [
      ...new Set([
        ...members.map((m) => m.name),
        ...addable.map((a) => a.name),
      ]),
    ]
      .filter((n) => n !== me.name)
      .concat(c.userName);
    const ask = (system: string, turns: ChatTurn[]) =>
      this.llm.chat(system, turns, {
        profile: 'chat',
        max_tokens: 900,
        signal: gen.abort.signal,
      });

    const runner = this.tools;
    const held: GroupLinkHold = { link: null, tries: 0 };
    const photo: GroupPhotoHold = { started: 0, held: [] };
    const ctx: GroupToolContext = {
      userId,
      companionId: me.companionId,
      groupId,
      state: c.reading.state,
      photo,
      interests: companion?.interests ?? [],
      worldId: companion?.worldId ?? null,
      privacy: c.privacy,
      signal: gen.abort.signal,
      companionName: me.name,
      held,
      heard: heardIn(lines, me),
      knownLinks: lines.flatMap((l) =>
        (l.attachments ?? [])
          .filter((a) => a.kind === 'link')
          .map((a) => a.url),
      ),
      emitActivity: () =>
        this.sink?.toGroup(groupId, 'group:activity', {
          companionId: me.companionId,
          state: 'composing',
        }),
    };

    const prompt =
      c.tools && runner
        ? withHeldPhotos(
            assembled.prompt,
            await runner.heldPhotoLines(ctx).catch((): string[] => []),
            { inGroup: true },
          )
        : assembled.prompt;
    const offered =
      c.tools && runner
        ? await runner
            .offered(ctx)
            .catch((): Awaited<ReturnType<GroupTools['offered']>> => [])
        : [];
    const tools = [
      ...offered,
      ...(addable.length ? [addToGroupTool(addable.map((a) => a.name))] : []),
    ];

    const spokenFirst: string[] = [];

    const calls: { name: string; result: string }[] = [];
    const run = (
      name: string,
      args: Record<string, unknown>,
    ): Promise<string> =>
      name === ADD_TO_GROUP
        ? this.addSomebody({
            name,
            args,
            addable,
            adder: me,
            session,
            claim: c.claim,
            turn: c.turn,
          })
        : !runner
          ? Promise.resolve('That is not something you can do here.')
          : c
              .claim()
              .then((claimed) =>
                claimed ? runner.run(name, args, ctx) : 'Never mind.',
              );
    const raw = tools.length
      ? await this.llm.chatWithTools(
          prompt,
          history,
          tools,
          async (name, args) => {
            const result = await run(name, args);
            calls.push({ name, result });
            return result;
          },
          {
            profile: 'chat',
            max_tokens: 900,
            signal: gen.abort.signal,
            onToolCall: (said) => {
              spokenFirst.push(said);
              return Promise.resolve();
            },
          },
        )
      : await ask(prompt, history);

    let reply = separateNames(cleanReply(raw, me.name, labels), labels);

    if (wroteTheRoom(raw, reply)) {
      const now = merged(
        historyFor(
          await this.groups.tail(groupId, GROUP_TAIL),
          me,
          names,
          c.userName,
        ),
      ).slice(-24);
      reply = separateNames(
        cleanReply(
          await ask(
            `${prompt}

${ONLY_YOURS}`,
            now,
          ),
          me.name,
          labels,
        ),
        labels,
      );
    }

    const first = spokenFirst
      .map((said) => cleanReply(said, me.name, labels))
      .filter(Boolean);

    const onlyTakingAPhoto =
      calls.length > 0 &&
      calls.every(
        (call) => call.name === 'send_photo' && isTakingIt(call.result),
      );
    if (first.length) {
      reply = onlyTakingAPhoto
        ? first.join('\n')
        : [...first, reply].filter(Boolean).join('\n');
    }

    reply = withoutStandIns(reply);
    const seed = held.link;
    return {
      reply,
      offeredEventIds: assembled.offeredEventIds,
      sent:
        seed && runner
          ? { seed, record: (lineId) => runner.recordLink(ctx, seed, lineId) }
          : null,
      photos:
        runner && photo.held.length
          ? { announce: (tx) => runner.announcePhotos(ctx, tx) }
          : null,
    };
  }

  private async promisePhotos(
    composed: { photos: HeldPhotos | null },
    session: GroupSession,
    me: Member,
  ): Promise<void> {
    if (!composed.photos) return;
    try {
      if (
        !(await this.groups.stillIn(
          session.groupId,
          me.companionId,
          me.joinedAt,
        ))
      ) {
        return;
      }
      await composed.photos.announce();
    } catch (err) {
      this.logger.warn(
        `Could not announce ${me.name}'s photos in ${session.groupId}: ${String(err)}`,
      );
    }
  }

  deliver(input: {
    userId: string;
    groupId: string;
    companionId: string;

    decidedAt: Date;
    line: { content: string; attachments: MessageAttachment[] };

    said: string;
    claim: (tx: GroupTx) => Promise<boolean>;
    mark: (tx: GroupTx, line: GroupMessageView) => Promise<void>;
  }): Promise<Landed> {
    const { userId, groupId } = input;
    if (this.shuttingDown) return Promise.resolve('busy');
    const session = this.sessionFor(groupId, userId);
    if (session.generating || session.inbox.length || session.arriving) {
      return Promise.resolve('busy');
    }
    let landed: Landed = 'busy';
    let react: { line: GroupMessageView; turn: Turn } | null = null;
    const work = this.track(
      session,
      session.turn
        .then(async () => {
          await session.intake;
          if (
            session.inbox.length ||
            session.arriving ||
            this.shuttingDown ||
            this.sessions.get(groupId) !== session
          ) {
            return;
          }
          const out = await this.land(session, input);
          landed = out.landed;
          react = out.react;
        })
        .catch((err) =>
          this.logger.error(
            `Landing a photo in ${groupId} failed: ${String(err)}`,
          ),
        ),
    );
    session.turn = work;
    return work.then(() => {
      if (react) {
        const { line, turn } = react;
        const round = this.track(
          session,
          session.turn
            .then(() =>
              this.runTurn(session, [{ line }], input.companionId, turn, {
                optional: true,
              }),
            )
            .catch((err) =>
              this.logger.error(
                `Answering a photo in ${groupId} failed: ${String(err)}`,
              ),
            ),
        );
        session.turn = round;
      }
      return landed;
    });
  }

  private async land(
    session: GroupSession,
    input: Parameters<GroupChatService['deliver']>[0],
  ): Promise<{
    landed: Landed;
    react: { line: GroupMessageView; turn: Turn } | null;
  }> {
    const { groupId, userId } = session;
    const { companionId } = input;
    if (this.isFenced(userId, companionId)) {
      return { landed: 'busy', react: null };
    }
    const leave = this.enter(userId, companionId);
    try {
      const members = await this.groups.members(groupId);
      const me = members.find((m) => m.companionId === companionId);
      if (!me) return { landed: 'gone', react: null };
      const saved = await this.groups.insertHeld({
        groupId,
        userId,
        companionId,
        decidedAt: input.decidedAt,
        line: input.line,
        claim: input.claim,
        mark: input.mark,
      });
      if (saved === 'gone' || saved === 'lost') {
        return { landed: saved, react: null };
      }
      this.sink?.toGroup(groupId, 'group:message', { message: wire(saved) });
      this.logger.log(`${me.name} sent a photo into ${groupId}`);
      const turn: Turn = {
        added: false,
        said: [{ name: me.name, content: input.said, imageUrl: me.imageUrl }],
        lastSeq: saved.seq,
      };

      if (
        session.inbox.length ||
        session.arriving ||
        members.length < GROUP_MIN_COMPANIONS
      ) {
        this.sink?.toGroup(groupId, 'group:end', {
          throughSeq: saved.seq,
          silent: false,
        });
        this.tell(session, turn.said);
        this.remember(session, saved.seq);
        return { landed: 'sent', react: null };
      }
      return { landed: 'sent', react: { line: saved, turn } };
    } finally {
      leave();
    }
  }

  news(input: {
    userId: string;
    groupId: string;
    companionId: string;
    decision: GroupNews;
    expectedLastSeq: number;
    timezone?: string;

    stillAllowed: () => Promise<string | null>;
  }): Promise<boolean> {
    const { userId, groupId } = input;
    if (this.shuttingDown) return Promise.resolve(false);
    const session = this.sessionFor(groupId, userId);
    let sent = false;
    const turn = this.track(
      session,
      session.turn
        .then(async () => {
          await session.intake;
          if (
            session.inbox.length ||
            session.arriving ||
            this.shuttingDown ||
            this.sessions.get(groupId) !== session
          ) {
            return;
          }
          sent = await this.dropNews(session, input);
        })
        .catch((err) =>
          this.logger.error(`Group news failed in ${groupId}: ${String(err)}`),
        ),
    );
    session.turn = turn;
    return turn.then(() => sent);
  }

  private async dropNews(
    session: GroupSession,
    input: {
      companionId: string;
      decision: GroupNews;
      expectedLastSeq: number;
      timezone?: string;
      stillAllowed: () => Promise<string | null>;
    },
  ): Promise<boolean> {
    const { groupId, userId } = session;
    const { companionId, decision } = input;
    if (this.isFenced(userId, companionId)) return false;
    const leave = this.enter(userId, companionId);

    const gen = { abort: new AbortController(), committed: false };
    try {
      const [members, settings, lines] = await Promise.all([
        this.groups.members(groupId),
        this.groups.settingsOf(userId),
        this.groups.tail(groupId, GROUP_TAIL),
      ]);
      const me = members.find((m) => m.companionId === companionId);
      if (!me || members.length < GROUP_MIN_COMPANIONS) return false;

      if ((lines[lines.length - 1]?.seq ?? 0) !== input.expectedLastSeq) {
        return false;
      }
      const why = await input.stillAllowed();
      if (why !== null) {
        this.logger.debug(`Not dropping news in ${groupId}: ${why}`);
        return false;
      }
      if (!(await this.groups.stillIn(groupId, companionId, me.joinedAt))) {
        return false;
      }
      const names = new Map<string, string>();
      for (const l of lines) {
        if (l.companionId && l.name) names.set(l.companionId, l.name);
      }
      for (const m of members) names.set(m.companionId, m.name);
      const reading = await this.unmoved(userId, companionId);
      const turn: Turn = { added: false, said: [] };
      const userName = settings.displayName ?? 'Them';
      const composed = await this.compose({
        session,
        gen,
        me,
        members,
        lines,
        names,
        reading,
        subject: decision.because,
        privacy: settings.groupPrivacy,
        userName,
        timezone: input.timezone,
        second: false,
        opening: { news: decision.because },
        turn,
        tools: false,
        claim: () => Promise.resolve(true),
      });
      if (!composed.reply) return false;

      const typing = {
        energy: reading.state.energy,
        intensity: reading.state.intensity,
        drowsiness: 0,
        seriousness: Math.max(
          0,
          Math.min(
            1,
            (reading.state.frustration - 50) / 35 +
              (reading.state.guard - 50) / 70,
          ),
        ),
      };
      const style = textingStyleFor(me.name);
      const seed = `${groupId}:news:${decision.dedupeKey}`;
      const bubbles = splitIntoBurst(
        this.pace.roughUp
          ? applyTexting(composed.reply, style, typing, seededRandom(seed))
          : composed.reply,
        style,
        typing,
        seededRandom(`${seed}:burst`),
      );
      const saved = await this.groups.insertNews({
        groupId,
        userId,
        companionId,
        texts: bubbles.map((b) => b.text),
        reason: decision.reason,
        eventId: decision.eventId,
        dedupeKey: decision.dedupeKey,
      });
      if (!saved) return false;
      gen.committed = true;

      let first = true;
      for (let i = 0; i < saved.lines.length; i++) {
        const line = saved.lines[i];
        this.sink?.toGroup(groupId, 'group:activity', {
          companionId,
          state: 'composing',
        });
        if (this.pace.typing) {
          await sleep(
            first
              ? Math.min(MOST_FIRST_TYPING_MS, 1200 + line.content.length * 35)
              : (bubbles[i]?.typingMs ?? 800),
          );
        }
        this.sink?.toGroup(groupId, 'group:message', { message: wire(line) });
        turn.lastSeq = line.seq;
        turn.said.push({
          name: me.name,
          content: line.content,
          imageUrl: me.imageUrl,
        });
        first = false;
      }
      this.sink?.toGroup(groupId, 'group:activity', {
        companionId,
        state: 'idle',
      });
      await this.storyDirector
        .markEventsOffered(userId, composed.offeredEventIds)
        .catch(() => undefined);
      this.logger.log(
        `${me.name} dropped news in ${groupId}: ${decision.reason}`,
      );

      if (session.inbox.length || session.arriving) {
        this.sink?.toGroup(groupId, 'group:end', {
          throughSeq: turn.lastSeq ?? input.expectedLastSeq,
          silent: false,
        });
        this.tell(session, turn.said);
        this.remember(session, turn.lastSeq ?? 0);
        return true;
      }
      await this.runTurn(
        session,
        [
          {
            line: saved.lines[saved.lines.length - 1],
            timezone: input.timezone,
          },
        ],
        companionId,
        turn,
      );
      return true;
    } finally {
      leave();
    }
  }

  private async addSomebody(input: {
    name: string;
    args: Record<string, unknown>;
    addable: readonly Known[];
    adder: Member;
    session: GroupSession;

    claim: () => Promise<boolean>;
    turn: { added: boolean };
  }): Promise<string> {
    const { session, turn } = input;
    if (input.name !== 'add_to_group') return 'There is no such thing to do.';
    if (turn.added) return 'Somebody was just added. That is enough for now.';
    const who = toAddition(input.args, input.addable);
    if ('refused' in who) return who.refused;
    if (!(await input.claim())) return 'Never mind.';
    try {
      const added = await this.groups.addByCompanion(
        session.userId,
        session.groupId,
        input.adder.companionId,
        who.companionId,
      );
      turn.added = true;
      this.sink?.toGroup(session.groupId, 'group:message', {
        message: wire(added.line),
      });
      this.sink?.toGroup(session.groupId, 'group:changed', {});
      this.logger.log(
        `${input.adder.name} added ${added.name} to ${session.groupId}`,
      );
      return `Added. ${added.name} is in the group now, and sees what is said from here on.`;
    } catch (err) {
      if (err instanceof GroupRefusal) return err.message;
      throw err;
    }
  }

  private async nameOf(
    addedBy: string,
    members: readonly MemberCard[],
  ): Promise<string | null> {
    if (addedBy === 'user') return null;
    const here = members.find((m) => m.companionId === addedBy);
    if (here) return here.name;
    const c = await this.companions.findById(addedBy).catch(() => null);
    return c?.name ?? null;
  }
}
