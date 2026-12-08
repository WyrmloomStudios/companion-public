import { Injectable, Logger, Inject } from '@nestjs/common';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { eq, and, inArray } from 'drizzle-orm';
import { DB_TOKEN } from '../../database/database.tokens';
import * as schema from '../../../db/schema';
import {
  lifeArcs,
  arcEvaluations,
  emotionalState,
  companionWorldData,
  companions,
} from '../../../db/schema';
import { LlmService } from '../../llm/llm.service';
import {
  asBoolean,
  asInt,
  asOneOf,
  asRecord,
  asString,
  extractJson,
} from '../../common/untrusted';
import { randomUUID } from 'crypto';

import { MemoryService } from '../../memory/memory.service';
import { changeAt, currentAt, Life, LifeFact } from '../../life/life';
import {
  ProposedChange,
  renderCurrentLife,
  renderStandingClaims,
  toRetirements,
  resolveChange,
  toProposedChange,
} from '../../life/life.propose';
import { LifeRepository } from '../../life/life.repository';
import { LifeAftermathGenerator } from './life-aftermath.generator';
import { EmotionService } from '../../emotion/emotion.service';
import { ClaimsRepository, KnownClaim } from '../../memory/claims.repository';
import {
  ScheduleService,
  ScheduleState,
} from '../../schedule/schedule.service';
import { EmotionState } from '../../emotion/emotion.service';
import { configFromRow } from '../../emotion/emotion.utils';
import { temperamentFor } from '../../emotion/temperament';
import { SentimentResult } from '../../sentiment/sentiment.service';
import { ArcRow } from '../story-director.service';
import { RelationshipService } from '../../relationship/relationship.service';
import { currentState } from '../../emotion/emotion.utils';
import { getCodexUrl } from 'src/config/codex.config';
import { fetchPage } from 'src/utils/fetch-page';
import {
  allowedLifeStatuses,
  buildLifeArcPrompt,
  daysSince,
  isStaleLifeArc,
  latelyLines,
  lifeArcGuidance,
  mayStartLifeArc,
  MOST_ACTIVE_ARCS,
  toLifeArc,
} from '../life-arc';
import { breaksHardLimits } from '../hard-limits';

type ArcProposal = {
  title: string;
  description: string;
  emotionalWeight: number;
  scope: 'GLOBAL' | 'USER';
  triggersDailyEvents: boolean;
};

type EvaluationResult = {
  newStatus: ArcRow['status'];
  reasoning: string;

  change: ProposedChange | null;
};

const EVALUATION_ATTEMPTS = 2;

const ARC_SCOPES = ['GLOBAL', 'USER'] as const;

const ARC_STATUSES = [
  'BREWING',
  'ACTIVE',
  'RESOLVING',
  'RESOLVED',
  'INTERRUPTED',
] as const;

function toArcProposal(value: unknown): ArcProposal | null {
  const record = asRecord(value);
  if (!record) return null;

  const title = asString(record.title, 200);
  const description = asString(record.description, 2000);
  const scope = asOneOf(record.scope, ARC_SCOPES);
  const emotionalWeight = asInt(record.emotionalWeight, 1, 10);

  if (!title || !description || !scope || emotionalWeight === null) {
    return null;
  }

  return {
    title,
    description,
    scope,
    emotionalWeight,
    triggersDailyEvents: asBoolean(record.triggersDailyEvents, true),
  };
}

function toEvaluationResult(
  value: unknown,
  currentLifeCount: number,
): EvaluationResult | null {
  const record = asRecord(value);
  if (!record) return null;

  const newStatus = asOneOf(record.newStatus, ARC_STATUSES);
  const reasoning = asString(record.reasoning, 1000);
  if (!newStatus || !reasoning) return null;

  const change =
    record.lifeChanged === true
      ? toProposedChange(record.lifeChange, currentLifeCount)
      : null;

  return { newStatus, reasoning, change };
}

@Injectable()
export class ArcProposalGenerator {
  private readonly logger = new Logger(ArcProposalGenerator.name);

