import { Module } from '@nestjs/common';
import { ScheduleService } from './schedule.service';
import { MuteService } from '../mute/mute.service';
import { TripsModule } from '../trips/trips.module';

@Module({
  imports: [TripsModule],
  providers: [ScheduleService, MuteService],
  exports: [ScheduleService, MuteService],
})
export class ScheduleModule {}
