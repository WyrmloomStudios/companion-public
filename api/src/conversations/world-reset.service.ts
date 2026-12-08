import { Injectable, Logger } from '@nestjs/common';

import { GroupChatService } from '../groups/group-chat.service';
import { WorldResetRepository } from './world-reset.repository';
import { CompanionResetService } from './reset.service';

@Injectable()
export class WorldResetService {
  private readonly logger = new Logger(WorldResetService.name);

  constructor(
    private readonly rows: WorldResetRepository,
    private readonly companions: CompanionResetService,
    private readonly groupChat: GroupChatService,
  ) {}

  worlds(userId: string) {
    return this.rows.worlds(userId);
  }

  async reset(userId: string, worldId: string): Promise<boolean> {
    const world = await this.rows.world(worldId);
    if (!world) return false;

    const groups = await this.rows.groupsIn(userId, worldId);
    const removed = await this.rows.removeGroups(userId, groups);

    for (const groupId of groups) this.groupChat.closed(groupId);

    const companions = await this.rows.companionsIn(worldId);
    for (const companionId of companions) {
      await this.companions.reset(userId, companionId);
    }
    await this.rows.forgetWorld(userId, worldId);

    this.logger.log(
      `Reset world ${world.name} for ${userId}: ${companions.length} companions, ${removed} group chats`,
    );
    return true;
  }
}
