import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { toLora } from '../companions/appearance';
import { DB_TOKEN } from '../database/database.module';
import * as schema from '../../db/schema';
import { companions } from '../../db/schema';
import { AdapterRef, reportMissingAdapters } from './adapters.check';
import { ComfyClient } from './comfy.client';

@Injectable()
export class AdapterCheck implements OnApplicationBootstrap {
  private readonly logger = new Logger('Images');

  constructor(
    @Inject(DB_TOKEN) private readonly db: NodePgDatabase<typeof schema>,
    private readonly config: ConfigService,
    private readonly comfy: ComfyClient,
  ) {}

  onApplicationBootstrap(): void {
    void this.check();
  }

  private async check(): Promise<void> {
    if (this.comfy.isServerless) return;

    const base = this.config.get<string>('COMFY_BASE_URL');
    if (!base) return;

    try {
      const rows = await this.db
        .select({ name: companions.name, lora: companions.lora })
        .from(companions);

      const configured: AdapterRef[] = rows.flatMap((row) => {
        const lora = toLora(row.lora);
        return lora ? [{ name: row.name, file: lora.file }] : [];
      });

      await reportMissingAdapters(base, configured, this.logger);
    } catch (err) {
      this.logger.warn(
        `Could not check companion adapters: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
