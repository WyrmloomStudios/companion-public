import { Module } from '@nestjs/common';

import { DatabaseModule } from '../database/database.module';
import { DrivesRepository } from './drives.repository';

@Module({
  imports: [DatabaseModule],
  providers: [DrivesRepository],
  exports: [DrivesRepository],
})
export class DrivesModule {}
