import {
  Controller,
  Get,
  Headers,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  UnauthorizedException,
} from '@nestjs/common';

import { verifySessionToken } from '../auth/session';
import { WorldResetService } from './world-reset.service';

@Controller('worlds')
export class WorldsController {
  constructor(private readonly resetting: WorldResetService) {}

  private userOf(authHeader: string): string {
    const payload = verifySessionToken(authHeader?.replace(/^Bearer\s+/i, ''));
    if (!payload) throw new UnauthorizedException();
    return payload.userId;
  }

  @Get()
  async list(@Headers('authorization') authHeader: string) {
    return { worlds: await this.resetting.worlds(this.userOf(authHeader)) };
  }

  @Post(':worldId/reset')
  @HttpCode(204)
  async reset(
    @Param('worldId', ParseUUIDPipe) worldId: string,
    @Headers('authorization') authHeader: string,
  ): Promise<void> {
    if (!(await this.resetting.reset(this.userOf(authHeader), worldId))) {
      throw new NotFoundException();
    }
  }
}
