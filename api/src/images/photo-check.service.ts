import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import sharp from 'sharp';

import { Fit } from '../companions/appearance';
import { LlmService } from '../llm/llm.service';
import { ImagesRepository } from './images.repository';
import {
  PHOTO_CHECK,
  PhotoProblem,
  Seen,
  problemsWith,
  seenIn,
} from './photo-check';

export interface Looked {
  seen: Seen | null;
  problems: PhotoProblem[];
  ms: number;
}

const CHECK_WIDTH = 1024;

const CHECK_TOKENS = 3000;

const SHADOW_DEADLINE_MS = 6 * 60_000;

export type CheckMode = 'off' | 'shadow';

@Injectable()
export class PhotoCheckService {
  private readonly logger = new Logger(PhotoCheckService.name);
  readonly mode: CheckMode;

  constructor(
    config: ConfigService,
    private readonly llm: LlmService,

    @Optional()
    @Inject(ImagesRepository)
    private readonly images: ImagesRepository | null = null,
  ) {
    const said = String(config.get('PHOTO_CHECK') ?? 'off')
      .trim()
      .toLowerCase();
    this.mode = said === 'shadow' ? 'shadow' : 'off';
    if (said && said !== 'off' && said !== 'shadow') {
      this.logger.warn(`PHOTO_CHECK=${said} is not a mode; checks are off`);
    }
  }

  async look(bytes: Buffer, signal?: AbortSignal): Promise<Looked> {
    const started = Date.now();
    try {
      const image = sharp(bytes);
      const { width = 1, height = 1 } = await image.metadata();
      const small = await image
        .resize({ width: Math.min(width, CHECK_WIDTH) })
        .jpeg({ quality: 88 })
        .toBuffer();
      const reply = await this.llm.see(
        PHOTO_CHECK,
        [{ bytes: small, mime: 'image/jpeg' }],
        { max_tokens: CHECK_TOKENS, maxRetries: 2, signal },
      );
      const seen = seenIn(reply, height / width);
      return {
        seen,
        problems: seen ? problemsWith(seen) : [],
        ms: Date.now() - started,
      };
    } catch (err) {
      this.logger.warn(
        `Photo check could not look: ${err instanceof Error ? err.message : String(err)}`,
      );
      return { seen: null, problems: [], ms: Date.now() - started };
    }
  }

  shadow(
    bytes: Buffer,
    shot: {
      fit: Fit;
      companionId: string;
      path: string;
      what: string;
    },
  ): void {
    if (this.mode !== 'shadow') return;
    void this.look(bytes, AbortSignal.timeout(SHADOW_DEADLINE_MS))
      .then(async ({ seen, problems, ms }) => {
        const head = `Photo check (shadow) ${shot.path} for ${shot.companionId}, "${shot.what}" [${shot.fit}], ${(ms / 1000).toFixed(1)}s`;
        if (!seen) {
          this.logger.warn(`${head}: no answer`);
          return;
        }
        const line = `${head}: ${problems.length ? problems.join(', ') : 'ok'}, saw ${JSON.stringify(seen)}`;
        if (problems.length) this.logger.warn(line);
        else this.logger.log(line);
        try {
          await this.images?.noteLooked(shot.path, { seen, problems, ms });
        } catch (err) {
          this.logger.warn(
            `Could not keep what the photo check saw: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      })

      .catch(() => undefined);
  }
}
