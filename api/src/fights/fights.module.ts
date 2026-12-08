import { Module } from '@nestjs/common';

import { DatabaseModule } from '../database/database.module';
import { FightsRepository } from './fights.repository';

@Module({
  imports: [DatabaseModule],
  providers: [FightsRepository],
  exports: [FightsRepository],
})
export class FightsModule {}