  constructor(
    @Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>,
    private llm: LlmService,
    private memory: MemoryService,
    private schedule: ScheduleService,
    private relationship: RelationshipService,
    private life: LifeRepository,
    private claims: ClaimsRepository,
    private aftermath: LifeAftermathGenerator,

    private emotion: EmotionService,
  ) {}

  screenForProposal(
    state: EmotionState,
    prev: EmotionState,
    sentiment: SentimentResult,
  ): boolean {
    if (state.trustScore - prev.trustScore > 0.08) return true;
    if (state.frustration > 75 && prev.frustration <= 75) return true;
    if (state.closeness > 60 && prev.closeness <= 60) return true;
    if (sentiment.axes.intensity > 75) return true;
    return false;
  }

  async propose(
    userId: string,
    companionId: string,
    state: EmotionState,
    existingArcs: ArcRow[],
    worldId: string | null,
  ): Promise<void> {
    let factionLore: string | null = null;
    const [memories, scheduleState] = await Promise.all([
      this.memory.retrieve({ userId, companionId }, 'arc proposal context', {
        maxResults: 5,
      }),
      this.schedule.getScheduleState(userId, companionId).catch(() => null),
    ]);

    const worldData = await this.db
      .select()
      .from(companionWorldData)
      .where(
        and(
          eq(companionWorldData.userId, userId),
          eq(companionWorldData.companionId, companionId),
        ),
      )
      .limit(1);

    if (worldData[0]?.faction) {
      const url = getCodexUrl(worldData[0].faction.toLowerCase());
      if (url) factionLore = await fetchPage(url).catch(() => null);
    }

    const prompt = this.buildProposalPrompt(
      state,
      existingArcs,
      memories,
      scheduleState,
      factionLore,
    );

    const raw = await this.llm.chat('', [{ role: 'user', content: prompt }], {
      temperature: 0.7,
      max_tokens: 500,
      profile: 'appraisal' as const,
      structured: true,
    });

    const proposal = toArcProposal(extractJson(raw, 'object'));

    if (!proposal) {
      this.logger.warn('ArcProposalGenerator: no usable proposal');
      return;
    }

    const isAllowed = await this.checkHardLimits(companionId, proposal);
    if (!isAllowed) return;

    await this.db.insert(lifeArcs).values({
      companionId,

      userId,
      scope: proposal.scope,
      title: proposal.title,
      description: proposal.description,
      emotionalWeight: proposal.emotionalWeight,
      status: 'BREWING',
      triggersDailyEvents: proposal.triggersDailyEvents,
      worldId: worldId,
    });

    this.logger.log(`ArcProposalGenerator: new arc — "${proposal.title}"`);
  }

  async proposeLifeArc(
    userId: string,
    companionId: string,
    now = new Date(),
  ): Promise<string | null> {
    const arcs = await this.getActiveArcs(userId, companionId);
    if (arcs.length >= MOST_ACTIVE_ARCS) return null;

    const own = await this.db
      .select({
        title: lifeArcs.title,
        status: lifeArcs.status,
        startedAt: lifeArcs.startedAt,
      })
      .from(lifeArcs)
      .where(
        and(
          eq(lifeArcs.companionId, companionId),
          eq(lifeArcs.userId, userId),
          eq(lifeArcs.origin, 'life'),
        ),
      );
    if (!mayStartLifeArc(own, now)) return null;

    const [companion] = await this.db
      .select({
        name: companions.name,
        persona: companions.persona,
        worldId: companions.worldId,
      })
      .from(companions)
      .where(eq(companions.id, companionId))
      .limit(1);
    if (!companion) return null;

    const life = await this.life.load(userId, companionId);
    const persona = companion.persona as { identity?: string } | null;

    const raw = await this.llm.chat(
      '',
      [
        {
          role: 'user',
          content: buildLifeArcPrompt({
            name: companion.name,
            identity: persona?.identity ?? null,
            life: currentAt(life, now),
            arcs,
            lately: latelyLines(life.facts, own, now),
            today: now.toISOString().slice(0, 10),
          }),
        },
      ],
      {
        temperature: 0.8,
        max_tokens: 2000,
        profile: 'appraisal' as const,
        structured: true,
      },
    );

    const arc = toLifeArc(extractJson(raw, 'object'));
    if (!arc) return null;

    const allowed = await this.checkHardLimits(companionId, {
      ...arc,
      scope: 'USER',
      triggersDailyEvents: true,
    });
    if (!allowed) return null;

    await this.db.insert(lifeArcs).values({
      companionId,

      userId,
      scope: 'USER',
      origin: 'life',
      title: arc.title,
      description: arc.description,
      emotionalWeight: arc.emotionalWeight,
      status: 'BREWING',
      triggersDailyEvents: true,
      worldId: companion.worldId,
    });

    this.logger.log(
      `ArcProposalGenerator: something started in a life -- "${arc.title}"`,
    );
    return arc.title;
  }

