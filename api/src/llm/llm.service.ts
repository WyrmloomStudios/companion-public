import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import { RequestGate } from './llm.gate';
import { MOST_TOOL_CALLS_PER_TURN } from '../search/search-budget';
import { ask, Picture, ranOut, saidAboutIt } from './vision';
import { visionRetryDelay } from './vision.retry';

export function looksLikeThinking(text: string): boolean {
  const rehearsesTheConversation =
    /^\s*(?:user|assistant)\s*:/im.test(text) ||
    /^\s*"[^"]{0,80}"\s*->/m.test(text);

  const bullets = (text.match(/^[^\S\r\n]*[*-][^\S\r\n]+\S/gm) ?? []).length;
  const numbered = /^[^\S\r\n]*\d+\.[^\S\r\n]+\*\*/m.test(text);

  const aboutTheReply =
    /\b(?:let'?s|i should|maybe i|i could) (?:try|make|go|combine|keep|use|say|write|respond|reply)\b/i.test(
      text,
    ) ||
    /\bwait,?\s+(?:looking|but|no|that|actually)\b/i.test(text) ||
    /\*\*?Final (?:Selection|Output|Response|Reply|Answer|Choice|Version)/i.test(
      text,
    ) ||
    /\bthinking process\b/i.test(text);

  const enormous = text.length > 1500;

  if (rehearsesTheConversation) return true;
  if (numbered && (bullets >= 1 || aboutTheReply)) return true;
  if (bullets >= 2 && aboutTheReply) return true;
  if (enormous && (bullets >= 1 || aboutTheReply)) return true;

  return false;
}

function extractReplyFromReasoning(reasoning: string): string {
  const markers = [
    /\*?\*?Final Output Generation[^:]*:\*?\*?\s*/i,
    /\*?\*?Final (?:Response|Reply|Answer|Polish|Selection|Choice|Version)[^:]*:\*?\*?\s*/i,
    /\*?\*?(?:Revised )?Draft:\*?\*?\s*/i,
    /\*?\*?Output:\*?\*?\s*/i,
  ];

  for (const marker of markers) {
    const match = reasoning.search(marker);
    if (match !== -1) {
      const after = reasoning.slice(match).replace(marker, '').trim();

      return after.replace(/^\*+\s*/, '').trim();
    }
  }

  return '';
}

export function cleanReply(
  raw: string | null | undefined,
  reasoning = '',
  log?: (message: string) => void,
): string {
  let content = (raw ?? '').replace(/<think>[\s\S]*?<\/think>/gi, '\n').trim();

  if (!content && reasoning) content = extractReplyFromReasoning(reasoning);

  if (content && looksLikeThinking(content)) {
    const salvaged = extractReplyFromReasoning(content);
    log?.(
      salvaged
        ? `Model answered with its own deliberation (${content.length} chars); took the ${salvaged.length}-char conclusion`
        : `Model answered with its own deliberation (${content.length} chars) and named no conclusion; dropping`,
    );
    content = salvaged;
  }

  return content;
}

function isUnsupportedToolsError(err: unknown): boolean {
  if (!(err instanceof OpenAI.APIError)) return false;

  if (err.status !== 400) return false;

  const body = err.error as
    | { message?: string; code?: string | number; param?: string }
    | undefined;
  const message = (body?.message ?? err.message ?? '').toLowerCase();

  if (body?.code === 'unsupported_parameter' && body?.param === 'tools') {
    return true;
  }

  if (message.includes('does not support tools')) return true;

  if (message.includes('tool choice requires')) return true;

  return false;
}

export type ModelProfile = 'chat' | 'appraisal' | 'fast' | 'vision';

const DEFAULT_TIMEOUT_MS = 120_000;

const DEFAULT_MAX_RETRIES = 2;

const VISION_MAX_RETRIES = 6;

const VISION_MAX_TOKENS = 1200;

const REASONING_EFFORT = { reasoning_effort: 'low' } as const;

type Effort = OpenAI.Chat.ChatCompletionCreateParams['reasoning_effort'];
function effort(override?: string): { reasoning_effort: Effort } {
  return override ? { reasoning_effort: override as Effort } : REASONING_EFFORT;
}

const DEFAULT_MAX_PARALLEL = 1;

const PARALLEL_LIMIT_RETRIES = 6;
const PARALLEL_LIMIT_BACKOFF_MS = 5000;

