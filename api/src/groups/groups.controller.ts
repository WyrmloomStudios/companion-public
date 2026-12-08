import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Logger,
  NotFoundException,
  Param,
  Post,
  UnauthorizedException,
} from '@nestjs/common';

import { verifySessionToken } from '../auth/session';
import { asRecord, asString } from '../common/untrusted';
import { ImageStore } from '../images/image-store';
import { ImagesRepository } from '../images/images.repository';
import { MemoryService } from '../memory/memory.service';
import { wire } from './group-chat.service';
import { GroupRefusal, GroupsRepository } from './groups.repository';
import { GroupsGateway } from './groups.gateway';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function uuid(value: unknown): string {
  if (typeof value !== 'string' || !UUID.test(value)) {
    throw new BadRequestException({ message: 'Not an id' });
  }
  return value;
}

@Controller('groups')
export class GroupsController {
  private readonly logger = new Logger(GroupsController.name);

  constructor(
    private readonly groups: GroupsRepository,
    private readonly gateway: GroupsGateway,
    private readonly memory: MemoryService,
    private readonly images: ImagesRepository,
    private readonly store: ImageStore,
  ) {}

  private userOf(authHeader: string): string {
    const token = authHeader?.replace(/^Bearer\s+/i, '');
    const payload = verifySessionToken(token);
    if (!payload) throw new UnauthorizedException();
    return payload.userId;
  }

  private async refused<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (err) {
      if (err instanceof GroupRefusal) {
        throw new BadRequestException({ message: err.message });
      }
      throw err;
    }
  }

  @Get()
  async list(@Headers('authorization') authHeader: string) {
    const userId = this.userOf(authHeader);
    const groups = await this.groups.list(userId);
    return groups.map((g) => ({
      ...g,
      lastMessage: g.lastMessage
        ? { ...g.lastMessage, at: g.lastMessage.at.toISOString() }
        : null,
    }));
  }

  @Post()
  async create(
    @Headers('authorization') authHeader: string,
    @Body() body: unknown,
  ) {
    const userId = this.userOf(authHeader);
    const record = asRecord(body);
    const ids = Array.isArray(record?.companionIds)
      ? record.companionIds.map(uuid)
      : [];
    const title = asString(record?.title, 60);
    const { displayName } = await this.groups.settingsOf(userId);
    if (!displayName) {
      throw new BadRequestException({ message: 'name_required' });
    }
    const id = await this.refused(() => this.groups.create(userId, ids, title));
    return { id };
  }

  @Get(':id')
  async view(
    @Headers('authorization') authHeader: string,
    @Param('id') id: string,
  ) {
    const userId = this.userOf(authHeader);
    const group = await this.groups.view(userId, uuid(id));
    if (!group) throw new NotFoundException();
    return { ...group, messages: group.messages.map(wire) };
  }

  @Post(':id/members')
  @HttpCode(204)
  async add(
    @Headers('authorization') authHeader: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<void> {
    const userId = this.userOf(authHeader);
    const groupId = uuid(id);
    const companionId = uuid(asRecord(body)?.companionId);
    await this.refused(() =>
      this.groups.addMember(userId, groupId, companionId),
    );
    this.gateway.changed(groupId);
  }

  @Delete(':id/members/:companionId')
  @HttpCode(204)
  async removeMember(
    @Headers('authorization') authHeader: string,
    @Param('id') id: string,
    @Param('companionId') companionId: string,
  ): Promise<void> {
    const userId = this.userOf(authHeader);
    const groupId = uuid(id);
    await this.refused(() =>
      this.groups.removeMember(userId, groupId, uuid(companionId)),
    );
    this.gateway.changed(groupId);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(
    @Headers('authorization') authHeader: string,
    @Param('id') id: string,
  ): Promise<void> {
    const userId = this.userOf(authHeader);
    const groupId = uuid(id);

    const pictures = await this.images
      .pathsInGroup(groupId)
      .catch((err: unknown): string[] => {
        this.logger.warn(
          `Could not list the pictures of group ${groupId}; none will be removed from storage: ${err instanceof Error ? err.message : String(err)}`,
        );
        return [];
      });
    if (!(await this.groups.remove(userId, groupId))) {
      throw new NotFoundException();
    }
    this.gateway.changed(groupId);
    for (const path of pictures) {
      await this.store.remove(path).catch((err: unknown) => {
        this.logger.warn(
          `Leaked stored image ${path}: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
    }

    await this.memory
      .forgetConversation(userId, groupId)
      .catch((err: unknown) =>
        this.logger.warn(
          `Could not forget group ${groupId}: ${err instanceof Error ? err.message : String(err)}`,
        ),
      );
  }
}
