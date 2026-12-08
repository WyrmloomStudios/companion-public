import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Put,
  Query,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { verifySessionToken } from '../auth/session';
import { asRecord } from '../common/untrusted';
import { IncomingSubscription, PushService } from './push.service';

const MAX_ENDPOINT_CHARS = 2048;
const MAX_KEY_CHARS = 256;

@Controller('push')
export class PushController {
  constructor(private readonly push: PushService) {}

  private userId(authHeader: string | undefined): string {
    const token = authHeader?.replace(/^Bearer\s+/i, '');
    const payload = verifySessionToken(token);
    if (!payload) throw new UnauthorizedException();
    return payload.userId;
  }

  @Get('key')
  key(): { publicKey: string | null } {
    return { publicKey: this.push.publicKey() };
  }

  @Get('subscription')
  async find(
    @Headers('authorization') authHeader: string | undefined,
    @Query('endpoint') endpoint: unknown,
  ): Promise<{ subscribed: boolean; showPreviews: boolean }> {
    const userId = this.userId(authHeader);
    const found = await this.push.find(userId, endpointFrom(endpoint));
    return { subscribed: !!found, showPreviews: found?.showPreviews ?? true };
  }

  @Put('subscription')
  async subscribe(
    @Headers('authorization') authHeader: string | undefined,
    @Body() body: unknown,
  ): Promise<{ subscribed: true; showPreviews: boolean }> {
    const userId = this.userId(authHeader);
    if (!this.push.available) {
      throw new ServiceUnavailableException('Notifications are not set up');
    }

    const record = asRecord(body);
    const subscription = subscriptionFrom(record?.subscription);
    const showPreviews =
      typeof record?.showPreviews === 'boolean'
        ? record.showPreviews
        : undefined;

    const saved = await this.push.subscribe(userId, subscription, showPreviews);
    return { subscribed: true, ...saved };
  }

  @Delete('subscription')
  @HttpCode(204)
  async unsubscribe(
    @Headers('authorization') authHeader: string | undefined,
    @Body() body: unknown,
  ): Promise<void> {
    const userId = this.userId(authHeader);
    await this.push.unsubscribe(userId, endpointFrom(asRecord(body)?.endpoint));
  }
}

export function endpointFrom(value: unknown): string {
  if (typeof value !== 'string' || value.length > MAX_ENDPOINT_CHARS) {
    throw new BadRequestException('A push endpoint is required');
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new BadRequestException('The push endpoint is not a URL');
  }
  if (url.protocol !== 'https:') {
    throw new BadRequestException('The push endpoint must be https');
  }
  return value;
}

export function subscriptionFrom(value: unknown): IncomingSubscription {
  const record = asRecord(value);
  const keys = asRecord(record?.keys);
  const key = (k: unknown): string => {
    if (typeof k !== 'string' || !k || k.length > MAX_KEY_CHARS) {
      throw new BadRequestException('The subscription keys are malformed');
    }
    return k;
  };

  return {
    endpoint: endpointFrom(record?.endpoint),
    keys: { p256dh: key(keys?.p256dh), auth: key(keys?.auth) },
  };
}
