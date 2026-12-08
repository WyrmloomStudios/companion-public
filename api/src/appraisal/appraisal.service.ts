import { Injectable, Logger } from '@nestjs/common';
import { LlmService } from '../llm/llm.service';
import { EmotionSignals, needsAppraisal } from '../emotion/emotion.signals';
import {
  appraisalSystemPrompt,
  appraisalUserPrompt,
  HeldForAppraisal,
  parseAppraisal,
} from './appraisal.prompt';
import { Appraisal, AppraisalTurn, unappraised } from './appraisal.types';

const APPRAISAL_TIMEOUT_MS = 20000;

export const APPRAISAL_MAX_TOKENS = 512;

@Injectable()
export class AppraisalService {
  private readonly logger = new Logger(AppraisalService.name);

  private counters = { called: 0, skipped: 0, failures: 0, unknown: 0 };

  constructor(private readonly llm: LlmService) {}

  stats(): Readonly<typeof this.counters> {
    return { ...this.counters };
  }

  async appraise(
    message: string,
    signals: EmotionSignals,
    recentTurns: readonly AppraisalTurn[],
    companionName: string,

    askedOfCompanion = false,
    signal?: AbortSignal,

    held: readonly HeldForAppraisal[] = [],
  ): Promise<Appraisal> {
    signal?.throwIfAborted();
    if (!needsAppraisal(signals, askedOfCompanion)) {
      this.counters.skipped += 1;
      return unappraised('skipped');
    }

    this.counters.called += 1;

    try {
      const raw = await this.llm.chat(
        appraisalSystemPrompt(companionName),
        [
          {
            role: 'user',
            content: appraisalUserPrompt(
              message,
              recentTurns,
              companionName,
              held,
            ),
          },
        ],
        {
          profile: 'appraisal',

          temperature: 0.1,
          max_tokens: APPRAISAL_MAX_TOKENS,

          timeoutMs: APPRAISAL_TIMEOUT_MS,
          maxRetries: 0,
          signal,
        },
      );

      const appraisal = parseAppraisal(
        raw,
        held.map((h) => h.key),
      );

      if (appraisal.source === 'failed') {
        this.counters.failures += 1;

        this.logger.warn(
          `Appraisal unparseable (${raw.length} chars), abstaining`,
        );
        this.logger.debug(`Appraisal raw output: ${raw}`);
        return appraisal;
      }

      if (appraisal.target === 'unknown') this.counters.unknown += 1;

      return appraisal;
    } catch (err) {
      signal?.throwIfAborted();
      this.counters.failures += 1;

      this.logger.warn(
        `Appraisal call failed, abstaining: ${err instanceof Error ? err.message : String(err)}`,
      );
      return unappraised('unavailable');
    }
  }
}
