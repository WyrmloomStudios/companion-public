import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import { companions, emotionalState, expectations } from '../../db/schema';
import { extractJson } from '../common/untrusted';
import { circumstancesOf } from '../companions/companion-persona';
import { DB_TOKEN } from '../database/database.tokens';
import { MessageRepository } from '../database/message.repository';
import { configFromRow, currentState } from '../emotion/emotion.utils';
import { temperamentFor } from '../emotion/temperament';
import { areTerms } from '../expectations/terms';
import { currentAt } from '../life/life';
import { LifeRepository } from '../life/life.repository';
import { LlmService } from '../llm/llm.service';
import { buildWantPrompt, toWantSeed } from './want.generate';
import { ROMANTIC_WANTS_FROM, WantsRepository } from './wants.repository';

const ACTIVE_WITHIN_MS = 7 * 24 * 60 * 60 * 1000;

const RECENT_TURNS = 8;

const COOLDOWN_MS = {
  refused: 48 * 60 * 60 * 1000,
  missed: 24 * 60 * 60 * 1000,
  let_go: 24 * 60 * 60 * 1000,
  satisfied: 12 * 60 * 60 * 1000,
} as const;

@Injectable()
export class WantGenerator {
  private readonly logger = new Logger(WantGenerator.name);

  constructor(
    @Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>,
    private readonly llm: LlmService,
    private readonly life: LifeRepository,
    private readonly messages: MessageRepository,
    private readonly wants: WantsRepository,
  ) {}

  async sweep(
    only?: { userId: string; companionId: string },
    now = new Date(),
  ): Promise<number> {
    const pairs = only
      ? [only]
      : await this.messages.activePairs(ACTIVE_WITHIN_MS, now);

    let held = 0;
    for (const pair of pairs) {
      try {
        if (await this.consider(pair.userId, pair.companionId, now)) held += 1;
      } catch (err) {
        this.logger.error(
          `Wants failed for ${pair.userId}/${pair.companionId}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }
    return held;
  }

  async propose(
    userId: string,
    companionId: string,
    now = new Date(),
  ): Promise<
    | { seed: null; why: string }
    | { seed: NonNullable<ReturnType<typeof toWantSeed>['seed']> }
  > {
    if (await this.wants.open(userId, companionId))
      return { seed: null, why: 'one is open' };

    const [last] = await this.wants.recentlySettled(userId, companionId, 1);
    if (
      last?.settledAt &&
      last.status !== 'forming' &&
      last.status !== 'voiced'
    ) {
      const wait = COOLDOWN_MS[last.status];
      if (now.getTime() - last.settledAt.getTime() < wait)
        return { seed: null, why: `cooling off after ${last.status}` };
    }

    const [companion] = await this.db
      .select({
        name: companions.name,
        whoIs: companions.whoIs,
        persona: companions.persona,
        gender: companions.gender,
        pronouns: companions.pronouns,
      })
      .from(companions)
      .where(eq(companions.id, companionId))
      .limit(1);
    if (!companion) return { seed: null, why: 'no such companion' };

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
    if (!row) return { seed: null, why: 'no emotional state yet' };
    const temperament = temperamentFor(companion.name, configFromRow(row));
    const state = currentState(row, temperament, now.getTime());

    const recent = await this.messages.findMessages(
      userId,
      companionId,
      RECENT_TURNS,
    );
    if (!recent.length) return { seed: null, why: 'never spoken' };

    const living = await this.life
      .load(userId, companionId)
      .then((l) => currentAt(l, now).map((f) => f.detail))
      .catch(() => undefined);

    const open = await this.db
      .select({ terms: expectations.terms })
      .from(expectations)
      .where(
        and(
          eq(expectations.userId, userId),
          eq(expectations.companionId, companionId),
          inArray(expectations.resolution, ['pending']),
        ),
      )
      .limit(8);

    const romanticAllowed = state.closeness >= ROMANTIC_WANTS_FROM;
    const prompt = buildWantPrompt({
      companionName: companion.name,
      persona:
        circumstancesOf({
          name: companion.name,
          whoIs: companion.whoIs ?? '',
          persona: companion.persona ?? null,
          gender: companion.gender,
          pronouns: companion.pronouns,
          life: living,
        }) || 'an ordinary person with an ordinary life',
      temperament: {
        dominance: temperament.dominance,
        assertiveness: temperament.assertiveness,
        initiative: temperament.initiative,
        affectionSensitivity: temperament.affectionSensitivity,
      },
      state: {
        warmth: state.warmth,
        frustration: state.frustration,
        closeness: state.closeness,
        trustScore: state.trustScore,
      },
      recentTurns: recent.map(
        (m) =>
          `${m.role === 'user' ? 'Them' : companion.name}: ${m.content.slice(0, 400)}`,
      ),
      openAsks: open
        .map((o) => (areTerms(o.terms) ? o.terms.action : null))
        .filter((a): a is string => a !== null),
      recentWants: (
        await this.wants.recentlySettled(userId, companionId, 5)
      ).map((w) => ({
        what: w.what,
        outcome: outcomeOf(w.status, w.settledWhy),
      })),
      romanticAllowed,
    });

    const raw = await this.llm.chat(prompt, [], {
      max_tokens: 400,
      temperature: 0.9,
      profile: 'appraisal',
      structured: true,
    });

    const read = toWantSeed(
      extractJson(raw, 'object'),
      companion.name,
      romanticAllowed,
    );
    if (!read.seed) return { seed: null, why: read.why };
    return { seed: read.seed };
  }

  private async consider(
    userId: string,
    companionId: string,
    now: Date,
  ): Promise<boolean> {
    const read = await this.propose(userId, companionId, now);
    if (!read.seed) {
      if (read.why !== 'nothing' && read.why !== 'one is open')
        this.logger.debug(`No want for ${userId}/${companionId}: ${read.why}`);
      return false;
    }
    const held = await this.wants.hold(userId, companionId, read.seed, now);
    if (held)
      this.logger.log(
        `${companionId} now wants them to ${read.seed.what} (${read.seed.shape}, ${read.seed.strength}/10)`,
      );
    return held !== null;
  }
}

function outcomeOf(status: string, why: string | null): string {
  switch (status) {
    case 'satisfied':
      return why === 'partly' ? 'they partly did it' : 'they did it';
    case 'refused':
      return 'they said no';
    case 'missed':
      return 'they agreed and it did not happen';
    case 'let_go':
      return why === 'never_asked'
        ? 'you never got round to asking'
        : 'you let it go';
    default:
      return status;
  }
}
