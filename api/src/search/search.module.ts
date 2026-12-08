import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { DatabaseModule } from '../database/database.module';
import { SearchBudgetService } from './search-budget.service';

@Module({
  imports: [DatabaseModule, ConfigModule],
  providers: [SearchBudgetService],
  exports: [SearchBudgetService],
})
export class SearchModule {}
