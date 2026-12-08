import { Logger } from '@nestjs/common';

import { ExpectationsService } from './expectations.service';

const NOW = new Date('2026-06-17T08:00:00Z');

function fixture(
  pages: string[][],
  outcomes: Record<string, 'ok' | 'throws' | Evaluation['why']> = {},
) {
  const due = jest.fn(async () => pages.shift() ?? []);
  const defer = jest.fn(async () => undefined);
  const evaluate = jest.fn(async (id: string) => {
    const outcome = outcomes[id] ?? 'ok';
    if (outcome === 'throws') throw new Error(`${id} is poison`);
    if (outcome !== 'ok') return { ok: false as const, why: outcome };
    return {
      ok: true as const,
      terms: {},
      problems: [],
      reconciled: {
        record: [{ kind: 'window_closed' }],
        resolution: 'pending',
        nextEvaluationAt: null,
        candidates: [],
        conditions: [],
      },
    };
  });

  const service: any = Object.create(ExpectationsService.prototype);
  service.repository = { due, evaluate, defer };
  service.logger = new Logger('test');
  jest.spyOn(service.logger, 'warn').mockImplementation(() => undefined);
  jest.spyOn(service.logger, 'error').mockImplementation(() => undefined);

  return { service: service as ExpectationsService, due, evaluate, defer };
}

type Evaluation = { why: 'not_found' | 'invalid_terms' | 'version_mismatch' };

describe('one pass over the due queue', () => {
  it('does nothing when nothing is due', async () => {
    const f = fixture([[]]);
    const swept = await f.service.sweepDue(NOW);

    expect(swept).toEqual({
      examined: 0,
      closed: 0,
      settled: 0,
      deferred: 0,
    });
    expect(f.evaluate).not.toHaveBeenCalled();
  });

  it('evaluates everything the queue hands it', async () => {
    const f = fixture([['a', 'b'], []]);
    const swept = await f.service.sweepDue(NOW);

    expect(swept.examined).toBe(2);
    expect(swept.closed).toBe(2);
    expect(f.evaluate.mock.calls.map((call) => call[0])).toEqual(['a', 'b']);
  });

  it('keeps paging until the queue is empty', async () => {
    const f = fixture([['a'], ['b'], ['c'], []]);
    const swept = await f.service.sweepDue(NOW);

    expect(swept.examined).toBe(3);
    expect(f.due).toHaveBeenCalledTimes(4);
  });

  it('counts the ones that stopped being pending', async () => {
    const f = fixture([['a'], []]);
    (f.evaluate as jest.Mock).mockImplementationOnce(async () => ({
      ok: true as const,
      terms: {},
      problems: [],
      reconciled: {
        record: [],
        resolution: 'fulfilled',
        nextEvaluationAt: null,
        candidates: [],
        conditions: [],
      },
    }));

    const swept = await f.service.sweepDue(NOW);
    expect(swept.settled).toBe(1);
    expect(swept.closed).toBe(0);
  });
});

describe('a row that cannot be got through', () => {
  it('puts a throwing row down for an hour', async () => {
    const f = fixture([['bad'], []], { bad: 'throws' });
    const swept = await f.service.sweepDue(NOW);

    expect(swept.deferred).toBe(1);
    expect(f.defer).toHaveBeenCalledWith('bad', NOW);
  });

  it('carries on with the rest of the page', async () => {
    const f = fixture([['bad', 'fine'], []], { bad: 'throws' });
    const swept = await f.service.sweepDue(NOW);

    expect(swept.deferred).toBe(1);
    expect(swept.closed).toBe(1);
    expect(f.evaluate).toHaveBeenCalledTimes(2);
  });

  it('does not spin on a page that keeps coming back', async () => {
    const f = fixture([['bad'], ['bad'], ['bad'], ['bad'], ['bad']], {
      bad: 'throws',
    });
    const swept = await f.service.sweepDue(NOW);

    expect(swept.examined).toBe(1);
    expect(f.evaluate).toHaveBeenCalledTimes(1);
  });

  it('survives a deferral that throws as well', async () => {
    const f = fixture([['bad'], []], { bad: 'throws' });
    (f.defer as jest.Mock).mockRejectedValueOnce(new Error('database is gone'));

    await expect(f.service.sweepDue(NOW)).resolves.toMatchObject({
      deferred: 1,
    });
  });

  it('says nothing about a row that was deleted under it', async () => {
    const f = fixture([['gone'], []], { gone: 'not_found' });
    const swept = await f.service.sweepDue(NOW);

    expect(swept).toMatchObject({ examined: 1, closed: 0, deferred: 0 });
    expect((f.service as any).logger.warn).not.toHaveBeenCalled();
  });

  it('says so about terms it cannot read', async () => {
    const f = fixture([['corrupt'], []], { corrupt: 'invalid_terms' });
    await f.service.sweepDue(NOW);

    expect((f.service as any).logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('invalid_terms'),
    );

    expect(f.defer).not.toHaveBeenCalled();
  });
});