function isParallelLimit(err: unknown): boolean {
  const status = (err as { status?: unknown })?.status;
  if (status === 403) return true;

  return err instanceof Error && err.message.includes('403');
}

const pause = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason as Error);

    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    function onAbort() {
      clearTimeout(timer);
      reject(signal?.reason as Error);
    }

    signal?.addEventListener('abort', onAbort, { once: true });
  });

interface Endpoint {
  client: OpenAI;
  model: string;

  describe: string;
}

export class GateBusy extends Error {
  constructor() {
    super('no free request slot for background work');
    this.name = 'GateBusy';
  }
}

const BACKGROUND_VISION_MS = 90_000;

@Injectable()
export class LlmService {
  private readonly logger = new Logger(LlmService.name);
  private endpoints: Record<ModelProfile, Endpoint>;

  private readonly gate: RequestGate;
  private readonly gates = new Map<string, RequestGate>();

  constructor(private config: ConfigService) {
    const chat = this.buildEndpoint('LLM');
    this.endpoints = {
      chat,

      appraisal: this.buildEndpoint('APPRAISAL', chat),
      fast: this.buildEndpoint('FAST', chat),

      vision: this.buildEndpoint('VISION', chat),
    };

    const parallel = Number(
      this.config.get('LLM_MAX_PARALLEL', DEFAULT_MAX_PARALLEL),
    );
    const limit = Number.isFinite(parallel) ? parallel : DEFAULT_MAX_PARALLEL;
    for (const endpoint of Object.values(this.endpoints)) {
      const host = safeHost(endpoint.client.baseURL);
      if (!this.gates.has(host)) this.gates.set(host, new RequestGate(limit));
    }
    this.gate =
      this.gates.get(safeHost(chat.client.baseURL)) ?? new RequestGate(limit);

    this.logger.log(
      `chat: ${chat.describe} | appraisal: ${this.endpoints.appraisal.describe}` +
        ` | fast: ${this.endpoints.fast.describe}` +
        ` | vision: ${this.endpoints.vision.describe}` +
        ` | max parallel: ${parallel < 1 ? 'unlimited' : parallel} per host`,
    );
  }

  private gateFor(client: OpenAI): RequestGate {
    return this.gates.get(safeHost(client.baseURL)) ?? this.gate;
  }

  private async send(
    client: OpenAI,
    body: OpenAI.Chat.ChatCompletionCreateParamsNonStreaming,
    options?: {
      timeout?: number;
      maxRetries?: number;
      signal?: AbortSignal;
      singleAttempt?: boolean;

      yielding?: boolean;
    },
  ): Promise<OpenAI.Chat.ChatCompletion> {
    const gate = this.gateFor(client);
    if (options?.yielding) {
      const release = gate.tryHold();
      if (!release) throw new GateBusy();
      try {
        return await this.attempt(client, body, options);
      } finally {
        release();
      }
    }

    return gate.run(() => this.attempt(client, body, options), options?.signal);
  }

  private async attempt(
    client: OpenAI,
    body: OpenAI.Chat.ChatCompletionCreateParamsNonStreaming,
    options?: {
      timeout?: number;
      maxRetries?: number;
      signal?: AbortSignal;
      singleAttempt?: boolean;
    },
  ): Promise<OpenAI.Chat.ChatCompletion> {
    if (options?.singleAttempt) {
      options.signal?.throwIfAborted();
      return client.chat.completions.create(body, {
        timeout: options.timeout,
        maxRetries: 0,
        signal: options.signal,
      });
    }
    for (let attempt = 0; ; attempt += 1) {
      options?.signal?.throwIfAborted();
      try {
        return await client.chat.completions.create(body, options);
      } catch (err) {
        if (!isParallelLimit(err) || attempt >= PARALLEL_LIMIT_RETRIES) {
          throw err;
        }

        this.logger.warn(
          `Parallel limit hit with a slot free locally; waiting ${
            PARALLEL_LIMIT_BACKOFF_MS
          }ms (attempt ${attempt + 1}/${PARALLEL_LIMIT_RETRIES})`,
        );

        await pause(PARALLEL_LIMIT_BACKOFF_MS, options?.signal);
      }
    }
  }

  private sendStream(
    client: OpenAI,
    body: OpenAI.Chat.ChatCompletionCreateParamsStreaming,
    options?: { timeout?: number; maxRetries?: number; signal?: AbortSignal },
  ) {
    options?.signal?.throwIfAborted();
    return client.chat.completions.create(body, options);
  }

