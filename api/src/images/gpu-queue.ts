export type Urgency = 'waiting' | 'whenever';

export interface QueueLimits {
  atOnce: number;

  backgroundWaitsMs: number;
}

export const DEFAULT_LIMITS: QueueLimits = {
  atOnce: 1,
  backgroundWaitsMs: 30_000,
};

export class GpuBusy extends Error {}

export class GpuPermit {
  private released = false;

  constructor(
    private readonly owner: GpuQueue,
    private readonly giveBack: () => void,
  ) {}

  release(): void {
    if (this.released) return;
    this.released = true;
    this.giveBack();
  }

  isLiveOn(queue: GpuQueue): boolean {
    return !this.released && this.owner === queue;
  }
}

export class GpuQueue {
  private running = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(private readonly limits: QueueLimits = DEFAULT_LIMITS) {}

  async run<T>(urgency: Urgency, work: () => Promise<T>): Promise<T> {
    const permit = await this.acquire(urgency);
    try {
      return await work();
    } finally {
      permit.release();
    }
  }

  tryAcquire(): GpuPermit | null {
    if (!this.hasGap()) return null;
    this.running += 1;
    return this.permit();
  }

  async within<T>(permit: GpuPermit, work: () => Promise<T>): Promise<T> {
    if (!permit.isLiveOn(this)) {
      throw new Error('Not a live permit for this GPU queue');
    }
    return work();
  }

  private async acquire(urgency: Urgency): Promise<GpuPermit> {
    if (this.hasGap()) {
      this.running += 1;
      return this.permit();
    }
    if (urgency === 'whenever') {
      if (await this.waitForGap()) return this.permit();
      throw new GpuBusy(
        'The GPU is busy with something somebody is waiting for',
      );
    }

    await new Promise<void>((resolve) => this.waiting.push(resolve));
    return this.permit();
  }

  private permit(): GpuPermit {
    return new GpuPermit(this, () => this.handOff());
  }

  private handOff(): void {
    const next = this.waiting.shift();
    if (next) {
      next();
      return;
    }
    this.running -= 1;
  }

  private hasGap(): boolean {
    return this.running < this.limits.atOnce;
  }

  private async waitForGap(): Promise<boolean> {
    const until = Date.now() + this.limits.backgroundWaitsMs;

    for (;;) {
      if (this.hasGap()) {
        this.running += 1;
        return true;
      }
      if (Date.now() >= until) return false;
      await new Promise((r) => setTimeout(r, 250));
    }
  }

  get free(): number {
    return Math.max(0, this.limits.atOnce - this.running);
  }

  get busy(): { running: number; waiting: number } {
    return { running: this.running, waiting: this.waiting.length };
  }
}
