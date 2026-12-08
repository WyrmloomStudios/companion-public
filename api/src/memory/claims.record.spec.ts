import { PgDialect } from 'drizzle-orm/pg-core';

import { ClaimsRepository, standingWhere } from './claims.repository';
import { ExtractedClaim } from './memory.service';

interface Recorded {
  deleted: number;
  retired: string[][];
  inserted: { subject: string; claim: string }[];
  warnings: string[];

  locks: string[];
}

function repositoryWith(existingRows: number) {
  const recorded: Recorded = {
    deleted: existingRows,
    retired: [],
    inserted: [],
    warnings: [],
    locks: [],
  };

  const tx = {
    execute: (query: unknown) => {
      recorded.locks.push(new PgDialect().sqlToQuery(query as never).sql);
      return Promise.resolve([]);
    },
    select: () => ({
      from: () => ({
        where: () =>
          Promise.resolve(
            Array.from({ length: existingRows }, (_, i) => ({ id: `old${i}` })),
          ),
      }),
    }),
    delete: () => ({
      where: () => ({
        returning: () =>
          Promise.resolve(
            Array.from({ length: existingRows }, (_, i) => ({ id: `old${i}` })),
          ),
      }),
    }),
    update: () => ({
      set: () => ({
        where: (condition: unknown) => {
          recorded.retired.push(idsIn(condition));
          return Promise.resolve();
        },
      }),
    }),
    insert: () => ({
      values: (rows: { subject: string; claim: string }[]) => {
        recorded.inserted = rows;
        return Promise.resolve();
      },
    }),
  };

  const db = {
    transaction: (fn: (t: typeof tx) => Promise<void>) => fn(tx),
  };

  const repo = new ClaimsRepository(db as never);

  (repo as unknown as { logger: { warn: (m: string) => void } }).logger = {
    warn: (m: string) => recorded.warnings.push(m),
  };

  return { repo, recorded };
}

function idsIn(condition: unknown): string[] {
  const found: string[] = [];
  const seen = new WeakSet<object>();

  const walk = (node: unknown) => {
    if (typeof node === 'string') {
      if (node.startsWith('known')) found.push(node);
      return;
    }
    if (!node || typeof node !== 'object') return;
    if (seen.has(node)) return;
    seen.add(node);

    if (Array.isArray(node)) node.forEach(walk);
    else Object.values(node as Record<string, unknown>).forEach(walk);
  };

  walk(condition);
  return found;
}

const claim = (
  subject: string,
  verdict: ExtractedClaim['verdict'],
  correctsIndex?: number,
): ExtractedClaim => ({
  subject,
  claim: `You have a ${subject}.`,
  verdict,
  correctsIndex,
});

describe('recording one batch of claims', () => {
  const run = (
    repo: ClaimsRepository,
    claims: ExtractedClaim[],
    known: { id: string }[] = [],
  ) => repo.record('u1', 'c1', 'conv1', 'batch1', claims, known);

  it('stores what is new and drops what is already known', async () => {
    const { repo, recorded } = repositoryWith(0);

    await run(repo, [claim('brother', 'new'), claim('cat', 'same')]);

    expect(recorded.inserted).toHaveLength(1);
    expect(recorded.inserted[0].subject).toBe('brother');
  });

  it('retires exactly the row a correction points at', async () => {
    const { repo, recorded } = repositoryWith(0);

    await run(
      repo,
      [claim('siblings', 'corrects', 2)],
      [{ id: 'known0' }, { id: 'known1' }, { id: 'known2' }],
    );

    expect(recorded.retired).toEqual([['known1']]);
    expect(recorded.inserted).toHaveLength(1);
  });

  it('ignores a correction pointing at nothing', async () => {
    const { repo, recorded } = repositoryWith(0);

    await run(repo, [claim('siblings', 'corrects', 9)], [{ id: 'known0' }]);

    expect(recorded.retired).toEqual([]);
    expect(recorded.inserted).toHaveLength(1);
  });

  it('keeps what a batch held when a re-extraction has nothing to write', async () => {
    const { repo, recorded } = repositoryWith(3);

    await run(repo, [claim('brother', 'same'), claim('job', 'same')]);

    expect(recorded.inserted).toHaveLength(0);
    expect(recorded.warnings).toHaveLength(1);
    expect(recorded.warnings[0]).toContain('Keeping what it held');
    expect(recorded.warnings[0]).toContain('would remove 3 claim(s)');
  });

  it('takes the batch lock before it writes', async () => {
    const { repo, recorded } = repositoryWith(0);

    await run(repo, [claim('brother', 'new')]);

    expect(recorded.locks).toHaveLength(1);
    expect(recorded.locks[0]).toContain('pg_advisory_xact_lock');
  });

  it('stays quiet when a batch had nothing to lose', async () => {
    const { repo, recorded } = repositoryWith(0);

    await run(repo, [claim('brother', 'same')]);

    expect(recorded.inserted).toHaveLength(0);
    expect(recorded.warnings).toEqual([]);
  });
});

