import { Injectable } from '@nestjs/common';

import { RedisService } from '../redis/redis.service';

@Injectable()
export class MuteService {
  constructor(private redis: RedisService) {}

  private key(userId: string, companionId: string): string {
    return `mute:${userId}:${companionId}`;
  }

  async mute(
    userId: string,
    companionId: string,
    hours: number,
  ): Promise<Date> {
    const until = new Date(Date.now() + hours * 60 * 60 * 1000);
    await this.redis.set(this.key(userId, companionId), until.toISOString(), {
      ex: hours * 60 * 60,
    });
    return until;
  }

  async isMuted(userId: string, companionId: string): Promise<boolean> {
    const until = await this.redis.get<string>(this.key(userId, companionId));
    return until !== null && new Date(until).getTime() > Date.now();
  }

  async unmute(userId: string, companionId: string): Promise<void> {
    await this.redis.del(this.key(userId, companionId));
  }
}
