import { Module } from '@nestjs/common';
import { LlmModule } from '../llm/llm.module';
import { AppraisalService } from './appraisal.service';

@Module({
  imports: [LlmModule],
  providers: [AppraisalService],
  exports: [AppraisalService],
})
export class AppraisalModule {}
