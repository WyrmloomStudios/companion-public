import { Injectable, Logger } from '@nestjs/common';

import { subjectsOf } from '../chat/staleness';
import { ASKED_RECENTLY_MS, STILL_FRESH_MS, WantStance } from './wants.narrate';
import {
  Heeded,
  ROMANTIC_WANTS_FROM,
  WantRow,
  WantsRepository,
  WantStatus,
} from './wants.repository';

@Injectable()
export class WantsService {
  private readonly logger = new Logger(WantsService.name);

  constructor(private readonly repo: WantsRepository) {}

  async forPrompt(
    userId: string,
    companionId: string,
    now = new Date(),

    closeness = Infinity,
  ): Promise<{ want: WantRow | null; heeded: Heeded }> {
    const allowed = (want: WantRow | null) =>
      want && (!want.romantic || closeness >= ROMANTIC_WANTS_FROM)
        ? want
        : null;
    const [open, heeded] = await Promise.all([
      this.repo.open(userId, companionId),
      this.repo.heeded(userId, companionId, now),
    ]);
    if (open) return { want: allowed(open), heeded };
    const [last] = await this.repo.recentlySettled(userId, companionId, 1);
    const fresh =
      last?.settledAt &&
      now.getTime() - last.settledAt.getTime() <= STILL_FRESH_MS;
    return { want: fresh ? allowed(last) : null, heeded };
  }

  stanceFor(
    want: WantRow | null,
    input: { steered: boolean; now?: Date },
  ): WantStance {
    if (!want || want.status !== 'forming') return 'wait';
    const now = input.now ?? new Date();
    if (
      want.raisedAt &&
      now.getTime() - want.raisedAt.getTime() < ASKED_RECENTLY_MS
    )
      return 'asked';
    return input.steered ? 'raise' : 'wait';
  }

  async noticeRaised(
    userId: string,
    companionId: string,
    reply: string,
  ): Promise<void> {
    const want = await this.repo.open(userId, companionId);
    if (!want || want.status !== 'forming') return;
    if (looksLikeAsking(want.what, reply)) await this.repo.markRaised(want.id);
  }

  async claimForAsking(
    id: string,
    tx: Parameters<WantsRepository['claimForAsking']>[2],
  ): Promise<boolean> {
    return this.repo.claimForAsking(id, new Date(), tx);
  }

  async forInitiation(
    userId: string,
    companionId: string,
  ): Promise<WantRow | null> {
    const want = await this.repo.open(userId, companionId);
    if (!want || want.status !== 'forming' || want.raisedAt) return null;
    return want;
  }

  async settleFromExpectations(now = new Date()): Promise<number> {
    let changed = 0;
    for (const row of await this.repo.linked()) {
      if (row.expectationId === null || row.resolution === null) {
        if (row.status === 'voiced') {
          await this.repo.settle(row.id, 'let_go', 'lost', now);
          changed += 1;
        }
        continue;
      }
      const target = outcomeOf(row.resolution);
      if (target.status === row.status && target.why === row.settledWhy)
        continue;
      if (target.status === 'voiced') {
        if (await this.repo.reopen(row.id)) changed += 1;
        continue;
      }
      await this.repo.settle(row.id, target.status, target.why, now);
      changed += 1;
    }
    const expired = await this.repo.expireForming(now);
    if (expired) this.logger.debug(`${expired} want(s) let go, never asked`);
    return changed + expired;
  }
}

export function looksLikeAsking(what: string, said: string): boolean {
  const asked = new Set(subjectsOf(what));
  if (asked.size === 0) return false;
  const shared = new Set(subjectsOf(said).filter((word) => asked.has(word)));
  return (
    shared.size >= Math.min(2, asked.size) && shared.size / asked.size >= 0.5
  );
}

type Resolution = NonNullable<
  Awaited<ReturnType<WantsRepository['linked']>>[number]['resolution']
>;

function outcomeOf(
  resolution: Resolution,
):
  | { status: 'voiced'; why: null }
  | { status: Exclude<WantStatus, 'forming' | 'voiced'>; why: string } {
  switch (resolution) {
    case 'fulfilled':
      return { status: 'satisfied', why: 'fulfilled' };
    case 'partly_fulfilled':
      return { status: 'satisfied', why: 'partly' };
    case 'declined':
      return { status: 'refused', why: 'declined' };
    case 'missed':
      return { status: 'missed', why: 'missed' };
    case 'withdrawn':
      return { status: 'let_go', why: 'withdrawn' };

    case 'lapsed':
      return { status: 'let_go', why: 'lapsed' };
    case 'pending':
      return { status: 'voiced', why: null };
  }
}
