import { Module } from '@nestjs/common';

import { ChatModule } from '../chat/chat.module';
import { ExpectationsModule } from '../expectations/expectations.module';
import { GroupsModule } from '../groups/groups.module';
import { ImagesModule } from '../images/images.module';
import { PushModule } from '../push/push.module';
import { HeldPhotoCron } from './held-photo.cron';
import { HeldPhotoDelivery } from './held-photo.delivery';

@Module({
  imports: [
    ChatModule,
    ExpectationsModule,
    GroupsModule,
    ImagesModule,
    PushModule,
  ],
  providers: [HeldPhotoDelivery, HeldPhotoCron],
})
export class HeldPhotosModule {}
