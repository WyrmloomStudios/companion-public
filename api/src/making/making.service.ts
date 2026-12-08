import { Injectable, Logger } from '@nestjs/common';
import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';

import { Craft } from '../companions/companion-persona';
import { PlanBlock, weekdayOf } from '../director/daily-events';
import { LlmService } from '../llm/llm.service';
import { craftOf, makingDayLine, sessionSlot, sessionToday } from './making';
import { MakingRepository, SessionRow } from './making.repository';
import { buildSessionPrompt, parseSession, SessionInput } from './session';

dayjs.extend(utc);
dayjs.extend(timezone);

type Pair = { userId: string; companionId: string };
type Slot = { from: string; until: string };

const SESSION_CALL = {
  profile: 'appraisal' as const,
  structured: true,
  temperature: 0.8,
  max_tokens: 1500,
};

@Injectable()
export class MakingService {
  private readonly logger = new Logger(MakingService.name);
  private readonly inFlight = new Set<Promise<void>>();

  constructor(
    private readonly repo: MakingRepository,
    private readonly llm: LlmService,
  ) {}

  async planFor(
    pair: Pair,
    date: string,
    makes: readonly Craft[] | undefined,
    clock: { blocks: readonly PlanBlock[]; trip: unknown } | null,

    taken: readonly number[],
    now: Date,
  ): Promise<{ craft: Craft; slot: Slot | null; line: string } | null> {
    const craft = craftOf(makes);
    if (!craft || !clock) return null;
    const working =
      !clock.trip &&
      sessionToday(pair.userId, pair.companionId, date, craft) &&
      !(await this.repo.resting(pair, now));
    const slot = working
      ? sessionSlot(
          clock.blocks,
          weekdayOf(date),
          `${pair.userId}:${pair.companionId}:${date}:slot`,
          taken,
        )
      : null;
    return { craft, slot, line: makingDayLine(craft, slot) };
  }

  begin(
    pair: Pair,
    date: string,
    craft: Craft,
    slot: Slot,
    zone: string,
    eventId: string | null,
    who: Pick<SessionInput, 'circumstances' | 'voice'>,
  ): void {
    const run = this.run(pair, date, craft, slot, zone, eventId, who).finally(
      () => this.inFlight.delete(run),
    );
    this.inFlight.add(run);
  }

  async settled(): Promise<void> {
    await Promise.all([...this.inFlight]);
  }

  private async run(
    pair: Pair,
    date: string,
    craft: Craft,
    slot: Slot,
    zone: string,
    eventId: string | null,
    who: Pick<SessionInput, 'circumstances' | 'voice'>,
  ): Promise<void> {
    try {
      const claimed = await this.repo.claim(
        pair,
        date,
        eventId,
        dayjs.tz(`${date} ${slot.from}`, zone).toDate(),
        dayjs.tz(`${date} ${slot.until}`, zone).toDate(),
      );
      if (!claimed) return;
      await this.write(claimed, craft, slot, who);
    } catch (err) {
      this.logger.warn(
        `Making session for ${pair.userId}/${pair.companionId} on ${date} failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  async write(
    claimed: SessionRow,
    craft: Craft,
    slot: Slot,
    who: Pick<SessionInput, 'circumstances' | 'voice'>,
  ): Promise<boolean> {
    const pair = { userId: claimed.userId, companionId: claimed.companionId };
    const { project, last } = await this.repo.lastDraft(pair);
    const raw = await this.llm.chat(
      '',
      [
        {
          role: 'user',
          content: buildSessionPrompt({
            ...who,
            craft,
            last,
            from: slot.from,
            until: slot.until,
          }),
        },
      ],
      SESSION_CALL,
    );
    const read = parseSession(raw, last);
    if (!read.ok) {
      this.logger.debug(`Making session ${claimed.id} not usable: ${read.why}`);
      await this.repo.fail(claimed.id);
      return false;
    }
    const ok = await this.repo.write(
      claimed,
      craft.id,
      project?.id ?? null,
      read.session,
    );
    if (!ok) await this.repo.fail(claimed.id);
    return ok;
  }
}
