import { Inject, Injectable, Logger } from '@nestjs/common';
import { fellFlat } from '../chat/steer';
import { eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import { companions } from '../../db/schema';
import { extractJson } from '../common/untrusted';
import { DB_TOKEN } from '../database/database.tokens';
import { ExaSearchResult, ExaService } from '../exa/exa.service';
import { Learned, toLearnedList } from '../knowledge/knowledge';
import { KnowledgeRepository } from '../knowledge/knowledge.repository';
import { currentAt, sourcedFrom } from '../life/life';
import { LifeRepository } from '../life/life.repository';
import { LlmService } from '../llm/llm.service';
import { SearchBudgetService } from '../search/search-budget.service';
import { FROM_LIFE, stillCares, toWondering, Wondering } from './curiosity';
import { CuriosityRepository, OpenQuestion } from './curiosity.repository';

const READ_ATTEMPTS = 2;

@Injectable()
export class CuriosityService {
  private readonly logger = new Logger(CuriosityService.name);

  constructor(
    @Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>,
    private curiosity: CuriosityRepository,
    private life: LifeRepository,
    private knowledge: KnowledgeRepository,
    private budget: SearchBudgetService,
    private exa: ExaService,
    private llm: LlmService,
  ) {}

  async tick(userId: string, companionId: string): Promise<void> {
    const reasons = await this.whatTheyCouldWonderAbout(userId, companionId);

    const open = await this.curiosity.open(userId, companionId);

    if (open) {
      if (!stillCares(open, reasons.all)) {
        await this.curiosity.settle(open.id, 'abandoned');
        this.logger.log(
          `${userId}/${companionId} stopped wondering "${open.question}" — the reason went`,
        );
      } else {
        await this.answer(userId, companionId, open);
        return;
      }
    }

    await this.findSomethingToWonderAbout(userId, companionId, reasons);
  }

  private async whatTheyCouldWonderAbout(
    userId: string,
    companionId: string,
  ): Promise<{ interests: string[]; circumstances: string[]; all: string[] }> {
    const [companion] = await this.db
      .select({ interests: companions.interests })
      .from(companions)
      .where(eq(companions.id, companionId))
      .limit(1);

    const interests = companion?.interests ?? [];

    const circumstances = await this.life
      .load(userId, companionId)
      .then((life) =>
        sourcedFrom(currentAt(life, new Date()), life, ['seed']).map(
          (f) => f.detail,
        ),
      )
      .catch(() => [] as string[]);

    return {
      interests,
      circumstances,
      all: [...interests, ...circumstances],
    };
  }

  private async findSomethingToWonderAbout(
    userId: string,
    companionId: string,
    reasons: { interests: string[]; circumstances: string[] },
  ): Promise<void> {
    const { interests, circumstances } = reasons;

    if (!interests.length && !circumstances.length) return;

    const prompt = `Somebody has been meaning to look something up. What is it?

WHAT THEY FOLLOW:
${interests.length ? interests.map((i) => `- ${i}`).join('\n') : '- (nothing in particular)'}

THEIR CIRCUMSTANCES:
${circumstances.length ? circumstances.map((c) => `- ${c}`).join('\n') : '- (nothing recorded)'}

Return ONE question, as JSON:
  {"question": "...", "because": "..."}

  question: what they would type into a search. About a SUBJECT -- a sport,
            a film, a place, how something works. Never about a person.
  because:  why it caught their attention. If it came from a line above,
            write exactly "${FROM_LIFE} <that line, copied word for word>".
            Copy it exactly; a paraphrase cannot be matched later and the
            question will be dropped. Otherwise write one short phrase in
            their own terms.

It should be something a real person would idly want to know and has not got
round to. Small is good: what is on at the local cinema, when the season
starts, how long a course takes, whether a place is any good.

Do NOT ask about:
  - any person, named or otherwise
  - anything about the people they talk to
  - anything they would have no reason to care about

If nothing fits, return {} and they simply are not wondering anything.

JSON only:`;

    const raw = await this.llm
      .chat('', [{ role: 'user', content: prompt }], {
        temperature: 0.8,
        max_tokens: 300,
        profile: 'appraisal' as const,
        structured: true,
      })
      .catch(() => '');

    const proposed = toWondering(extractJson(raw, 'object'));
    if (!proposed) return;

    const started = await this.curiosity.wonder(userId, companionId, proposed);
    if (started) {
      this.logger.log(
        `${userId}/${companionId} is wondering: "${started.question}"`,
      );
    }
  }

  private async answer(
    userId: string,
    companionId: string,
    open: OpenQuestion,
  ): Promise<void> {
    if (!(await this.curiosity.claim(open.id))) return;

    const reservation = await this.budget.reserve({
      userId,
      companionId,
      kind: 'curious',
      tool: 'curiosity',
      query: open.question,
    });

    if (!reservation) {
      await this.curiosity.release(open.id);
      return;
    }

    let results: ExaSearchResult[];
    try {
      results = await this.exa.search(open.question, 3);
    } catch (err) {
      await this.budget.settle(reservation, 'failed');

      await this.curiosity.release(open.id);
      this.logger.warn(
        `Could not answer "${open.question}": ${err instanceof Error ? err.message : String(err)}`,
      );
      return;
    }

    await this.budget.settle(reservation, 'done', results.length);

    if (results.length === 0) {
      await this.curiosity.settle(open.id, 'answered', reservation);
      return;
    }

    const learned = await this.readWhatSheFound(open, results);

    if (learned === null) {
      await this.curiosity.settle(open.id, 'answered', reservation);
      this.logger.warn(
        `Could not read what "${open.question}" turned up; closing it unlearned`,
      );
      return;
    }

    await this.knowledge.record(
      userId,
      companionId,
      null,
      reservation,
      learned,
    );

    await this.curiosity.settle(open.id, 'answered', reservation);

    this.logger.log(
      `${userId}/${companionId} looked up "${open.question}" and kept ${learned.length} fact(s)`,
    );
  }

  private async readWhatSheFound(
    open: OpenQuestion,
    results: readonly ExaSearchResult[],
  ): Promise<Learned[] | null> {
    const found = results
      .map((r) => `- ${r.title}: ${r.highlights.join(' ').slice(0, 600)}`)
      .join('\n');

    const prompt = `Somebody looked this up: "${open.question}"

WHAT THEY FOUND:
${found}

What do they now know? Return a JSON array, at most three:
  {"subject": "...", "fact": "...", "shelf": "never"}

  subject: a word or two for what it is about.
  fact:    one plain sentence, in the THIRD PERSON, as they would think it
           later. Only what the results actually say -- do not fill in,
           tidy up or complete anything that is not there.
  shelf:   how long it stays worth repeating as current: days, weeks,
           months, or never. Most things are never.

Leave out anything the results do not support, anything about a person, and
anything that is an advert rather than an answer. If the results did not
answer the question, return an empty array.

JSON only:`;

    for (let attempt = 1; attempt <= READ_ATTEMPTS; attempt += 1) {
      const raw = await this.llm
        .chat('', [{ role: 'user', content: prompt }], {
          temperature: 0.1,
          max_tokens: 400,
          profile: 'appraisal' as const,
          structured: true,
        })
        .catch(() => '');

      const parsed = extractJson(raw, 'array');

      if (!Array.isArray(parsed)) continue;

      const stamped = (parsed as unknown[]).map((row) =>
        typeof row === 'object' && row !== null
          ? { ...row, source: 'looked_up' }
          : row,
      );

      return toLearnedList(stamped);
    }

    return null;
  }

  async forPrompt(
    userId: string,
    companionId: string,
  ): Promise<Wondering | null> {
    return this.curiosity.open(userId, companionId).catch(() => null);
  }

  async noticeDeclined(
    userId: string,
    companionId: string,
    said: readonly { role: string; content: string }[],
  ): Promise<boolean> {
    const open = await this.curiosity.open(userId, companionId);
    if (!open) return false;
    if (!fellFlat({ question: open.question, said })) return false;

    await this.curiosity.settle(open.id, 'abandoned');
    this.logger.log(
      `${userId}/${companionId} let go of a question nobody picked up`,
    );
    return true;
  }
}
