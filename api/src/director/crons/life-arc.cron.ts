import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { gt } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../../db/schema';
import { emotionalState } from '../../../db/schema';
import { DB_TOKEN } from '../../database/database.tokens';
import { ArcProposalGenerator } from '../generators/arc-proposal.generator';
import { rollsTonight } from '../life-arc';

const ACTIVE_WITHIN_MS = 7 * 24 * 60 * 60 * 1000;

@Injectable()
export class LifeArcCron {
  private readonly logger = new Logger(LifeArcCron.name);
  private running = false;

  constructor(
    @Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>,
    private arcs: ArcProposalGenerator,
  ) {}

  @Cron('15 23 * * *')
  async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const since = new Date(Date.now() - ACTIVE_WITHIN_MS);
      const pairs = await this.db
        .select({
          userId: emotionalState.userId,
          companionId: emotionalState.companionId,
        })
        .from(emotionalState)
        .where(gt(emotionalState.updatedAt, since));

      let started = 0;
      for (const pair of pairs) {
        if (!rollsTonight(Math.random())) continue;

        const title = await this.arcs
          .proposeLifeArc(pair.userId, pair.companionId)
          .catch((err: unknown) => {
            this.logger.warn(
              `Life arc failed for ${pair.userId}/${pair.companionId}: ${
                err instanceof Error ? err.message : String(err)
              }`,
            );
            return null;
          });
        if (title) started++;
      }
      this.logger.log(
        `LifeArcCron: ${pairs.length} pairs, ${started} with something new`,
      );
    } catch (err) {
      this.logger.error(
        `Life arc sweep failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      this.running = false;
    }
  }
}