  async evaluateExistingArcs(
    userId: string,
    companionId: string,
    now = new Date(),
  ): Promise<void> {
    const arcs = await this.getActiveArcs(userId, companionId);
    if (!arcs.length) return;

    const [rows, memories] = await Promise.all([
      this.db
        .select({ id: emotionalState.id })
        .from(emotionalState)
        .where(
          and(
            eq(emotionalState.userId, userId),
            eq(emotionalState.companionId, companionId),
          ),
        )
        .limit(1),
      this.memory.retrieve({ userId, companionId }, 'story arc evaluation', {
        maxResults: 5,
      }),
    ]);

    const state = rows[0]
      ? await this.emotion.getState(userId, companionId)
      : null;

    const judged = state ? arcs : arcs.filter((arc) => arc.origin === 'life');
    if (judged.length < arcs.length) {
      this.logger.warn(
        `ArcProposalGenerator: ${userId}/${companionId} has no emotional state; ` +
          `skipping ${arcs.length - judged.length} relationship arc(s)`,
      );
    }

    await Promise.all(
      judged.map((arc) =>
        this.evaluateSingleArc(userId, companionId, arc, state, memories, now),
      ),
    );
  }

  async getActiveArcs(userId: string, companionId: string): Promise<ArcRow[]> {
    return this.db
      .select()
      .from(lifeArcs)
      .where(
        and(
          eq(lifeArcs.userId, userId),
          eq(lifeArcs.companionId, companionId),
          inArray(lifeArcs.status, ['BREWING', 'ACTIVE', 'RESOLVING']),
        ),
      );
  }

  private async readEvaluation(
    arc: ArcRow,
    prompt: string,
    currentLifeCount: number,
    allowed?: readonly string[],
  ): Promise<EvaluationResult | null> {
    for (let attempt = 1; attempt <= EVALUATION_ATTEMPTS; attempt++) {
      const raw = await this.llm.chat('', [{ role: 'user', content: prompt }], {
        temperature: 0.4,

        max_tokens: 4000,
        profile: 'appraisal' as const,
        structured: true,
      });

      const result = toEvaluationResult(
        extractJson(raw, 'object'),
        currentLifeCount,
      );

      if (result && allowed && !allowed.includes(result.newStatus)) {
        this.logger.warn(
          `ArcProposalGenerator: arc ${arc.id} answered ${result.newStatus}, ` +
            `not one of ${allowed.join('/')} (attempt ${attempt}/${EVALUATION_ATTEMPTS})`,
        );
        continue;
      }

      if (result) return result;

      this.logger.warn(
        `ArcProposalGenerator: arc ${arc.id} gave no usable evaluation ` +
          `(attempt ${attempt}/${EVALUATION_ATTEMPTS})`,
      );
    }

    return null;
  }

  private async commitLifeChange(
    userId: string,
    companionId: string,
    arc: ArcRow,
    life: Life,
    shown: LifeFact[],
    result: EvaluationResult,
  ): Promise<void> {
    if (!result.change) return;

    const day = new Date().toISOString().slice(0, 10);
    await this.landLifeChange(userId, companionId, result.change, life, shown, {
      source: 'arc',
      sourceId: arc.id,
      dedupeKey: `${arc.id}:${result.newStatus}:${day}`,
      label: `Arc ${arc.id}`,
    });
  }

