import { Injectable } from '@nestjs/common';

import { RedisService } from '../redis/redis.service';
import {
  CODE_TTL_SECONDS,
  codeKey,
  newCode,
  normaliseCode,
  Platform,
} from './link-codes';

@Injectable()
export class LinkCodesService {
  constructor(private readonly redis: RedisService) {}

  async issue(platform: Platform, userId: string): Promise<string> {
    const code = newCode();
    await this.redis.set(codeKey(platform, code), userId, {
      ex: CODE_TTL_SECONDS,
    });
    return code;
  }

  async consume(platform: Platform, input: unknown): Promise<string | null> {
    const code = normaliseCode(input);
    if (!code) return null;
    const userId = await this.redis.getdel<string>(codeKey(platform, code));
    return typeof userId === 'string' && userId ? userId : null;
  }
}
