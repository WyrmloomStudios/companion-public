import { Module } from '@nestjs/common';

import { DatabaseModule } from '../database/database.module';
import { NumbersRepository } from './numbers.repository';

@Module({
  imports: [DatabaseModule],
  providers: [NumbersRepository],
  exports: [NumbersRepository],
})
export class NumbersModule {}