  async landLifeChange(
    userId: string,
    companionId: string,
    change: ProposedChange,
    life: Life,
    shown: LifeFact[],
    meta: {
      source: 'arc' | 'event';
      sourceId: string;
      dedupeKey: string;

      label: string;

      happenedAt?: Date | null;
    },
  ): Promise<boolean> {
    const outcome = await this.life.apply(
      userId,
      companionId,
      resolveChange(change, shown, {
        id: `life_${randomUUID()}`,
        at: changeAt(meta.happenedAt, life, new Date()),
        source: meta.source,
        sourceId: meta.sourceId,
        dedupeKey: meta.dedupeKey,
        basedOnVersion: life.version,
      }),
    );

    if (!outcome.ok) {
      this.logger.log(
        `${meta.label} proposed a life change and it did not stick: ${outcome.reason}`,
      );
      return false;
    }

    this.logger.log(`${meta.label} changed a life: ${change.reason}`);

    await this.aftermath
      .follow(userId, companionId, {
        reason: change.reason,
        ended: change.ends.map((e) => shown[e.index - 1].detail),
        started: change.starts.map((f) => f.detail),
      })
      .catch((err: unknown) =>
        this.logger.warn(
          `${meta.label} changed a life but its week and concerns did not follow: ` +
            `${err instanceof Error ? err.message : String(err)}`,
        ),
      );

    await this.reconcileClaims(userId, companionId, change).catch(
      (err: unknown) =>
        this.logger.warn(
          `${meta.label} changed a life but could not retire its claims: ` +
            `${err instanceof Error ? err.message : String(err)}`,
        ),
    );

    return true;
  }

  private async evaluateSingleArc(
    userId: string,
    companionId: string,
    arc: ArcRow,
    state: EmotionState | null,
    memories: string[],
    now: Date,
  ): Promise<void> {
    if (isStaleLifeArc(arc, now)) {
      await this.db.insert(arcEvaluations).values({
        arcId: arc.id,
        previousStatus: arc.status,
        newStatus: 'INTERRUPTED',
        reasoning: 'It never came to anything.',
      });
      await this.db
        .update(lifeArcs)
        .set({
          status: 'INTERRUPTED',
          lastEvaluatedAt: now,
          resolvedAt: now,
          updatedAt: now,
        })
        .where(eq(lifeArcs.id, arc.id));
      this.logger.log(
        `ArcProposalGenerator: arc "${arc.title}" fizzled after ${daysSince(arc.startedAt, now)} days`,
      );
      return;
    }

    const life = await this.life.load(userId, companionId);
    const shown = currentAt(life, new Date());

    const prompt = this.buildEvaluationPrompt(arc, state, memories, shown, now);

    const result = await this.readEvaluation(
      arc,
      prompt,
      shown.length,
      arc.origin === 'life' ? this.lifeMenu(arc, now) : undefined,
    );

    if (!result) {
      this.logger.error(
        `ArcProposalGenerator: arc ${arc.id} could not be evaluated after ` +
          `${EVALUATION_ATTEMPTS} attempts; any life change it carried is unseen`,
      );
      return;
    }

    if (result.change) {
      await this.commitLifeChange(
        userId,
        companionId,
        arc,
        life,
        shown,
        result,
      );
    }

    if (result.newStatus === arc.status) {
      this.logger.verbose(
        `ArcProposalGenerator: arc "${arc.title}" stays ${arc.status} — ${result.reasoning}`,
      );
      return;
    }

    await this.db.insert(arcEvaluations).values({
      arcId: arc.id,
      previousStatus: arc.status,
      newStatus: result.newStatus,
      reasoning: result.reasoning,
    });

    await this.db
      .update(lifeArcs)
      .set({
        status: result.newStatus,

        lastEvaluatedAt: now,
        resolvedAt: ['RESOLVED', 'INTERRUPTED'].includes(result.newStatus)
          ? now
          : null,
        updatedAt: new Date(),
      })
      .where(eq(lifeArcs.id, arc.id));

    if (
      result.newStatus !== arc.status &&
      arc.userId &&
      arc.worldId &&
      arc.origin !== 'life'
    ) {
      const [joined] = await this.db
        .select({ state: emotionalState, name: companions.name })
        .from(emotionalState)
        .innerJoin(companions, eq(companions.id, emotionalState.companionId))
        .where(
          and(
            eq(emotionalState.userId, arc.userId),
            eq(emotionalState.companionId, arc.companionId),
          ),
        )
        .limit(1);

      const emotionRow = joined?.state;

      if (emotionRow) {
        await this.relationship
          .evaluateFromArc(
            arc.userId,
            arc.companionId,
            arc.worldId,
            { ...arc, status: result.newStatus },

            currentState(
              emotionRow,
              temperamentFor(joined.name, configFromRow(emotionRow)),
            ),
          )
          .catch((err: unknown) =>
            this.logger.warn(
              `Relationship eval failed: ${err instanceof Error ? err.message : String(err)}`,
            ),
          );
      }
    }

    this.logger.log(
      `ArcProposalGenerator: arc "${arc.title}" → ${result.newStatus} — ${result.reasoning}`,
    );
  }

