import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Put,
  UnauthorizedException,
} from '@nestjs/common';

import { verifySessionToken } from '../auth/session';
import { AccountDeletionService } from './account.service';
import { asOneOf, asRecord, asString } from '../common/untrusted';
import { GroupPrivacy } from '../groups/groups';
import { GroupsRepository } from '../groups/groups.repository';

@Controller('account')
export class AccountController {
  constructor(
    private readonly deletion: AccountDeletionService,

    private readonly groups: GroupsRepository,
  ) {}

  private userOf(authHeader: string): string {
    const token = authHeader?.replace(/^Bearer\s+/i, '');
    const payload = verifySessionToken(token);
    if (!payload) throw new UnauthorizedException();
    return payload.userId;
  }

  @Get('settings')
  async settings(@Headers('authorization') authHeader: string) {
    return this.groups.settingsOf(this.userOf(authHeader));
  }

  @Put('settings')
  async saveSettings(
    @Headers('authorization') authHeader: string,
    @Body() body: unknown,
  ) {
    const userId = this.userOf(authHeader);
    const record = asRecord(body) ?? {};
    const change: {
      displayName?: string;
      groupPrivacy?: GroupPrivacy;
    } = {};
    if (record.displayName !== undefined) {
      const name = asString(record.displayName, 40);
      if (!name) {
        throw new BadRequestException({ message: 'A name, please.' });
      }
      change.displayName = name;
    }
    if (record.groupPrivacy !== undefined) {
      const privacy = asOneOf(record.groupPrivacy, [
        'realistic',
        'private',
      ] as const);
      if (!privacy) {
        throw new BadRequestException({ message: 'Unknown privacy setting.' });
      }
      change.groupPrivacy = privacy;
    }
    await this.groups.saveSettings(userId, change);
    return this.groups.settingsOf(userId);
  }

  @Get()
  @HttpCode(204)
  alive(@Headers('authorization') authHeader: string): void {
    const token = authHeader?.replace(/^Bearer\s+/i, '');
    if (!verifySessionToken(token)) throw new UnauthorizedException();
  }

  @Delete()
  @HttpCode(204)
  async deleteAccount(
    @Headers('authorization') authHeader: string,
    @Body() body: { password?: string },
  ): Promise<void> {
    const token = authHeader?.replace(/^Bearer\s+/i, '');
    const payload = verifySessionToken(token);
    if (!payload) throw new UnauthorizedException();
    await this.deletion.delete(payload.userId, body?.password ?? '');
  }
}
