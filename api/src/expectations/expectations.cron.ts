import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { ExpectationsService } from './expectations.service';

@Injectable()
export class ExpectationsCron {
  private readonly logger = new Logger(ExpectationsCron.name);

  private running = false;

  private sweeping = false;

  constructor(private readonly expectations: ExpectationsService) {}

  @Cron('* * * * *')
  async run(): Promise<void> {
    if (this.running) {
      this.logger.warn('Previous sweep still running; skipping this tick');
      return;
    }

    this.running = true;
    try {
      await this.sweep();
    } catch (error) {
      this.logger.error(
        `Expectation sweep failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    } finally {
      this.running = false;
    }
  }

  @Cron('* * * * *')
  async runDue(): Promise<void> {
    if (this.sweeping) {
      this.logger.warn('Previous deadline sweep still running; skipping');
      return;
    }

    this.sweeping = true;
    try {
      const swept = await this.expectations.sweepDue();

      if (swept.closed || swept.settled || swept.deferred) {
        this.logger.log(
          `Deadlines: ${swept.examined} looked at, ${swept.closed} window(s) closed, ${swept.settled} settled, ${swept.deferred} put down`,
        );
      }
    } catch (error) {
      this.logger.error(
        `Deadline sweep failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    } finally {
      this.sweeping = false;
    }
  }

  private async sweep(): Promise<void> {
    const waiting = await this.expectations.pending();
    if (!waiting.length) return;

    let asked = 0;
    let applied = 0;
    const stopped: string[] = [];

    for (const conversationId of waiting) {
      try {
        const did = await this.expectations.drain(conversationId);
        asked += did.asked;
        applied += did.applied;
        if (did.stopped) stopped.push(`${conversationId}: ${did.stopped}`);
      } catch (error) {
        this.logger.error(
          `Could not drain ${conversationId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    if (asked || applied) {
      this.logger.log(
        `Read ${asked} message(s) across ${waiting.length} conversation(s); ${applied} changed an agreement`,
      );
    }
    if (stopped.length) {
      this.logger.warn(`Drains that stopped early -- ${stopped.join('; ')}`);
    }
  }
}
