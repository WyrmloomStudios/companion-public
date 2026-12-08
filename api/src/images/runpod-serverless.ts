import { Logger } from '@nestjs/common';

import { ComfyError, GeneratedImage } from './generated-image';
import { ComfyWorkflow } from './workflow';

export interface ServerlessEndpoint {
  endpointId: string;
  apiKey: string;

  maxWorkers: number;
}

export function serverlessFrom(
  get: (key: string) => string | undefined,
): ServerlessEndpoint | null {
  const endpointId = get('RUNPOD_ENDPOINT_ID')?.trim() ?? '';
  const apiKey = get('RUNPOD_API_KEY')?.trim() ?? '';

  if (!endpointId && !apiKey) return null;
  if (!endpointId) {
    throw new Error('RUNPOD_API_KEY is set but RUNPOD_ENDPOINT_ID is not');
  }
  if (!apiKey) {
    throw new Error('RUNPOD_ENDPOINT_ID is set but RUNPOD_API_KEY is not');
  }
  if (!/^[A-Za-z0-9_-]+$/.test(endpointId)) {
    throw new Error(
      `RUNPOD_ENDPOINT_ID should be the bare id from the endpoint page, not "${endpointId}"`,
    );
  }

  const raw = get('RUNPOD_MAX_WORKERS')?.trim();
  const maxWorkers = raw ? Number(raw) : 1;
  if (!Number.isInteger(maxWorkers) || maxWorkers < 1) {
    throw new Error(
      `RUNPOD_MAX_WORKERS must be a whole number of at least 1, not "${raw}"`,
    );
  }

  return { endpointId, apiKey, maxWorkers };
}

export const EXECUTION_TIMEOUT_MS = 4 * 60 * 1000;

export const JOB_TTL_MS = 10 * 60 * 1000;

const REQUEST_TIMEOUT_MS = 15_000;

const DOWNLOAD_TIMEOUT_MS = 60_000;

const CANCEL_TIMEOUT_MS = 5_000;

const SUBMIT_TIMEOUT_MS = 30_000;

export function pollDelay(poll: number): number {
  return Math.min(1_000 * 1.5 ** poll, 3_000);
}

export type JobState =
  | { kind: 'waiting' }
  | {
      kind: 'done';
      output: unknown;

      delayMs: number | null;
      executionMs: number | null;
    }
  | { kind: 'ended'; reason: string };

export function readJob(body: unknown): JobState {
  const job = (body ?? {}) as {
    status?: unknown;
    output?: unknown;
    error?: unknown;
    delayTime?: unknown;
    executionTime?: unknown;
  };

  switch (job.status) {
    case 'COMPLETED':
      return {
        kind: 'done',
        output: job.output,
        delayMs: typeof job.delayTime === 'number' ? job.delayTime : null,
        executionMs:
          typeof job.executionTime === 'number' ? job.executionTime : null,
      };
    case 'FAILED':
      return { kind: 'ended', reason: failureOf(job.error, job.output) };
    case 'CANCELLED':
      return { kind: 'ended', reason: 'the job was cancelled' };
    case 'TIMED_OUT':
      return {
        kind: 'ended',
        reason: 'the job ran past its execution timeout or its ttl',
      };
    default:
      return { kind: 'waiting' };
  }
}

export function failureOf(error: unknown, output: unknown): string {
  const parts: string[] = [];

  if (typeof error === 'string' && error.trim()) {
    parts.push(unwrapError(error.trim()));
  } else if (error && typeof error === 'object') {
    parts.push(JSON.stringify(error));
  }

  const out = (output ?? {}) as { details?: unknown; errors?: unknown };
  for (const list of [out.details, out.errors]) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (typeof item === 'string' && item.trim()) parts.push(item.trim());
    }
  }

  const said = parts.join('; ');
  return said ? `the worker failed: ${said.slice(0, 600)}` : 'the job failed';
}

function unwrapError(error: string): string {
  if (!error.startsWith('{')) return error;
  try {
    const parsed = JSON.parse(error) as {
      error_type?: unknown;
      error_message?: unknown;
    };
    const message =
      typeof parsed.error_message === 'string' ? parsed.error_message : null;
    if (!message) return error;
    return typeof parsed.error_type === 'string'
      ? `${parsed.error_type}: ${message}`
      : message;
  } catch {
    return error;
  }
}

export type FoundImage =
  | { kind: 'base64'; filename: string; data: string }
  | { kind: 'url'; filename: string; url: string };