  private buildEndpoint(prefix: string, fallback?: Endpoint): Endpoint {
    const setting = (name: string) =>
      this.config.get<string>(`${prefix}_${name}`);

    const baseURL =
      setting('BASE_URL') ||
      (prefix === 'LLM' ? this.config.get<string>('BASE_URL') : undefined);
    const model =
      setting('MODEL') ||
      (prefix === 'LLM' ? this.config.get<string>('MODEL') : undefined);
    const apiKey = setting('API_KEY');

    if (!baseURL && !model && !apiKey && fallback) {
      return { ...fallback, describe: `${fallback.describe} (shared)` };
    }

    const resolvedUrl =
      baseURL ?? fallback?.client.baseURL ?? 'http://localhost:11434/v1';
    const resolvedModel = model ?? fallback?.model ?? 'qwen3.5';

    return {
      client: new OpenAI({
        baseURL: resolvedUrl,

        apiKey: apiKey ?? this.config.get('LLM_API_KEY', 'dummy-key'),
      }),
      model: resolvedModel,
      describe: `${resolvedModel} @ ${safeHost(resolvedUrl)}`,
    };
  }

  describeProfiles(): Record<ModelProfile, string> {
    return {
      chat: this.endpoints.chat.describe,
      appraisal: this.endpoints.appraisal.describe,
      fast: this.endpoints.fast.describe,
      vision: this.endpoints.vision.describe,
    };
  }

  async see(
    prompt: string,
    pictures: readonly Picture[],
    options: {
      max_tokens?: number;
      temperature?: number;
      timeoutMs?: number;
      maxRetries?: number;
      signal?: AbortSignal;

      background?: boolean;
    } = {},
  ): Promise<string> {
    const endpoint = this.endpoints.vision;

    const deadline = options.background
      ? AbortSignal.timeout(BACKGROUND_VISION_MS)
      : undefined;
    const signal =
      options.signal && deadline
        ? AbortSignal.any([options.signal, deadline])
        : (options.signal ?? deadline);
    const response = await this.sendVision(
      endpoint.client,
      {
        model: endpoint.model,
        messages: [{ role: 'user', content: ask(prompt, pictures) }],

        temperature: options.temperature ?? 0.3,

        max_tokens: options.max_tokens ?? VISION_MAX_TOKENS,
      },
      {
        timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        maxRetries: options.maxRetries ?? VISION_MAX_RETRIES,
        signal,
        yielding: options.background,
      },
    );

    const choice = response.choices[0];
    const said = saidAboutIt(choice);

    this.logger.debug(
      `Vision (${endpoint.model}): ${pictures.length} picture(s), ` +
        `${response.usage?.total_tokens ?? '?'} tokens, ` +
        `${said ? `${said.length} chars` : 'nothing'}`,
    );

    if (ranOut(choice)) {
      this.logger.warn(
        `Vision ran out of tokens before answering (max_tokens ${
          options.max_tokens ?? VISION_MAX_TOKENS
        }); returning nothing`,
      );
    }

    return said;
  }

  private async sendVision(
    client: OpenAI,
    body: OpenAI.Chat.ChatCompletionCreateParamsNonStreaming,
    options: {
      timeout: number;
      maxRetries: number;
      signal?: AbortSignal;
      yielding?: boolean;
    },
  ): Promise<OpenAI.Chat.ChatCompletion> {
    if (!Number.isInteger(options.maxRetries) || options.maxRetries < 0) {
      throw new RangeError('Vision maxRetries must be a non-negative integer');
    }
    for (let attempt = 0; ; attempt++) {
      options.signal?.throwIfAborted();
      try {
        return await this.send(client, body, {
          ...options,
          singleAttempt: true,
        });
      } catch (error) {
        options.signal?.throwIfAborted();
        const delay = visionRetryDelay(error, attempt);
        if (delay === null || attempt >= options.maxRetries) throw error;
        this.logger.warn(
          `Vision temporarily unavailable; retry ${attempt + 1}/${options.maxRetries} in ${Math.round(delay)}ms`,
        );
        await pause(delay, options.signal);
      }
    }
  }

