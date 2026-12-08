import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { DatabaseModule } from '../database/database.module';
import { PresenceService } from './presence.service';
import { PushController } from './push.controller';
import { PushService } from './push.service';

@Module({
  imports: [DatabaseModule, ConfigModule],
  controllers: [PushController],
  providers: [PresenceService, PushService],
  exports: [PresenceService, PushService],
})
export class PushModule {}
