import { Module } from '@nestjs/common';

import { DatabaseModule } from '../database/database.module';
import { BetweenRepository } from './between.repository';

@Module({
  imports: [DatabaseModule],
  providers: [BetweenRepository],
  exports: [BetweenRepository],
})
export class BetweenModule {}
