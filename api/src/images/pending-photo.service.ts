import { BeforeApplicationShutdown, Injectable, Logger } from '@nestjs/common';

import {
  PendingPhoto,
  PendingPhotoRepository,
  PendingTx,
} from './pending-photo.repository';
import { GpuPermit } from './gpu-queue';
import { PhotoPlan, PhotoService } from './photo.service';

export const GENERATION_BUDGET_MS = 8 * 60 * 1000;

export const WORK_LEASE_MS = GENERATION_BUDGET_MS + 60 * 1000;

export const MOST_ATTEMPTS = 4;

export const RETRY_AFTER_MS = [30_000, 2 * 60_000, 5 * 60_000] as const;

export const MOST_SEND_IN_MINUTES = 30;

export const FAILURE_STAYS_MS = 2 * 60 * 60 * 1000;

export const RUNNING_LATE_MS = 5 * 60 * 1000;

type ReadyListener = (photo: PendingPhoto) => void;

@Injectable()
export class PendingPhotoService implements BeforeApplicationShutdown {
  private readonly logger = new Logger(PendingPhotoService.name);
  private readonly listeners: ReadyListener[] = [];

  private readonly stopping = new AbortController();
  private readonly developing = new Set<Promise<void>>();

  private readonly busyUsers = new Set<string>();
  private dispatching: Promise<void> | null = null;
  private again = false;

  private started = 0;

  constructor(
    private readonly rows: PendingPhotoRepository,
    private readonly photos: PhotoService,
  ) {}

  whenReady(listener: ReadyListener): void {
    this.listeners.push(listener);
  }

  async start(input: {
    userId: string;
    companionId: string;

    conversationId: string | null;
    groupId?: string | null;
    plan: PhotoPlan;
    sendInMinutes: number;

    announced?: boolean;
    now?: Date;
  }): Promise<string> {
    const now = input.now ?? new Date();
    const minutes = Math.max(
      0,
      Math.min(MOST_SEND_IN_MINUTES, Math.round(input.sendInMinutes || 0)),
    );

    if (!input.conversationId && !input.groupId) {
      throw new Error('A photograph needs somewhere to land');
    }

    const id = await this.rows.start({
      userId: input.userId,
      companionId: input.companionId,
      conversationId: input.conversationId,
      groupId: input.groupId ?? null,
      what: input.plan.what,
      plan: input.plan,
      sendAt: minutes > 0 ? new Date(now.getTime() + minutes * 60_000) : null,
      announcedAt: input.announced ? now : null,

      now,
    });

    this.pull();
    return id;
  }

  pull(): void {
    if (this.stopping.signal.aborted) return;
    if (this.dispatching) {
      this.again = true;
      return;
    }
    this.dispatching = this.dispatch();
  }

  async idle(): Promise<void> {
    while (this.dispatching || this.developing.size > 0) {
      await Promise.allSettled([this.dispatching, ...this.developing]);
    }
  }

  private async dispatch(): Promise<void> {
    do {
      this.again = false;
      try {
        await this.fillSlots();
      } catch (err) {
        this.logger.error(
          `Could not start held photographs: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    } while (this.again && !this.stopping.signal.aborted);
    this.dispatching = null;
  }

  private async fillSlots(): Promise<void> {
    const passed: string[] = [];

    for (;;) {
      if (this.stopping.signal.aborted) return;

      if (!this.photos.hasFreeSlot()) return;

      const next = await this.rows.nextForWork(
        new Date(),
        MOST_ATTEMPTS,
        [...this.busyUsers],
        passed,
      );

      if (!next || this.stopping.signal.aborted) return;

      const permit = this.photos.tryReserveSlot();
      if (!permit) return;

      let handedOver = false;
      try {
        handedOver = await this.admit(next.id, next.userId, permit);
      } finally {
        if (!handedOver) permit.release();
      }
      if (!handedOver) passed.push(next.id);
    }
  }

  private async admit(
    id: string,
    userId: string,
    permit: GpuPermit,
  ): Promise<boolean> {
    this.busyUsers.add(userId);

    let row: PendingPhoto | null = null;
    try {
      row = await this.rows.claimForWork(
        id,
        new Date(),
        WORK_LEASE_MS,
        MOST_ATTEMPTS,
      );
    } finally {
      if (!row) this.busyUsers.delete(userId);
    }
    if (!row) return false;
    const claimed = row;

    if (this.stopping.signal.aborted) {
      this.busyUsers.delete(userId);
      await this.rows
        .interrupted(claimed.id, claimed.attempts, new Date())
        .catch((err: unknown) => {
          this.logger.warn(
            `Could not hand photo ${claimed.id} back at shutdown: ${String(err)}`,
          );
        });
      return false;
    }

    this.started += 1;
    const work: Promise<void> = this.make(claimed, permit)
      .catch((err: unknown) => {
        this.logger.error(
          `Making photo ${claimed.id} threw outside its own handling: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      })
      .finally(() => {
        this.busyUsers.delete(userId);
        this.developing.delete(work);
        this.finished(permit);
      });
    this.developing.add(work);
    return true;
  }

  private finished(permit: GpuPermit): void {
    permit.release();
    this.pull();
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.stopping.abort(new Error('The process is shutting down'));
    if (this.dispatching) await this.dispatching;
    await Promise.allSettled([...this.developing]);
  }

  private async make(row: PendingPhoto, permit: GpuPermit): Promise<void> {
    const id = row.id;
    const attempt = row.attempts;
    const plan = row.plan as unknown as PhotoPlan;

    let produced: { path: string; bytes: number } | null = null;
    try {
      produced = await this.photos.produce(
        plan,
        AbortSignal.any([
          AbortSignal.timeout(GENERATION_BUDGET_MS),
          this.stopping.signal,
        ]),
        permit,
      );
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);

      if (this.stopping.signal.aborted) {
        this.logger.log(
          `Photo ${id} of "${row.what}" interrupted by shutdown; handing attempt ${attempt} back`,
        );
        await this.rows.interrupted(id, attempt, new Date());
        return;
      }

      if (attempt >= MOST_ATTEMPTS) {
        this.logger.error(
          `Photo ${id} of "${row.what}" failed after ${attempt} attempts: ${why}`,
        );
        await this.rows.fail(id, attempt, why, new Date());
        return;
      }

      const wait =
        RETRY_AFTER_MS[Math.min(attempt - 1, RETRY_AFTER_MS.length - 1)];
      this.logger.warn(
        `Photo ${id} of "${row.what}" attempt ${attempt} failed, retrying in ${Math.round(wait / 1000)}s: ${why}`,
      );
      await this.rows.retryLater(id, attempt, why, new Date(Date.now() + wait));
      return;
    }

    const moved = await this.rows.ready(
      id,
      attempt,
      { path: produced.path, bytes: produced.bytes },
      new Date(),
    );

    if (!moved) {
      await this.photos.discard(produced.path).catch((err: unknown) => {
        this.logger.warn(
          `Could not discard unsent photo ${produced.path}: ${String(err)}`,
        );
      });
      return;
    }

    const ready = await this.rows.get(id);
    if (ready) for (const listener of this.listeners) listener(ready);
  }

