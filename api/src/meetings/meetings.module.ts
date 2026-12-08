import { Module } from '@nestjs/common';

import { DatabaseModule } from '../database/database.module';
import { MeetingsRepository } from './meetings.repository';

@Module({
  imports: [DatabaseModule],
  providers: [MeetingsRepository],
  exports: [MeetingsRepository],
})
export class MeetingsModule {}
