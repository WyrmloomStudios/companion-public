import { Module } from '@nestjs/common';
import { ImagesModule } from '../images/images.module';
import { DevUploadController } from './dev-upload.controller';
import { DevUploadService } from './dev-upload.service';

@Module({
  imports: [ImagesModule],
  controllers: [DevUploadController],
  providers: [DevUploadService],
  exports: [DevUploadService],
})
export class DevUploadModule {}