  async chat(
    systemPrompt: string,
    messages: { role: string; content: string }[],
    options: {
      temperature?: number;
      max_tokens?: number;
      timeoutMs?: number;
      maxRetries?: number;

      profile?: ModelProfile;

      structured?: boolean;
      signal?: AbortSignal;

      reasoning?: string;

      background?: boolean;
    } = {},
  ): Promise<string> {
    const endpoint = this.endpoints[options.profile ?? 'chat'];
    const response = await this.send(
      endpoint.client,
      {
        model: endpoint.model,

        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        messages: withSystem(systemPrompt, messages) as any,
        temperature: options.temperature ?? 0.85,
        max_tokens: options.max_tokens ?? 1024,
        ...effort(options.reasoning),
      },
      {
        timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        maxRetries: options.maxRetries ?? DEFAULT_MAX_RETRIES,
        signal: options.signal,
        yielding: options.background,
      },
    );

    const msg = response.choices[0].message as {
      content?: string | null;
      reasoning?: string | null;
      reasoning_content?: string | null;
    };

    this.logger.debug(
      `[LLM raw] content: ${msg.content?.length ?? 0} chars | reasoning: ${msg.reasoning?.length ?? 0} chars`,
    );

    const raw = (msg.content ?? '').trim();
    const reasoning = (msg.reasoning_content ?? msg.reasoning ?? '').trim();

    if (reasoning) {
      this.logger.debug(`[LLM reasoning] ${reasoning.slice(0, 300)}`);
    }

    if (options.structured) {
      const content = raw.replace(/<think>[\s\S]*?<\/think>/gi, '\n').trim();
      if (!content && reasoning) {
        this.logger.warn(
          `Model produced ${reasoning.length} chars of reasoning and no content` +
            ` for a structured call -- budget was ${options.max_tokens ?? 1024} tokens`,
        );
      }
      this.logger.debug(`[LLM final] ${JSON.stringify(content.slice(0, 200))}`);
      return content;
    }

    const content = cleanReply(raw, reasoning, (m) => this.logger.warn(m));

    if (!content && reasoning) {
      this.logger.warn(
        `Model produced ${reasoning.length} chars of reasoning and no usable` +
          ` content -- budget was ${options.max_tokens ?? 1024} tokens, which` +
          ' the reasoning may have exhausted',
      );
    }

    this.logger.debug(`[LLM final] ${JSON.stringify(content.slice(0, 200))}`);
    return content;
  }