  async announce(
    ids: readonly string[],
    now = new Date(),
    tx?: PendingTx,
  ): Promise<void> {
    await this.rows.announce(ids, now, tx);
  }

  async withhold(
    userId: string,
    companionId: string,
    now = new Date(),
    groupId: string | null = null,
  ): Promise<string | null> {
    return this.rows.withhold(userId, companionId, now, groupId);
  }

  async abandon(id: string, now = new Date()): Promise<boolean> {
    return this.rows.abandon(id, now);
  }

  async abandonFor(
    userId: string,
    companionId: string,
    now = new Date(),
  ): Promise<number> {
    return this.rows.abandonFor(userId, companionId, now);
  }

  async sweep(now = new Date()): Promise<{
    started: number;
    recovered: number;
    abandoned: number;
    exhausted: number;
  }> {
    const abandoned = await this.rows.abandonUnannounced(
      new Date(now.getTime() - 10 * 60_000),
      now,
    );

    const exhausted = await this.rows.failExhausted(now, MOST_ATTEMPTS);

    const recovered = await this.rows.recoverSending(now);

    this.pull();

    const started = this.started;
    this.started = 0;

    return { started, recovered, abandoned, exhausted };
  }

  async forPrompt(
    userId: string,
    companionId: string,
    now = new Date(),

    groupId: string | null = null,
  ): Promise<string[]> {
    const rows = await this.rows.forPrompt(
      userId,
      companionId,
      new Date(now.getTime() - FAILURE_STAYS_MS),
      groupId,
    );
    return rows.map((row) => describePending(row, now));
  }
}

export function describePending(row: PendingPhoto, now: Date): string {
  const what = row.what;

  if (row.status === 'failed') {
    return (
      `The photo of ${what} you said you were taking did not come out, and nothing was sent. ` +
      'You can say so, take it again, or let it go -- whichever you would actually do.'
    );
  }

  if (row.status === 'developing') {
    const meant = row.sendAt ?? row.createdAt;
    const late = now.getTime() - meant.getTime();
    if (late > RUNNING_LATE_MS) {
      return (
        `You are taking a photo of ${what}, and it is taking longer than you meant: ` +
        `${howLong(late)} past when you meant it to arrive, and it is not sent yet. ` +
        'You can mention the wait, keep waiting, or change your mind about it -- ' +
        'whichever you would actually do.'
      );
    }

    return row.sendAt && row.sendAt > now
      ? `You are taking a photo of ${what}. It is not sent yet; it will be sent for you ${inAbout(row.sendAt, now)}, as a message of its own.`
      : `You are taking a photo of ${what}. It is not sent yet; it will be sent for you as soon as it is ready, as a message of its own.`;
  }

  if (row.status === 'ready' && row.sendAt && row.sendAt > now) {
    return `Your photo of ${what} is ready, and it will be sent for you ${inAbout(row.sendAt, now)}, as a message of its own.`;
  }

  return `Your photo of ${what} is ready and is being sent for you now, as a message of its own.`;
}

function howLong(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  return minutes >= 60 ? 'over an hour' : `about ${minutes} minutes`;
}

function inAbout(at: Date, now: Date): string {
  const minutes = Math.max(
    1,
    Math.round((at.getTime() - now.getTime()) / 60_000),
  );
  return minutes === 1 ? 'in about a minute' : `in about ${minutes} minutes`;
}
