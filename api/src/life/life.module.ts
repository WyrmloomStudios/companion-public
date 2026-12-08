import { Module } from '@nestjs/common';

import { DatabaseModule } from '../database/database.module';
import { LifeRepository } from './life.repository';

@Module({
  imports: [DatabaseModule],
  providers: [LifeRepository],
  exports: [LifeRepository],
})
export class LifeModule {}
