import {
  BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';

import { ComfyError, GeneratedImage } from './generated-image';
import { RunpodServerless, serverlessFrom } from './runpod-serverless';
import { ComfyWorkflow } from './workflow';

export { ComfyError } from './generated-image';
export type { GeneratedImage } from './generated-image';

@Injectable()
export class ComfyClient
  implements OnApplicationBootstrap, BeforeApplicationShutdown
{
  private readonly logger = new Logger(ComfyClient.name);

  private readonly base: string;

  private readonly clientId = randomUUID();

  private readonly serverless: RunpodServerless | null;

  constructor(@Inject(ConfigService) config: ConfigService) {
    this.base = (
      config.get<string>('COMFY_BASE_URL') ?? 'http://127.0.0.1:8188'
    )
      .trim()
      .replace(/\/$/, '');

    const endpoint = serverlessFrom((key) => config.get<string>(key));
    this.serverless = endpoint ? new RunpodServerless(endpoint) : null;
  }

  get concurrency(): number {
    return this.serverless?.maxWorkers ?? 1;
  }

  get isServerless(): boolean {
    return this.serverless !== null;
  }

  onApplicationBootstrap(): void {
    if (this.serverless) void this.serverless.reportHealth();
  }

  async beforeApplicationShutdown(): Promise<void> {
    await this.serverless?.shutdown();
  }

  async run(
    workflow: ComfyWorkflow,
    signal?: AbortSignal,
  ): Promise<GeneratedImage> {
    if (this.serverless) return this.serverless.run(workflow, signal);

    const promptId = await this.submit(workflow, signal);
    const image = await this.waitFor(promptId, signal);

    return this.download(image, signal);
  }

  private async submit(
    workflow: ComfyWorkflow,
    signal?: AbortSignal,
  ): Promise<string> {
    const res = await this.post(
      '/prompt',
      {
        prompt: workflow,
        client_id: this.clientId,
      },
      signal,
    );

    const promptId = typeof res.prompt_id === 'string' ? res.prompt_id : null;
    const nodeErrors = res.node_errors;

    if (nodeErrors && Object.keys(nodeErrors as object).length > 0) {
      throw new ComfyError(
        `ComfyUI rejected the graph: ${JSON.stringify(nodeErrors).slice(0, 400)}`,
      );
    }

    if (!promptId) {
      throw new ComfyError('ComfyUI accepted the graph without a prompt id');
    }

    this.logger.log(`Queued ${promptId}`);

    return promptId;
  }

  private async waitFor(
    promptId: string,
    signal?: AbortSignal,
  ): Promise<{ filename: string; subfolder: string; type: string }> {
    for (;;) {
      signal?.throwIfAborted();

      const history = await this.get(`/history/${promptId}`, signal);
      const entry = history[promptId];

      if (entry) {
        const found = firstImageIn(entry);
        if (found) return found;

        const failed = failureIn(entry);

        throw new ComfyError(
          failed ??
            `ComfyUI finished ${promptId} without saving an image. Does the workflow end in a SaveImage node?`,
        );
      }

      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
  }

  private async download(
    image: { filename: string; subfolder: string; type: string },
    signal?: AbortSignal,
  ): Promise<GeneratedImage> {
    const query = new URLSearchParams({
      filename: image.filename,
      subfolder: image.subfolder,
      type: image.type,
    });

    const res = await fetch(`${this.base}/view?${query.toString()}`, {
      signal,
    });
    if (!res.ok) {
      throw new ComfyError(
        `Could not fetch ${image.filename}: ${res.status} ${res.statusText}`,
      );
    }

    return {
      bytes: Buffer.from(await res.arrayBuffer()),
      filename: image.filename,
      contentType: res.headers.get('content-type') ?? 'image/png',
    };
  }

  private async post(
    path: string,
    body: unknown,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const res = await fetch(`${this.base}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new ComfyError(
        `POST ${path} failed: ${res.status} ${res.statusText} ${detail.slice(0, 400)}`,
      );
    }

    return (await res.json()) as Record<string, unknown>;
  }

  private async get(
    path: string,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const res = await fetch(`${this.base}${path}`, { signal });

    if (!res.ok) {
      throw new ComfyError(
        `GET ${path} failed: ${res.status} ${res.statusText}`,
      );
    }

    return (await res.json()) as Record<string, unknown>;
  }
}

const POLL_MS = 1_000;

export function failureIn(entry: unknown): string | null {
  const messages = (entry as { status?: { messages?: unknown } })?.status
    ?.messages;
  if (!Array.isArray(messages)) return null;

  for (const message of messages) {
    if (!Array.isArray(message) || message[0] !== 'execution_error') continue;

    const detail = message[1] as
      | {
          node_id?: unknown;
          node_type?: unknown;
          exception_type?: unknown;
          exception_message?: unknown;
        }
      | undefined;
    if (!detail) continue;

    const where = [detail.node_type, detail.node_id]
      .filter(
        (p): p is string | number =>
          typeof p === 'string' || typeof p === 'number',
      )
      .map((p) => String(p))
      .join(' ');
    const what = [detail.exception_type, detail.exception_message]
      .filter((p) => typeof p === 'string' && p.trim())
      .join(': ')
      .trim();

    return `ComfyUI failed in node ${where || 'unknown'}: ${what || 'no reason given'}`;
  }

  return null;
}

export function firstImageIn(
  entry: unknown,
): { filename: string; subfolder: string; type: string } | null {
  const outputs = (entry as { outputs?: unknown })?.outputs;
  if (!outputs || typeof outputs !== 'object') return null;

  for (const node of Object.values(outputs as Record<string, unknown>)) {
    const images = (node as { images?: unknown })?.images;
    if (!Array.isArray(images)) continue;

    for (const image of images) {
      const filename = (image as { filename?: unknown })?.filename;
      if (typeof filename !== 'string' || !filename) continue;

      const subfolder = (image as { subfolder?: unknown })?.subfolder;
      const type = (image as { type?: unknown })?.type;

      return {
        filename,
        subfolder: typeof subfolder === 'string' ? subfolder : '',
        type: typeof type === 'string' ? type : 'output',
      };
    }
  }

  return null;
}