  private lifeMenu(arc: ArcRow, now: Date): string[] {
    return allowedLifeStatuses(
      arc.status,
      daysSince(arc.startedAt, now),

      daysSince(arc.lastEvaluatedAt ?? arc.startedAt, now),
    );
  }

  private async checkHardLimits(
    companionId: string,
    proposal: ArcProposal,
  ): Promise<boolean> {
    const [limits] = await this.db
      .select()
      .from(schema.companionEventHardLimits)
      .where(eq(schema.companionEventHardLimits.companionId, companionId))
      .limit(1);

    if (!limits) return true;

    return !breaksHardLimits(proposal, limits);
  }

  private buildProposalPrompt(
    state: EmotionState,
    existingArcs: ArcRow[],
    memories: string[],
    scheduleState: ScheduleState | null,
    factionLore: string | null,
  ): string {
    return `You are a story director for a companion AI. Based on the current relationship state, propose a new story arc that could naturally start brewing.

RELATIONSHIP STATE:
- Trust: ${state.trustScore.toFixed(2)} / 1.0
- Closeness: ${Math.round(state.closeness)} / 100
- Warmth: ${Math.round(state.warmth)} / 100
- Frustration: ${Math.round(state.frustration)} / 100
- Inhibition: ${Math.round(state.inhibition)} / 100
- Familiarity: ${state.familiarity.toFixed(2)} / 1.0

RECENT MEMORIES:
${memories.map((m) => `- ${m}`).join('\n')}

EXISTING ARCS (avoid duplicating):
${existingArcs.map((a) => `- ${a.title} (${a.status})`).join('\n') || 'None'}

${scheduleState?.current ? `COMPANION CURRENTLY: ${scheduleState.current.activity}` : ''}

${factionLore ? `WORLD DATA: ${factionLore}` : ''}

Propose ONE story arc that fits naturally. Return JSON only:
{
  "title": "short arc title",
  "description": "2-3 sentence description of what is brewing and why",
  "emotionalWeight": <1-10>,
  "scope": "USER" or "GLOBAL",
  "triggersDailyEvents": <true or false>
}

Rules:
- Must feel earned based on the relationship state
- Must be realistic and character appropriate
- emotionalWeight above 7 only for major life events
- If nothing feels earned, return null`;
  }

  private async reconcileClaims(
    userId: string,
    companionId: string,
    change: ProposedChange,
  ): Promise<void> {
    const standing = await this.claims.forPrompt(userId, companionId);
    if (standing.length === 0) return;

    const raw = await this.llm.chat(
      '',
      [
        {
          role: 'user',
          content: this.buildReconciliationPrompt(change, standing),
        },
      ],
      {
        temperature: 0.2,
        max_tokens: 2000,
        profile: 'appraisal' as const,
        structured: true,
      },
    );

    const indices = toRetirements(extractJson(raw, 'object'), standing.length);
    if (indices.length === 0) return;

    const ids = indices
      .map((index) => standing[index - 1]?.id)
      .filter((id): id is string => typeof id === 'string');

    await this.claims.retire(userId, companionId, ids);
  }