describe('the budgets, which are backstops', () => {
  it('stops at the row budget', async () => {
    const f = fixture([['a', 'b', 'c', 'd'], []]);
    const swept = await f.service.sweepDue(NOW, { rows: 2 });

    expect(swept.examined).toBe(2);
    expect(f.evaluate).toHaveBeenCalledTimes(2);
  });

  it('stops when it runs out of time', async () => {
    const f = fixture([['a', 'b', 'c'], []]);
    (f.evaluate as jest.Mock).mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return {
        ok: true as const,
        terms: {},
        problems: [],
        reconciled: {
          record: [],
          resolution: 'pending',
          nextEvaluationAt: null,
          candidates: [],
          conditions: [],
        },
      };
    });

    const swept = await f.service.sweepDue(NOW, { ms: 25 });

    expect(swept.examined).toBeLessThan(3);
  });

  it('leaves the remainder for the next tick rather than dropping it', async () => {
    const f = fixture([['a', 'b', 'c'], ['c'], []]);
    const first = await f.service.sweepDue(NOW, { rows: 2 });
    expect(first.examined).toBe(2);

    const second = await f.service.sweepDue(NOW);
    expect(second.examined).toBe(1);
  });
});

describe('asking when she wakes', () => {
  function sweeping(rows: { id: string; pair: string }[]) {
    const wakesAt = jest.fn(async () => new Date('2026-06-17T12:00:00Z'));
    const asked: string[] = [];

    const evaluate = jest.fn(
      async (
        id: string,
        _now: Date,
        options?: {
          wakesAt?: (u: string, c: string) => Promise<Date | null>;
        },
      ) => {
        const row = rows.find((one) => one.id === id)!;
        const got = await options?.wakesAt?.(row.pair, 'companion');
        asked.push(`${row.pair}:${got ? 'answered' : 'none'}`);
        return {
          ok: true as const,
          terms: {},
          problems: [],
          reconciled: {
            record: [{ kind: 'window_closed' }],
            resolution: 'pending',
            nextEvaluationAt: null,
            candidates: [],
            conditions: [],
          },
        };
      },
    );

    const pages = [rows.map((one) => one.id)];
    const service: any = Object.create(ExpectationsService.prototype);
    service.repository = {
      due: jest.fn(async () => pages.shift() ?? []),
      evaluate,
      defer: jest.fn(async () => undefined),
    };
    service.logger = new Logger('test');
    service.schedule = { wakesAt };
    jest.spyOn(service.logger, 'warn').mockImplementation(() => undefined);
    jest.spyOn(service.logger, 'error').mockImplementation(() => undefined);

    return { service: service as ExpectationsService, wakesAt, asked };
  }

  it('asks once for a pair with several due rows', async () => {
    const f = sweeping([
      { id: 'a', pair: 'one' },
      { id: 'b', pair: 'one' },
      { id: 'c', pair: 'one' },
    ]);

    await f.service.sweepDue(NOW);

    expect(f.wakesAt).toHaveBeenCalledTimes(1);

    expect(f.asked).toEqual(['one:answered', 'one:answered', 'one:answered']);
  });

  it('asks once for each distinct pair', async () => {
    const f = sweeping([
      { id: 'a', pair: 'one' },
      { id: 'b', pair: 'two' },
      { id: 'c', pair: 'one' },
      { id: 'd', pair: 'two' },
    ]);

    await f.service.sweepDue(NOW);

    expect(f.wakesAt).toHaveBeenCalledTimes(2);
  });

  it('does not retry a pair whose schedule could not be read', async () => {
    const f = sweeping([
      { id: 'a', pair: 'one' },
      { id: 'b', pair: 'one' },
    ]);
    f.wakesAt.mockRejectedValue(new Error('no schedule'));

    await f.service.sweepDue(NOW);

    expect(f.wakesAt).toHaveBeenCalledTimes(1);
  });

  it('passes no question when there is nothing to ask', async () => {
    const f = sweeping([{ id: 'a', pair: 'one' }]);
    (f.service as unknown as { schedule?: unknown }).schedule = undefined;

    await f.service.sweepDue(NOW);

    expect(f.wakesAt).not.toHaveBeenCalled();
    expect(f.asked).toEqual(['one:none']);
  });
});
