import {
  Controller,
  Post,
  Body,
  Headers,
  HttpCode,
  HttpStatus,
  ServiceUnavailableException,
  Delete,
  Param,
  Get,
  UnauthorizedException,
} from '@nestjs/common';
import { verifySessionToken } from '../auth/session';
import { SentimentService, SentimentResult } from './sentiment.service';

function requireSession(authHeader: string | undefined): void {
  const token = authHeader?.replace(/^Bearer\s+/i, '');
  if (!verifySessionToken(token)) throw new UnauthorizedException();
}

class AnalyzeDto {
  text: string;

  conversationId: string;
}

class AnalyzeResponse {
  success: boolean;
  data: SentimentResult;
}

@Controller('sentiment')
export class SentimentController {
  constructor(private readonly sentimentService: SentimentService) {}

  @Post('analyze')
  @HttpCode(HttpStatus.OK)
  async analyze(
    @Headers('authorization') authHeader: string | undefined,
    @Body() dto: AnalyzeDto,
  ): Promise<AnalyzeResponse> {
    requireSession(authHeader);
    if (!this.sentimentService.isReady()) {
      throw new ServiceUnavailableException(
        'Emotion model is still loading. Try again shortly.',
      );
    }

    const result = await this.sentimentService.analyze(
      dto.text,
      dto.conversationId,
    );

    return {
      success: true,
      data: result,
    };
  }

  @Get('health')
  health() {
    return {
      ready: this.sentimentService.isReady(),
    };
  }

  @Delete('conversation/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  resetConversation(
    @Headers('authorization') authHeader: string | undefined,
    @Param('id') conversationId: string,
  ): void {
    requireSession(authHeader);
    this.sentimentService.resetConversation(conversationId);
  }
}
