import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  analyzeScores,
  EmotionalAxes,
  neutralResult,
  SentimentResult,
} from './sentiment.math';

export type {
  DominantMood,
  EmotionalAxes,
  EmotionScores,
  SentimentResult,
} from './sentiment.math';

interface ConversationWindow {
  axes: EmotionalAxes[];
  lastUpdated: number;
}

const DEFAULT_HF_API_URL =
  'https://router.huggingface.co/hf-inference/models/SamLowe/roberta-base-go_emotions';

const HF_TIMEOUT_MS = 8000;

const STAYS_WARM_MS = 5 * 60 * 1000;

const WARM_TIMEOUT_MS = 30000;

const WAIT_FOR_WARM_MS = 15000;

const COLD_TIMEOUT_MS = 15000;

@Injectable()
export class SentimentService implements OnModuleInit, OnModuleDestroy {
  private cleanup?: ReturnType<typeof setInterval>;

  private readonly logger = new Logger(SentimentService.name);
  private apiKey: string | null = null;
  private apiUrl = DEFAULT_HF_API_URL;

  private lastAnsweredAt = 0;

  private warming: Promise<void> | null = null;
  private ready = false;

  private windows = new Map<string, ConversationWindow>();
  private readonly windowSize = 5;

  private readonly windowTTL = 15 * 60 * 1000;

  constructor(private config: ConfigService) {}

  private static permanent(err: unknown): boolean {
    return (
      err instanceof HfRefused && [401, 402, 403, 404].includes(err.status)
    );
  }

  async onModuleInit() {
    this.apiKey = this.config.get<string>('HF_API_KEY') ?? null;
    this.apiUrl =
      this.config.get<string>('HF_API_URL')?.trim() || DEFAULT_HF_API_URL;

    if (!this.apiKey) {
      this.logger.warn(
        'HF_API_KEY not set — sentiment analysis will return neutral baseline',
      );
      return;
    }

    this.logger.log('Warming up HuggingFace inference API...');
    try {
      await this.callApi('hello', undefined, WARM_TIMEOUT_MS);
      this.lastAnsweredAt = Date.now();
      this.ready = true;
      this.logger.log('Sentiment API ready.');
    } catch (err) {
      this.logger.error(
        'Sentiment API warm-up failed:',
        err instanceof Error ? err.message : String(err),
      );

      this.ready = !SentimentService.permanent(err);
      if (!this.ready) {
        this.logger.warn(
          'Sentiment is off until the account is fixed; readings are neutral.',
        );
      }
    }

    this.cleanup = setInterval(() => this.cleanupWindows(), this.windowTTL);
  }

  onModuleDestroy(): void {
    if (this.cleanup) clearInterval(this.cleanup);
  }

  isReady(): boolean {
    return this.ready;
  }

  warm(): void {
    if (!this.ready || !this.apiKey || this.warming) return;
    if (Date.now() - this.lastAnsweredAt < STAYS_WARM_MS) return;
    this.warming = this.callApi('hello', undefined, WARM_TIMEOUT_MS)
      .then(() => {
        this.lastAnsweredAt = Date.now();
      })
      .catch((err: unknown) => {
        this.logger.debug(
          `Sentiment warm-up failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      })
      .finally(() => {
        this.warming = null;
      });
  }

  async analyze(
    text: string,
    conversationId: string,
    options: { signal?: AbortSignal; remember?: boolean } = {},
  ): Promise<SentimentResult> {
    options.signal?.throwIfAborted();
    if (!this.ready || !this.apiKey) {
      return neutralResult();
    }

    if (this.warming) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        this.warming,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, WAIT_FOR_WARM_MS);
          timer.unref?.();
        }),
      ]);
      clearTimeout(timer);
      options.signal?.throwIfAborted();
    }

    const cold = Date.now() - this.lastAnsweredAt > STAYS_WARM_MS;

    let raw: Array<{ label: string; score: number }>;
    try {
      raw = await this.callApi(
        text,
        options.signal,
        cold ? COLD_TIMEOUT_MS : HF_TIMEOUT_MS,
      );
      this.lastAnsweredAt = Date.now();
    } catch (err) {
      options.signal?.throwIfAborted();

      if (SentimentService.permanent(err)) {
        this.ready = false;
        this.logger.warn(
          `Sentiment is off until the account is fixed; readings are neutral: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      } else {
        this.logger.warn(
          `Sentiment API call failed, using neutral baseline: ${err instanceof Error ? err.message : String(err)}`,
        );
      }

      return neutralResult();
    }

    const window = this.getWindow(conversationId);
    const result = analyzeScores(raw, text, window.axes);

    if (options.remember !== false) this.remember(conversationId, result);
    return result;
  }

  remember(conversationId: string, result: SentimentResult): void {
    if (result.confidence <= 0) return;
    const window = this.getWindow(conversationId);
    window.axes.push(result.axes);
    if (window.axes.length > this.windowSize) {
      window.axes.shift();
    }
    window.lastUpdated = Date.now();
  }

  resetConversation(conversationId: string): void {
    this.windows.delete(conversationId);
  }

  private async callApi(
    text: string,
    signal?: AbortSignal,
    timeoutMs = HF_TIMEOUT_MS,
  ): Promise<Array<{ label: string; score: number }>> {
    const res = await fetch(this.apiUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },

      body: JSON.stringify({
        inputs: text,
        parameters: { top_k: null, function_to_apply: 'sigmoid' },
      }),
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
        : AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) {
      const body = await res.text();
      throw new HfRefused(res.status, body);
    }

    const json: unknown = await res.json();
    const scores =
      Array.isArray(json) && Array.isArray(json[0]) ? json[0] : json;

    if (!Array.isArray(scores)) {
      throw new Error('HF API returned something other than an array');
    }

    return scores as Array<{ label: string; score: number }>;
  }

  private getWindow(conversationId: string): ConversationWindow {
    if (!this.windows.has(conversationId)) {
      this.windows.set(conversationId, {
        axes: [],
        lastUpdated: Date.now(),
      });
    }
    return this.windows.get(conversationId)!;
  }

  private cleanupWindows(): void {
    const now = Date.now();
    let cleaned = 0;
    for (const [id, win] of this.windows) {
      if (now - win.lastUpdated > this.windowTTL) {
        this.windows.delete(id);
        cleaned++;
      }
    }
    if (cleaned > 0) {
      this.logger.debug(`Cleaned up ${cleaned} stale conversation windows`);
    }
  }
}

export class HfRefused extends Error {
  constructor(
    readonly status: number,
    body: string,
  ) {
    super(`HF API ${status}: ${body}`);
    this.name = 'HfRefused';
  }
}