describe('which rows the extractor is allowed to see', () => {
  const dialect = new PgDialect();
  const sqlFor = (exceptBatchId?: string) =>
    dialect.sqlToQuery(standingWhere('u1', 'c1', exceptBatchId)!);

  it('shows the prompt everything that stands', () => {
    const { sql, params } = sqlFor();

    expect(sql).not.toContain('batch_id');
    expect(params).toEqual(['u1', 'c1']);
  });

  it('hides a batch from itself', () => {
    const { sql, params } = sqlFor('batch-7');

    expect(sql).toContain('"companion_claims"."batch_id" <> $3');
    expect(params).toEqual(['u1', 'c1', 'batch-7']);
  });

  it('keeps rows that predate the batch column', () => {
    expect(sqlFor('batch-7').sql).toContain(
      '("companion_claims"."batch_id" is null or',
    );
  });

  it('never hides a superseded row from either reading', () => {
    for (const { sql } of [sqlFor(), sqlFor('batch-7')]) {
      expect(sql).toContain('"companion_claims"."superseded_at" is null');
    }
  });
});

describe('standing claims that are views rather than facts', () => {
  const reader = (rows: { id: string; subject: string; claim: string }[]) => {
    const warnings: string[] = [];
    const db = {
      select: () => ({
        from: () => ({
          where: () => ({ orderBy: () => Promise.resolve(rows) }),
        }),
      }),
    };
    const repo = new ClaimsRepository(db as never);
    (repo as unknown as { logger: { warn: (m: string) => void } }).logger = {
      warn: (m: string) => warnings.push(m),
    };

    return { repo, warnings };
  };

  const row = (id: string, claim: string) => ({ id, subject: 's', claim });

  it('hides a view from the prompt and keeps the facts', async () => {
    const { repo } = reader([
      row('1', 'You have a sister called Ruth.'),
      row('2', 'You prefer Manhattan.'),
      row('3', 'You live in Leeds.'),
    ]);

    const standing = await repo.forPrompt('u1', 'c1');

    expect(standing.map((r) => r.id)).toEqual(['1', '3']);
  });

  it('hides it from the extractor too, so both lists agree', async () => {
    const { repo } = reader([
      row('1', 'You prefer Manhattan.'),
      row('2', 'You have a dog called Milo.'),
    ]);

    expect((await repo.knownFor('u1', 'c1', 'b1')).map((r) => r.id)).toEqual([
      '2',
    ]);
  });

  it('says how many it hid, so a cleanup can be decided on numbers', async () => {
    const { repo, warnings } = reader([
      row('1', 'You prefer Manhattan.'),
      row('2', 'You think the council is useless.'),
      row('3', 'You work nights.'),
    ]);

    await repo.forPrompt('u1', 'c1');

    expect(warnings.join(' ')).toMatch(/2 of 3 standing claims/);
    expect(warnings.join(' ')).toMatch(/still in the table/);
  });

  it('filters before the cap, so views cannot crowd out facts', async () => {
    const views = Array.from({ length: 30 }, (_, i) =>
      row(`v${i}`, `You prefer option ${i}.`),
    );
    const { repo } = reader([...views, row('fact', 'You work nights.')]);

    const standing = await repo.forPrompt('u1', 'c1');

    expect(standing).toHaveLength(1);
    expect(standing[0].id).toBe('fact');
  });

  it('stays quiet when every row is a fact', async () => {
    const { repo, warnings } = reader([row('1', 'You work nights.')]);

    await repo.forPrompt('u1', 'c1');

    expect(warnings).toEqual([]);
  });
});
