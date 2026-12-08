import { Global, Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { ScheduleModule } from '../schedule/schedule.module';
import { TripsModule } from '../trips/trips.module';
import { BodyService } from './body.service';

@Global()
@Module({
  imports: [DatabaseModule, ScheduleModule, TripsModule],
  providers: [BodyService],
  exports: [BodyService],
})
export class BodyModule {}
