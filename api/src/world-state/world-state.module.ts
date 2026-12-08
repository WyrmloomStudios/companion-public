import { Module } from '@nestjs/common';
import { WorldStateService } from './world-state.service';
import { DatabaseModule } from '../database/database.module';

@Module({
  imports: [DatabaseModule],
  providers: [WorldStateService],
  exports: [WorldStateService],
})
export class WorldStateModule {}