  async chatWithTools(
    systemPrompt: string,
    messages: { role: string; content: string }[],
    tools: OpenAI.Chat.ChatCompletionTool[],
    executeTool: (
      name: string,
      args: Record<string, unknown>,
    ) => Promise<string>,
    options: {
      temperature?: number;
      max_tokens?: number;
      onToolCall?: (preMessage: string, toolNames?: string[]) => Promise<void>;

      onRound?: (round: number, ms: number) => void;

      reasoning?: string;

      timeoutMs?: number;
      maxRetries?: number;

      profile?: ModelProfile;

      signal?: AbortSignal;
    } = {},
  ): Promise<string> {
    const endpoint = this.endpoints[options.profile ?? 'chat'];

    const history = withSystem(
      systemPrompt,
      messages,
    ) as OpenAI.Chat.ChatCompletionMessageParam[];

    if (!tools.length) {
      return this.chat(systemPrompt, messages, options);
    }

    let response: Awaited<
      ReturnType<typeof this.endpoints.chat.client.chat.completions.create>
    >;
    try {
      const sentAt = Date.now();
      response = await this.send(
        endpoint.client,
        {
          model: endpoint.model,
          messages: [...history],
          tools,
          tool_choice: 'auto',
          temperature: options.temperature ?? 0.85,
          max_tokens: options.max_tokens ?? 1024,

          ...effort(options.reasoning),
        },
        {
          timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
          maxRetries: options.maxRetries ?? DEFAULT_MAX_RETRIES,
          signal: options.signal,
        },
      );
      options.onRound?.(1, Date.now() - sentAt);
    } catch (err) {
      if (!isUnsupportedToolsError(err)) throw err;

      const detail = err instanceof Error ? err.message : String(err);
      if (detail.toLowerCase().includes('tool choice requires')) {
        this.logger.error(
          `Server is not configured for tool calling — start vLLM with --enable-auto-tool-choice and --tool-call-parser. Falling back to a search-less reply: ${detail}`,
        );
      } else {
        this.logger.warn(
          `Model does not support tool calling, falling back: ${detail}`,
        );
      }
      return this.chat(systemPrompt, messages, options);
    }

    let callsAttempted = 0;
    let finalOnly = false;
    let retriedLeak = false;

    let spoke = false;

    let onlyBookkeeping = true;

    let round = 1;
    const offeredNames = new Set(
      tools.flatMap((tool) =>
        tool.type === 'function' ? [tool.function.name] : [],
      ),
    );
    for (;;) {
      options.signal?.throwIfAborted();
      const msg = response.choices[0].message;
      const reasoning = msg as typeof msg & {
        reasoning?: string;
        reasoning_content?: string;
      };
      if (!msg.tool_calls?.length || finalOnly) {
        if (leaksToolCall(msg.content ?? '', offeredNames)) {
          if (!retriedLeak) {
            retriedLeak = true;
            this.logger.warn(
              `Round ${round}: tool call leaked into the reply text; retrying once`,
            );
            const sentAt = Date.now();
            response = await this.send(
              endpoint.client,
              {
                model: endpoint.model,
                messages: [...history],
                ...(!finalOnly ? { tools, tool_choice: 'auto' as const } : {}),
                temperature: 0.3,
                max_tokens: options.max_tokens ?? 1024,
                ...effort(options.reasoning),
              },
              {
                timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
                maxRetries: options.maxRetries ?? DEFAULT_MAX_RETRIES,
                signal: options.signal,
              },
            );
            options.onRound?.(round, Date.now() - sentAt);
            continue;
          }
          this.logger.warn(
            `Round ${round}: tool call leaked again; answering without tools`,
          );
          return this.chat(systemPrompt, messages, options);
        }

        if (callsAttempted) {
          this.logger.log(
            `Answered in round ${round} after ${callsAttempted} tool call(s)`,
          );
        }

        if (spoke && onlyBookkeeping) {
          this.logger.log(
            `Round ${round}: already answered before bookkeeping; not repeating it`,
          );
          return '';
        }

        return cleanReply(
          msg.content,
          reasoning.reasoning_content ?? reasoning.reasoning ?? '',
          (message) => this.logger.warn(message),
        );
      }

      if (options.onToolCall) {
        const preMessage = cleanReply(msg.content, '', (message) =>
          this.logger.warn(message),
        );

        if (preMessage && !leaksToolCall(preMessage, offeredNames)) {
          await options.onToolCall(
            preMessage,
            msg.tool_calls.flatMap((call) =>
              call.type === 'function' && offeredNames.has(call.function.name)
                ? [call.function.name]
                : [],
            ),
          );
          spoke = true;
        }
      }

      this.logger.log(
        `Round ${round}: ${msg.tool_calls
          .map((call) =>
            call.type === 'function'
              ? `${call.function.name}(${call.function.arguments.slice(0, 160)})`
              : call.type,
          )
          .join(', ')}`,
      );

      history.push(msg);

      if (
        msg.tool_calls.some(
          (call) =>
            call.type !== 'function' ||
            !BOOKKEEPING_TOOLS.has(call.function.name),
        )
      ) {
        onlyBookkeeping = false;
      }

      for (const toolCall of msg.tool_calls) {
        options.signal?.throwIfAborted();
        let result: string;
        if (callsAttempted >= MOST_TOOL_CALLS_PER_TURN) {
          result =
            'Tool-call limit reached. Answer using the results already available.';
        } else {
          callsAttempted += 1;
          try {
            if (
              toolCall.type !== 'function' ||
              !offeredNames.has(toolCall.function.name)
            ) {
              throw new Error('Tool was not offered');
            }
            const args: unknown = JSON.parse(toolCall.function.arguments);
            if (!args || typeof args !== 'object' || Array.isArray(args)) {
              throw new Error('Tool arguments must be a JSON object');
            }
            result = await executeTool(
              toolCall.function.name,
              args as Record<string, unknown>,
            );
          } catch (err) {
            options.signal?.throwIfAborted();
            this.logger.error(`Tool execution error: ${describeError(err)}`);
            result = 'Tool execution failed.';
          }
        }
        history.push({
          role: 'tool',
          tool_call_id: toolCall.id,
          content: result,
        });
      }

      options.signal?.throwIfAborted();
      finalOnly = callsAttempted >= MOST_TOOL_CALLS_PER_TURN;
      if (finalOnly) {
        this.logger.log(
          `Tool budget spent (${callsAttempted}/${MOST_TOOL_CALLS_PER_TURN}); asking for an answer without tools`,
        );
      }
      round += 1;
      const sentAt = Date.now();
      response = await this.send(
        endpoint.client,
        {
          model: endpoint.model,

          messages: [...history],
          ...(!finalOnly ? { tools, tool_choice: 'auto' as const } : {}),
          temperature: options.temperature ?? 0.85,
          max_tokens: options.max_tokens ?? 1024,
          ...effort(options.reasoning),
        },
        {
          timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
          maxRetries: options.maxRetries ?? DEFAULT_MAX_RETRIES,
          signal: options.signal,
        },
      );
      options.onRound?.(round, Date.now() - sentAt);
    }
  }

