import { Module } from '@nestjs/common';

import { DatabaseModule } from '../database/database.module';
import { GroupsRepository } from './groups.repository';

@Module({
  imports: [DatabaseModule],
  providers: [GroupsRepository],
  exports: [GroupsRepository],
})
export class GroupsStoreModule {}
