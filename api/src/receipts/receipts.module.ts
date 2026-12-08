import { Module } from '@nestjs/common';
import { ChatModule } from '../chat/chat.module';
import { DatabaseModule } from '../database/database.module';
import { EmotionModule } from '../emotion/emotion.module';
import { ScheduleModule } from '../schedule/schedule.module';
import { ReceiptsCron } from './receipts.cron';
import { ReceiptsService } from './receipts.service';

@Module({
  imports: [ChatModule, DatabaseModule, EmotionModule, ScheduleModule],
  providers: [ReceiptsService, ReceiptsCron],
})
export class ReceiptsModule {}
