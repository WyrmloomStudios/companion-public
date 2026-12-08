import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { ChatModule } from '../chat/chat.module';
import { ConversationsModule } from '../conversations/conversations.module';
import { DatabaseModule } from '../database/database.module';
import { MemoryModule } from '../memory/memory.module';
import { GroupsStoreModule } from '../groups/groups-store.module';
import { AccountController } from './account.controller';
import { AccountRepository } from './account.repository';
import { AccountDeletionService } from './account.service';

@Module({
  imports: [
    DatabaseModule,
    AuthModule,
    ChatModule,
    ConversationsModule,
    MemoryModule,

    GroupsStoreModule,
  ],
  controllers: [AccountController],
  providers: [AccountRepository, AccountDeletionService],
})
export class AccountModule {}
