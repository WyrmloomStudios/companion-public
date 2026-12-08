import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { RedisService } from '../redis/redis.service';
import { Limit, tryAgainIn } from './rate-limit';

export interface Counter {
  hit(key: string, windowSeconds: number): Promise<number>;

  peek(key: string): Promise<{ count: number; secondsLeft: number }>;
}

export class RedisCounter implements Counter {
  constructor(private readonly redis: RedisService) {}

  async hit(key: string, windowSeconds: number): Promise<number> {
    const count = await this.redis.incr(key);

    if (count === 1 || (await this.redis.ttl(key)) < 0) {
      await this.redis.expire(key, windowSeconds);
    }
    return count;
  }

  async peek(key: string): Promise<{ count: number; secondsLeft: number }> {
    const [count, ttl] = await Promise.all([
      this.redis.get<number>(key),
      this.redis.ttl(key),
    ]);
    return { count: Number(count) || 0, secondsLeft: Math.max(0, ttl) };
  }
}

export class TooManyAttempts extends HttpException {
  constructor(message: string) {
    super(message, HttpStatus.TOO_MANY_REQUESTS);
  }
}

export class AuthLimits {
  private readonly log = new Logger('AuthLimits');

  constructor(private readonly counter: Counter) {}

  async refuseIfSpent(limits: Limit[], message?: string): Promise<void> {
    for (const limit of limits) {
      const state = await this.safely(() => this.counter.peek(limit.key));
      if (state && state.count >= limit.max) {
        throw new TooManyAttempts(
          `${message ?? 'Too many attempts.'} ${tryAgainIn(state.secondsLeft)}`,
        );
      }
    }
  }

  async count(limits: Limit[]): Promise<void> {
    for (const limit of limits) {
      await this.safely(() => this.counter.hit(limit.key, limit.windowSeconds));
    }
  }

  async countAndRefuse(limits: Limit[], message?: string): Promise<void> {
    for (const limit of limits) {
      const count = await this.safely(() =>
        this.counter.hit(limit.key, limit.windowSeconds),
      );
      if (count !== null && count > limit.max) {
        const state = await this.safely(() => this.counter.peek(limit.key));
        throw new TooManyAttempts(
          `${message ?? 'Too many attempts.'} ${tryAgainIn(state?.secondsLeft ?? limit.windowSeconds)}`,
        );
      }
    }
  }

  private async safely<T>(fn: () => Promise<T>): Promise<T | null> {
    try {
      return await fn();
    } catch (err) {
      this.log.warn(
        `rate limit unavailable, letting it through: ${String(err)}`,
      );
      return null;
    }
  }
}

@Injectable()
export class AuthLimitsService extends AuthLimits {
  constructor(redis: RedisService) {
    super(new RedisCounter(redis));
  }
}
