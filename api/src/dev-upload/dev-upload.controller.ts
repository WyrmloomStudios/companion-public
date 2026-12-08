import {
  Controller,
  Get,
  Headers,
  NotFoundException,
  Param,
  Post,
  StreamableFile,
  UnauthorizedException,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { createReadStream } from 'fs';
import { stat } from 'fs/promises';
import type { Express } from 'express';
import { memoryStorage } from 'multer';
import { verifySessionToken } from '../auth/session';
import {
  DevUploadService,
  MAX_FILE_BYTES,
  MAX_FILES,
} from './dev-upload.service';

@Controller('dev')
export class DevUploadController {
  constructor(private readonly devUpload: DevUploadService) {}

  @Post('upload')
  @UseInterceptors(
    FilesInterceptor('files', MAX_FILES, {
      storage: memoryStorage(),
      limits: { fileSize: MAX_FILE_BYTES },
    }),
  )
  async upload(
    @Headers('authorization') authHeader: string | undefined,
    @UploadedFiles() files: Express.Multer.File[],
  ) {
    const token = authHeader?.replace(/^Bearer\s+/i, '');
    if (!verifySessionToken(token)) throw new UnauthorizedException();
    const saved = await this.devUpload.saveFiles(files ?? []);
    return { files: saved };
  }

  @Get('files/:name')
  async getFile(@Param('name') name: string) {
    const { path, contentType } = this.devUpload.resolveFilePath(name);
    try {
      await stat(path);
    } catch {
      throw new NotFoundException();
    }
    const stream = createReadStream(path);
    return new StreamableFile(stream, { type: contentType });
  }
}
