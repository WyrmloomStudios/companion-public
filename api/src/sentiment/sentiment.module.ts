import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { SentimentService } from './sentiment.service';
import { SentimentController } from './sentiment.controller';

@Module({
  imports: [ConfigModule],
  controllers: [SentimentController],
  providers: [SentimentService],
  exports: [SentimentService],
})
export class SentimentModule {}
