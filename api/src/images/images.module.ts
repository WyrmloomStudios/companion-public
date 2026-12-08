import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';

import { DatabaseModule } from '../database/database.module';
import { LlmModule } from '../llm/llm.module';
import { PhotoPromptService } from './photo-prompt.service';
import { ComfyClient } from './comfy.client';
import { ImageStore } from './image-store';
import { ImagesRepository } from './images.repository';
import { OutfitRepository } from './outfit.repository';
import { AdapterCheck } from './adapters.bootstrap';
import { reportMissingModels } from './models.check';
import { PhotoService } from './photo.service';
import { PhotoCheckService } from './photo-check.service';
import { PhotoFeedbackRepository } from './photo-feedback.repository';
import { PhotoFeedbackService } from './photo-feedback.service';
import { PendingPhotoRepository } from './pending-photo.repository';
import { PendingPhotoService } from './pending-photo.service';
import { fillWorkflow, GRAPHS, Workflows } from './workflow';
import {
  COMFY_MODELS,
  COMFY_WORKFLOW,
  loadConfiguredModels,
  loadConfiguredWorkflow,
} from './workflow.provider';

@Module({
  imports: [DatabaseModule, ConfigModule, LlmModule],
  providers: [
    AdapterCheck,
    ComfyClient,
    ImageStore,
    ImagesRepository,
    OutfitRepository,
    PhotoService,
    PendingPhotoRepository,
    PendingPhotoService,
    PhotoPromptService,
    PhotoCheckService,
    PhotoFeedbackRepository,
    PhotoFeedbackService,
    {
      provide: COMFY_WORKFLOW,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        loadConfiguredWorkflow({
          selfie: config.get<string>('COMFY_WORKFLOW_PATH_SELFIE'),
          realism: config.get<string>('COMFY_WORKFLOW_PATH_REALISM'),
          universal: config.get<string>('COMFY_WORKFLOW_PATH'),
        }),
    },
    {
      provide: COMFY_MODELS,
      inject: [ConfigService, COMFY_WORKFLOW, ComfyClient],
      useFactory: (
        config: ConfigService,
        workflows: Workflows | null,
        comfy: ComfyClient,
      ) => {
        const models = loadConfiguredModels(
          config.get<string>('COMFY_MODELS_PATH'),
        );
        if (workflows) {
          for (const graph of GRAPHS) {
            const template = workflows[graph];
            if (!template) continue;

            fillWorkflow(template, { prompt: '', seed: 0, models });
          }
        }

        if (!comfy.isServerless) {
          void reportMissingModels(
            config.get<string>('COMFY_BASE_URL'),
            models,
            workflows,
          );
        }

        return models;
      },
    },
  ],
  exports: [
    PhotoFeedbackService,
    ComfyClient,
    ImageStore,
    ImagesRepository,
    OutfitRepository,
    PhotoService,
    PendingPhotoRepository,
    PendingPhotoService,
    COMFY_WORKFLOW,
    COMFY_MODELS,
  ],
})
export class ImagesModule {}
