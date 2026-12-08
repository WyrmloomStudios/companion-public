import { Module } from '@nestjs/common';

import { DatabaseModule } from '../database/database.module';
import { PeopleRepository } from './people.repository';

@Module({
  imports: [DatabaseModule],
  providers: [PeopleRepository],
  exports: [PeopleRepository],
})
export class PeopleModule {}