  private buildReconciliationPrompt(
    change: ProposedChange,
    standing: KnownClaim[],
  ): string {
    return `Something has changed in a person's life.

WHAT CHANGED:
${change.reason}
${change.starts.map((s) => `- now true: ${s.detail}`).join('\n')}

WHAT THEY HAVE TOLD SOMEONE ABOUT THEMSELVES:
${renderStandingClaims(standing)}

Which of those statements has this change made history?

They were true when they were made and are not lies now. They have simply
stopped describing the present, and should stop being repeated as current.

Judge each one on meaning, not on subject. Leaving a gym makes "you train
people at a gym" history. It does not touch "you met your closest friend at
that gym", because leaving does not unmeet them, and it does not touch a
sibling, a car or a hometown that is exactly as true as it was.

Retire nothing unless this change is what made it untrue. An empty list is
a normal answer and usually the right one.

Return JSON only:
{ "retires": [1] }

The numbers are line numbers from the list above. Only those exist.`;
  }

  private buildEvaluationPrompt(
    arc: ArcRow,

    state: EmotionState | null,
    memories: string[],
    life: LifeFact[],
    now: Date,
  ): string {
    const relationship = state
      ? `- Trust: ${state.trustScore.toFixed(2)} / 1.0
- Closeness: ${Math.round(state.closeness)} / 100
- Warmth: ${Math.round(state.warmth)} / 100
- Frustration: ${Math.round(state.frustration)} / 100
- Familiarity: ${state.familiarity.toFixed(2)} / 1.0`
      : '- (not known)';
    const first =
      arc.origin === 'life'
        ? lifeArcGuidance(
            daysSince(arc.startedAt, now),
            this.lifeMenu(arc, now),
          )
        : `- BREWING -> ACTIVE only if conditions have meaningfully progressed
- ACTIVE -> RESOLVING only if the core tension is releasing
- INTERRUPTED if something has clearly closed the arc before it activated
- Keep the current status if nothing significant has changed`;

    return `You are a story director evaluating whether a story arc should progress.

ARC:
Title: ${arc.title}
Description: ${arc.description}
Current status: ${arc.status}
Emotional weight: ${arc.emotionalWeight}
Started: ${arc.startedAt.toISOString()}

RELATIONSHIP STATE:
${relationship}

RECENT MEMORIES:
${memories.map((m) => `- ${m}`).join('\n')}

LIFE RIGHT NOW:
${renderCurrentLife(life)}

Answer two separate questions.

FIRST: should this arc progress, stay the same, or be interrupted?
${first}

SECOND, and independently: is any line in LIFE RIGHT NOW no longer true,
or is something true now that is not listed there?

Read each line and decide. They left the job on line 1, or they did not. It
ended with the person on line 3, or it did not.

This is a question about facts, not feelings. A plan, a hope, a decision
still being weighed, or a hard week changes nothing. Hating the gym is not
leaving the gym. Handing in a notice is.

The two answers are independent. The job can be taken while the arc about
settling in stays ACTIVE. An arc can reach RESOLVED with nothing in the life
above being different.

Return JSON only:
{
  "newStatus": "BREWING" | "ACTIVE" | "RESOLVING" | "RESOLVED" | "INTERRUPTED",
  "reasoning": "one sentence explanation",
  "lifeChanged": true,
  "lifeChange": {
    "reason": "one sentence, what happened",
    "ends": [{ "index": 1, "reason": "ended" }],
    "starts": [{ "kind": "a word", "subject": "a word or two", "detail": "one sentence, second person, addressed to the companion" }]
  }
}

When nothing about the life above has changed, "lifeChanged" is false and
"lifeChange" is null. That is a normal answer and most weeks it is the right
one.

- "index" is the number of a line in LIFE RIGHT NOW that stopped being
  true. Only those numbers exist.
- "reason" is "ended" if it was true and is now over, or "corrected" if it
  was never true and was recorded in error.
- "starts" is what is true now that was not listed before. A line above
  that already says it -- in any words -- means it is not new: leave it out.
  If the arc's story is already told in LIFE RIGHT NOW, nothing changed.
- A change may end something, start something, or both. Nothing has to
  replace what ended; being out of work or on their own for a while is
  ordinary.
- When something ends and nothing takes its place, start a line saying
  what is true now. A line that only disappears reads as if it was never
  there.`;
  }
}