export function imageIn(output: unknown): FoundImage | null {
  const images = (output as { images?: unknown } | null | undefined)?.images;
  if (!Array.isArray(images)) return null;

  for (const image of images) {
    const { filename, type, data } = (image ?? {}) as {
      filename?: unknown;
      type?: unknown;
      data?: unknown;
    };
    if (typeof data !== 'string' || !data) continue;
    const name = typeof filename === 'string' && filename ? filename : 'image';

    if (type === 's3_url') return { kind: 'url', filename: name, url: data };
    if (type === 'base64') {
      return { kind: 'base64', filename: name, data: withoutDataPrefix(data) };
    }
  }

  return null;
}

function withoutDataPrefix(data: string): string {
  const comma = data.startsWith('data:') ? data.indexOf(',') : -1;
  return comma === -1 ? data : data.slice(comma + 1);
}

export function imageTypeOf(bytes: Buffer): string | null {
  if (
    bytes.length >= 8 &&
    bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  ) {
    return 'image/png';
  }
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 12 &&
    bytes.toString('latin1', 0, 4) === 'RIFF' &&
    bytes.toString('latin1', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

export function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason as Error);
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason as Error);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export interface ServerlessDeps {
  fetch?: typeof fetch;
  pause?: (ms: number, signal?: AbortSignal) => Promise<void>;
  now?: () => number;

  requestTimeoutMs?: number;
}

