import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { compare } from 'bcrypt';

import { AuthService } from '../auth/auth.service';
import { ChatGateway } from '../chat.gateway';
import { CompanionResetService } from '../conversations/reset.service';
import { MemoryService } from '../memory/memory.service';
import { AccountRepository } from './account.repository';

@Injectable()
export class AccountDeletionService {
  private readonly logger = new Logger(AccountDeletionService.name);

  constructor(
    private readonly account: AccountRepository,
    private readonly resets: CompanionResetService,
    private readonly memory: MemoryService,
    private readonly gateway: ChatGateway,
    private readonly auth: AuthService,
  ) {}

  async delete(userId: string, password: string): Promise<void> {
    const hash = await this.account.passwordHashOf(userId);
    if (!hash || !password || !(await compare(password, hash))) {
      throw new UnauthorizedException('Wrong password.');
    }

    const companions = await this.account.companionsOf(userId);
    for (const companionId of companions) {
      await this.resets.reset(userId, companionId);
    }

    await this.memory.forgetUser(userId);

    const existed = await this.account.deleteUser(userId);

    this.auth.forget(userId);
    this.logger.log(
      `Deleted account ${userId}: ${companions.length} companion${
        companions.length === 1 ? '' : 's'
      } reset${existed ? '' : ', row already gone'}`,
    );

    this.gateway.sendToUser(userId, 'account:deleted', {});
  }
}
