import { Module } from '@nestjs/common';

import { DatabaseModule } from '../database/database.module';
import { VicesRepository } from './vices.repository';

@Module({
  imports: [DatabaseModule],
  providers: [VicesRepository],
  exports: [VicesRepository],
})
export class VicesModule {}