function within(ms: number, signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

export class ShuttingDown extends ComfyError {}

export class RunpodServerless {
  private readonly logger = new Logger('RunPod');

  private readonly base: string;
  private readonly fetch: typeof fetch;
  private readonly pause: (ms: number, signal?: AbortSignal) => Promise<void>;
  private readonly now: () => number;
  private readonly requestTimeoutMs: number;

  private readonly inFlight = new Set<{
    stop: AbortController;
    done: Promise<unknown>;
  }>();
  private stopping = false;

  constructor(
    private readonly endpoint: ServerlessEndpoint,
    deps: ServerlessDeps = {},
  ) {
    this.base = `https://api.runpod.ai/v2/${endpoint.endpointId}`;
    this.fetch =
      deps.fetch ??
      ((input: string | URL | Request, init?: RequestInit) =>
        fetch(input, init));
    this.pause = deps.pause ?? pause;
    this.now = deps.now ?? (() => Date.now());
    this.requestTimeoutMs = deps.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;
  }

  get maxWorkers(): number {
    return this.endpoint.maxWorkers;
  }

  get endpointId(): string {
    return this.endpoint.endpointId;
  }

  async run(
    workflow: ComfyWorkflow,
    signal?: AbortSignal,
  ): Promise<GeneratedImage> {
    signal?.throwIfAborted();
    if (this.stopping) {
      throw new ShuttingDown('Not starting a job while shutting down');
    }

    const stop = new AbortController();
    const until = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
    const done = this.runUntil(workflow, until);
    const entry = { stop, done };
    this.inFlight.add(entry);

    try {
      return await done;
    } finally {
      this.inFlight.delete(entry);
    }
  }

  async shutdown(): Promise<void> {
    this.stopping = true;
    const running = [...this.inFlight];
    for (const { stop } of running) {
      stop.abort(new ShuttingDown('The process is shutting down'));
    }
    await Promise.allSettled(running.map(({ done }) => done));
  }

  private async runUntil(
    workflow: ComfyWorkflow,
    signal: AbortSignal,
  ): Promise<GeneratedImage> {
    const id = await this.submit(workflow);
    let ended = false;

    try {
      signal.throwIfAborted();
      const state = await this.waitFor(id, signal);
      ended = true;
      return await this.collect(id, state, signal);
    } catch (err) {
      if (err instanceof JobEnded) ended = true;
      if (!ended) await this.cancel(id);
      throw err;
    }
  }

  async reportHealth(): Promise<void> {
    try {
      const res = await this.fetch(`${this.base}/health`, {
        headers: this.headers(),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        this.logger.warn(
          `RunPod endpoint ${this.endpoint.endpointId} answered ${res.status} ${res.statusText}. Every photograph will fail until the id and key are right.`,
        );
        return;
      }
      const body = (await res.json()) as { workers?: unknown };
      const workers =
        body.workers && typeof body.workers === 'object'
          ? Object.entries(body.workers as Record<string, unknown>)
              .filter(([, n]) => typeof n === 'number')
              .map(([state, n]) => `${String(n)} ${state}`)
              .join(', ')
          : 'no worker counts';
      this.logger.log(
        `Photographs go to RunPod Serverless endpoint ${this.endpoint.endpointId} (${workers}; up to ${this.endpoint.maxWorkers} at once). Models and adapters are checked by the worker per job, not here at boot.`,
      );
    } catch (err) {
      this.logger.warn(
        `Could not reach RunPod endpoint ${this.endpoint.endpointId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  private async submit(workflow: ComfyWorkflow): Promise<string> {
    const res = await this.fetch(`${this.base}/run`, {
      method: 'POST',
      headers: { ...this.headers(), 'content-type': 'application/json' },
      body: JSON.stringify({
        input: { workflow },
        policy: { executionTimeout: EXECUTION_TIMEOUT_MS, ttl: JOB_TTL_MS },
      }),
      signal: AbortSignal.timeout(SUBMIT_TIMEOUT_MS),
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new ComfyError(
        `RunPod would not take the job: ${res.status} ${res.statusText} ${detail.slice(0, 400)}`,
      );
    }

    const body = (await res.json()) as { id?: unknown };
    if (typeof body.id !== 'string' || !body.id) {
      throw new ComfyError('RunPod accepted the job without an id');
    }

    this.logger.log(`Queued ${body.id}`);
    return body.id;
  }

  private async waitFor(
    id: string,
    signal?: AbortSignal,
  ): Promise<Extract<JobState, { kind: 'done' }>> {
    const giveUpAt = this.now() + JOB_TTL_MS + 60_000;
    let lastMiss: string | null = null;

    for (let poll = 0; ; poll++) {
      signal?.throwIfAborted();
      if (this.now() > giveUpAt) {
        throw new ComfyError(
          `RunPod job ${id} outlived its ttl${lastMiss ? `; the last poll failed: ${lastMiss}` : ''}`,
        );
      }

      let body: unknown;
      try {
        body = await this.status(id, signal);
        lastMiss = null;
      } catch (err) {
        if (signal?.aborted) throw err;
        lastMiss = err instanceof Error ? err.message : String(err);
        await this.pause(pollDelay(poll), signal);
        continue;
      }

      const state = readJob(body);
      if (state.kind === 'done') return state;
      if (state.kind === 'ended') {
        throw new JobEnded(`RunPod job ${id} failed: ${state.reason}`);
      }

      await this.pause(pollDelay(poll), signal);
    }
  }

  private async collect(
    id: string,
    state: Extract<JobState, { kind: 'done' }>,
    signal?: AbortSignal,
  ): Promise<GeneratedImage> {
    this.logger.log(
      `Finished ${id}: waited ${seconds(state.delayMs)}, ran ${seconds(state.executionMs)}`,
    );

    const found = imageIn(state.output);
    if (!found) {
      const said = failureOf(null, state.output);
      throw new ComfyError(
        said === 'the job failed'
          ? `RunPod job ${id} finished without an image. Does the workflow end in a SaveImage node?`
          : `RunPod job ${id} finished without an image: ${said}`,
      );
    }

    let bytes: Buffer;
    if (found.kind === 'base64') {
      bytes = Buffer.from(found.data, 'base64');
    } else {
      const res = await this.fetch(found.url, {
        signal: within(DOWNLOAD_TIMEOUT_MS, signal),
      });
      if (!res.ok) {
        throw new ComfyError(
          `Could not fetch ${found.filename} from the bucket: ${res.status} ${res.statusText}`,
        );
      }
      bytes = Buffer.from(await res.arrayBuffer());
    }

    const contentType = imageTypeOf(bytes);
    if (!contentType) {
      throw new ComfyError(
        `RunPod job ${id} returned ${found.filename}, which is not an image (${bytes.length} bytes)`,
      );
    }

    return { bytes, filename: found.filename, contentType };
  }

  private async status(id: string, signal?: AbortSignal): Promise<unknown> {
    const res = await this.fetch(`${this.base}/status/${id}`, {
      headers: this.headers(),
      signal: within(this.requestTimeoutMs, signal),
    });
    if (!res.ok) {
      throw new ComfyError(`GET /status: ${res.status} ${res.statusText}`);
    }
    return res.json();
  }

  private async cancel(id: string): Promise<void> {
    try {
      const res = await this.fetch(`${this.base}/cancel/${id}`, {
        method: 'POST',
        headers: this.headers(),
        signal: AbortSignal.timeout(CANCEL_TIMEOUT_MS),
      });
      if (!res.ok) {
        this.logger.warn(
          `Could not cancel ${id}: ${res.status} ${res.statusText}; its ttl will end it`,
        );
        return;
      }
      this.logger.log(`Cancelled ${id}`);
    } catch (err) {
      this.logger.warn(
        `Could not cancel ${id}: ${
          err instanceof Error ? err.message : String(err)
        }; its ttl will end it`,
      );
    }
  }

  private headers(): Record<string, string> {
    return { authorization: `Bearer ${this.endpoint.apiKey}` };
  }
}

class JobEnded extends ComfyError {}

function seconds(ms: number | null): string {
  return ms === null ? 'unknown' : `${(ms / 1000).toFixed(1)}s`;
}