  async *chatStream(
    systemPrompt: string,
    messages: { role: string; content: string }[],
    options: {
      reasoning?: string;
      max_tokens?: number;
      onThinking?: () => void;
      signal?: AbortSignal;
    } = {},
  ): AsyncGenerator<string> {
    const release = await this.gateFor(this.endpoints.chat.client).hold(
      options.signal,
    );

    options.signal?.addEventListener('abort', release, { once: true });
    try {
      const stream = await this.sendStream(
        this.endpoints.chat.client,
        {
          model: this.endpoints.chat.model,

          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          messages: withSystem(systemPrompt, messages) as any,
          temperature: 0.85,
          max_tokens: options.max_tokens ?? 1024,
          stream: true,
          ...effort(options.reasoning),
        },
        {
          timeout: DEFAULT_TIMEOUT_MS,
          maxRetries: DEFAULT_MAX_RETRIES,
          signal: options.signal,
        },
      );

      let reasoningLog = '';

      for await (const chunk of stream) {
        options.signal?.throwIfAborted();

        const choice = chunk.choices?.[0];
        if (!choice) continue;

        const delta = choice.delta as {
          content?: string | null;
          reasoning?: string | null;
          reasoning_content?: string | null;
        } | null;
        if (!delta) continue;

        const reasoning = delta.reasoning_content || delta.reasoning || '';
        if (reasoning) {
          if (!reasoningLog) options.onThinking?.();
          reasoningLog += reasoning;
        }

        if (reasoningLog && delta.content) {
          this.logger.debug(`[LLM reasoning] ${reasoningLog.trim()}`);
          reasoningLog = '';
        }

        const piece = delta.content || '';
        if (piece) {
          options.signal?.throwIfAborted();
          yield piece;
        }
      }

      options.signal?.throwIfAborted();

      if (reasoningLog) {
        this.logger.debug(`[LLM reasoning] ${reasoningLog.trim()}`);
      }
    } finally {
      options.signal?.removeEventListener('abort', release);
      release();
    }
  }
}

function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'unparseable-url';
  }
}

export function forStrictProviders(
  messages: readonly { role: string; content: string }[],
): { role: string; content: string }[] {
  return messages
    .filter(
      (message) =>
        message.role === 'system' ||
        (typeof message.content === 'string' && message.content.trim()),
    )
    .map((message) =>
      message.role === 'system'
        ? {
            role: 'user',
            content: `[A note for you, not something they said: ${message.content}]`,
          }
        : message,
    );
}

export const BOOKKEEPING_TOOLS: ReadonlySet<string> = new Set([
  'settle_life_detail',
]);

export function withSystem(
  systemPrompt: string,
  messages: readonly { role: string; content: string }[],
): { role: string; content: string }[] {
  const turns = forStrictProviders(messages);
  if (!turns.length) {
    return systemPrompt.trim() ? [{ role: 'user', content: systemPrompt }] : [];
  }
  return systemPrompt.trim()
    ? [{ role: 'system', content: systemPrompt }, ...turns]
    : turns;
}

export function leaksToolCall(
  text: string,
  offered: ReadonlySet<string>,
): boolean {
  if (!text) return false;
  const lower = text.toLowerCase();
  for (const name of offered) {
    if (lower.includes(name.toLowerCase())) return true;
  }
  return /<\/?tool_call>|<\|[a-z_]*\|>|<arg_key>|<arg_value>/i.test(text);
}

export function describeError(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const cause = (err as Error & { cause?: unknown }).cause;
  const why =
    cause instanceof Error
      ? cause.message
      : typeof cause === 'string'
        ? cause
        : cause
          ? JSON.stringify(cause)
          : '';
  return why ? `${err.message} -- ${why}` : err.message;
}
