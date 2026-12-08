import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { RelationshipService } from './relationship.service';

@Module({
  imports: [DatabaseModule],
  providers: [RelationshipService],
  exports: [RelationshipService],
})
export class RelationshipModule {}
