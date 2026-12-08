import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { DatabaseModule } from './database/database.module';
import { AuthModule } from './auth/auth.module';
import { DevUploadModule } from './dev-upload/dev-upload.module';
import { CompanionsModule } from './companions/companions.module';
import { ChatModule } from './chat/chat.module';
import { ConversationsModule } from './conversations/conversations.module';
import { RedisModule } from './redis/redis.module';
import { ScheduleModule } from '@nestjs/schedule';
import { MemoryModule } from './memory/memory.module';
import { StoryDirectorModule } from './director/story-director.module';
import { CuriosityModule } from './curiosity/curiosity.module';
import { InitiationModule } from './initiation/initiation.module';
import { HeldPhotosModule } from './held-photos/held-photos.module';
import { ReceiptsModule } from './receipts/receipts.module';
import { WorldStateModule } from './world-state/world-state.module';
import { ImagesModule } from './images/images.module';
import { ExpectationsModule } from './expectations/expectations.module';
import { ChannelsModule } from './channels/channels.module';
import { AccountModule } from './account/account.module';
import { TripDoorModule } from './trips/trip-door.module';
import { MeetingLooksModule } from './meetings/meeting-looks.module';
import { GroupsModule } from './groups/groups.module';

@Module({
  imports: [
    DatabaseModule,
    RedisModule,
    AuthModule,
    DevUploadModule,
    CompanionsModule,
    ChatModule,
    ConversationsModule,
    ScheduleModule.forRoot(),
    MemoryModule,
    StoryDirectorModule,
    CuriosityModule,
    InitiationModule,
    HeldPhotosModule,
    ReceiptsModule,
    WorldStateModule,
    ImagesModule,
    ExpectationsModule,

    ChannelsModule,

    AccountModule,

    TripDoorModule,
    MeetingLooksModule,

    GroupsModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
