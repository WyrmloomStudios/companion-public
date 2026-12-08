import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Query,
  UnauthorizedException,
  ParseIntPipe,
  DefaultValuePipe,
  Headers,
  Post,
} from '@nestjs/common';
import { verifySessionToken } from '../auth/session';
import { MessageRepository } from '../database/message.repository';
import { ChatHandlerService } from '../chat/chat.service';
import { CompanionResetService } from './reset.service';

@Controller('conversations')
export class ConversationsController {
  constructor(
    private readonly messageRepo: MessageRepository,
    private readonly chat: ChatHandlerService,
    private readonly resetting: CompanionResetService,
  ) {}

  private getUserId(authHeader: string): string {
    const token = authHeader?.replace(/^Bearer\s+/i, '');
    const payload = verifySessionToken(token);
    if (!payload) throw new UnauthorizedException();
    return payload.userId;
  }

  @Get()
  async listConversations(@Headers('authorization') authHeader: string) {
    const userId = this.getUserId(authHeader);
    const conversations = await this.messageRepo.listConversations(userId);
    return { conversations };
  }

  @Get(':companionId/messages')
  async getMessages(
    @Param('companionId') companionId: string,
    @Headers('authorization') authHeader: string,
    @Query('limit', new DefaultValuePipe(50), ParseIntPipe) limit: number,
  ) {
    const userId = this.getUserId(authHeader);
    const history = await this.messageRepo.findMessages(
      userId,
      companionId,
      Math.min(limit, 200),
    );
    return { messages: history };
  }

  @Delete(':companionId/messages')
  @HttpCode(204)
  async clearMessages(
    @Param('companionId') companionId: string,
    @Headers('authorization') authHeader: string,
  ) {
    const userId = this.getUserId(authHeader);
    await this.resetting.clear(userId, companionId);
  }

  @Delete(':companionId')
  @HttpCode(204)
  async deleteConversation(
    @Param('companionId') companionId: string,
    @Headers('authorization') authHeader: string,
  ) {
    const userId = this.getUserId(authHeader);
    await this.chat.deleteConversationData(userId, companionId, () =>
      this.messageRepo.deleteConversation(userId, companionId),
    );
  }

  @Post(':companionId/reset')
  @HttpCode(204)
  async resetCompanion(
    @Param('companionId') companionId: string,
    @Headers('authorization') authHeader: string,
  ) {
    const userId = this.getUserId(authHeader);
    await this.resetting.reset(userId, companionId);
  }
}
