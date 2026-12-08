import { Inject, Injectable, Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import { companions } from '../../db/schema';
import { extractJson } from '../common/untrusted';
import { circumstancesOf } from '../companions/companion-persona';
import { DB_TOKEN } from '../database/database.tokens';
import { MessageRepository } from '../database/message.repository';
import { ExaService } from '../exa/exa.service';
import { currentAt } from '../life/life';
import { LifeRepository } from '../life/life.repository';
import { LlmService } from '../llm/llm.service';
import { SearchKind } from '../search/search-budget';
import { SearchBudgetService } from '../search/search-budget.service';
import {
  buildPickPrompt,
  buildQueryPrompt,
  Candidate,
  candidatesFrom,
  Query,
  toPick,
  toPickIndex,
  toQuery,
} from './finder';
import { FoundRepository, FoundSeed } from './found.repository';

const ACTIVE_WITHIN_MS = 7 * 24 * 60 * 60 * 1000;

const RECENT_TURNS = 10;

const COOLDOWN_MS = 48 * 60 * 60 * 1000;

const RESULTS = 6;

@Injectable()
export class FinderService {
  private readonly logger = new Logger(FinderService.name);

  constructor(
    @Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>,
    private readonly llm: LlmService,
    private readonly exa: ExaService,
    private readonly budget: SearchBudgetService,
    private readonly messages: MessageRepository,
    private readonly life: LifeRepository,
    private readonly found: FoundRepository,
  ) {}

  async sweep(
    only?: { userId: string; companionId: string },
    now = new Date(),
  ): Promise<number> {
    const pairs = only
      ? [only]
      : await this.messages.activePairs(ACTIVE_WITHIN_MS, now);

    let kept = 0;
    for (const pair of pairs) {
      try {
        const read = await this.propose(pair.userId, pair.companionId, now);
        if (!read.seed) {
          if (read.why !== 'nothing' && read.why !== 'one is kept')
            this.logger.debug(
              `Nothing found for ${pair.userId}/${pair.companionId}: ${read.why}`,
            );
          continue;
        }
        const row = await this.found.keep(
          pair.userId,
          pair.companionId,
          read.seed,
          now,
        );
        if (row) {
          kept += 1;
          this.logger.log(
            `${pair.companionId} found something to send: ${row.title} (${row.host})`,
          );
        }
      } catch (err) {
        this.logger.error(
          `Finder failed for ${pair.userId}/${pair.companionId}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }
    return kept;
  }

  async propose(
    userId: string,
    companionId: string,
    now = new Date(),
  ): Promise<{ seed: FoundSeed } | { seed: null; why: string }> {
    if (await this.found.kept(userId, companionId))
      return { seed: null, why: 'one is kept' };

    const [last] = await this.found.recent(userId, companionId, 1);
    if (
      last?.status === 'shared' &&
      last.sharedAt &&
      now.getTime() - last.sharedAt.getTime() < COOLDOWN_MS
    )
      return { seed: null, why: 'cooling off' };

    const [companion] = await this.db
      .select({
        name: companions.name,
        whoIs: companions.whoIs,
        persona: companions.persona,
        gender: companions.gender,
        pronouns: companions.pronouns,
        interests: companions.interests,
      })
      .from(companions)
      .where(eq(companions.id, companionId))
      .limit(1);
    if (!companion) return { seed: null, why: 'no such companion' };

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

    const asked = await this.llm.chat(
      buildQueryPrompt({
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
        interests: companion.interests ?? [],
        recentTurns: recent.map(
          (m) =>
            `${m.role === 'user' ? 'Them' : companion.name}: ${m.content.slice(0, 300)}`,
        ),
        recentlySent: (await this.found.recent(userId, companionId, 3)).map(
          (f) => ({ title: f.title, host: f.host }),
        ),
      }),
      [],
      {
        max_tokens: 300,
        temperature: 0.7,
        profile: 'appraisal',
        structured: true,
      },
    );
    const query = toQuery(extractJson(asked, 'object'), companion.name);
    if (!query.query) return { seed: null, why: query.why };

    return this.lookFor({
      userId,
      companionId,
      companionName: companion.name,
      persona: circumstancesOf({
        name: companion.name,
        whoIs: companion.whoIs ?? '',
        persona: companion.persona ?? null,
        gender: companion.gender,
        pronouns: companion.pronouns,
        life: living,
      }),
      query: query.query,
      charge: { kind: 'sharing', tool: 'finder' },
    });
  }

  async lookFor(input: {
    userId: string;
    companionId: string;
    companionName: string;

    persona?: string;
    query: Query;

    why?: string;

    alsoKnown?: readonly string[];
    charge: { kind: SearchKind; tool: string };

    onCandidates?: (candidates: readonly Candidate[]) => void;
  }): Promise<{ seed: FoundSeed } | { seed: null; why: string }> {
    const reservation = await this.budget.reserve({
      userId: input.userId,
      companionId: input.companionId,
      kind: input.charge.kind,
      tool: input.charge.tool,
      query: input.query.query,
    });
    if (!reservation) return { seed: null, why: 'no search budget' };

    let candidates: Candidate[];
    try {
      const results = await this.exa.search(input.query.query, RESULTS);
      const known = await this.found.knownUrls(input.userId, input.companionId);
      for (const url of input.alsoKnown ?? []) known.add(url);
      candidates = candidatesFrom(results, known);
      await this.budget.settle(reservation, 'done', results.length);
    } catch (err) {
      await this.budget.settle(reservation, 'failed');
      throw err;
    }
    input.onCandidates?.(candidates);
    if (!candidates.length) return { seed: null, why: 'nothing shareable' };

    const chosen = await this.llm.chat(
      buildPickPrompt({
        companionName: input.companionName,
        persona: input.persona,
        query: input.query,
        candidates,
      }),
      [],
      {
        max_tokens: 200,
        temperature: 0.4,
        profile: 'appraisal',
        structured: true,
      },
    );
    const parsed = extractJson(chosen, 'object');
    let pick: Candidate;
    let why: string;
    if (input.why) {
      const chosenOne = toPickIndex(parsed, candidates);
      if (!chosenOne.pick) return { seed: null, why: chosenOne.why };
      pick = chosenOne.pick;
      why = input.why;
    } else {
      const chosenOne = toPick(parsed, candidates, input.companionName);
      if (!chosenOne.pick) return { seed: null, why: chosenOne.why };
      pick = chosenOne.pick;
      why = chosenOne.why;
    }

    return {
      seed: {
        link: pick.link,
        title: pick.title,
        thumbnail: pick.thumbnail,
        why,
      },
    };
  }
}
