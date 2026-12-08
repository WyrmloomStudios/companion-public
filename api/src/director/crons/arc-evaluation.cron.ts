import { Injectable, Logger, Inject } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { gt } from 'drizzle-orm';
import { DB_TOKEN } from '../../database/database.tokens';
import * as schema from '../../../db/schema';
import { emotionalState } from '../../../db/schema';
import { ArcProposalGenerator } from '../generators/arc-proposal.generator';

@Injectable()
export class ArcEvaluationCron {
  private readonly logger = new Logger(ArcEvaluationCron.name);

  constructor(
    @Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>,
    private arcProposal: ArcProposalGenerator,
  ) {}

  @Cron('0 0 * * *')
  async run(): Promise<void> {
    this.logger.log('ArcEvaluationCron: starting');

    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

    const activeStates = await this.db
      .select()
      .from(emotionalState)
      .where(gt(emotionalState.updatedAt, sevenDaysAgo));

    const BATCH_SIZE = 10;
    for (let i = 0; i < activeStates.length; i += BATCH_SIZE) {
      const batch = activeStates.slice(i, i + BATCH_SIZE);
      await Promise.all(
        batch.map((s) =>
          this.arcProposal
            .evaluateExistingArcs(s.userId, s.companionId)
            .catch((err) =>
              this.logger.error(
                `Arc eval failed ${s.userId}/${s.companionId}: ${err instanceof Error ? err.message : String(err)}`,
              ),
            ),
        ),
      );
    }

    this.logger.log('ArcEvaluationCron: complete');
  }
}
