import { Injectable, Logger, Module } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { DatabaseModule } from '../database/database.module';
import { StoryDirectorModule } from '../director/story-director.module';
import { LifeModule } from '../life/life.module';
import { LlmModule } from '../llm/llm.module';
import { ScheduleModule } from '../schedule/schedule.module';
import { MeetingGenerator } from './meeting.generator';
import { MeetingsModule } from './meetings.module';

@Injectable()
export class MeetingsCron {
  private readonly logger = new Logger(MeetingsCron.name);
  private running = false;

  constructor(private readonly generator: MeetingGenerator) {}

  @Cron('50 22 * * *')
  async run(): Promise<void> {
    if (this.running) {
      this.logger.warn('Previous meeting sweep still running; skipping');
      return;
    }
    this.running = true;
    try {
      const tally = await this.generator.sweep();
      if (
        tally.met ||
        tally.caught ||
        tally.no ||
        tally.failed ||
        tally.stale
      ) {
        this.logger.log(
          `Meetings: ${tally.met} met, ${tally.caught} caught up, ${tally.no} no, ${tally.failed} failed, ${tally.stale} stale`,
        );
      }
    } catch (err) {
      this.logger.error(
        `Meeting sweep failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      this.running = false;
    }
  }
}

@Module({
  imports: [
    DatabaseModule,
    LifeModule,
    LlmModule,
    MeetingsModule,
    ScheduleModule,
    StoryDirectorModule,
  ],
  providers: [MeetingGenerator, MeetingsCron],
})
export class MeetingLooksModule {}
