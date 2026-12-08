import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { and, eq, inArray } from 'drizzle-orm';

import { db } from '../db';
import { companions, companionSearches, users } from '../db/schema';
import { DEFAULT_CEILINGS } from '../src/search/search-budget';
import { SearchBudgetService } from '../src/search/search-budget.service';

const KEEP = process.argv.includes('--keep');

const ASKED_CEILING = 6;

function budget(): SearchBudgetService {
  const env: Record<string, string> = {
    SEARCH_MOST_ASKED_PER_DAY: String(ASKED_CEILING),
    SEARCH_MOST_CURIOUS_PER_WEEK: '2',
  };

  const config = {
    get: (key: string) => env[key],
  } as unknown as ConfigService;

  return new SearchBudgetService(db, config);
}

async function main() {
  const [someone] = await db.select().from(users).limit(1);
  const [companion] = await db.select().from(companions).limit(1);

  if (!someone || !companion) {
    console.log('Needs at least one user and one companion. Run db:seed.');
    return;
  }

  const userId = someone.id;
  const companionId = companion.id;

  const before = await db
    .select({ id: companionSearches.id })
    .from(companionSearches)
    .where(
      and(
        eq(companionSearches.userId, userId),
        eq(companionSearches.companionId, companionId),
      ),
    );

  if (before.length > 0) {
    console.log(
      `This pair already has ${before.length} search row(s); the counts below ` +
        `would be off. Clear them or use a fresh pair.`,
    );
    return;
  }

  const service = budget();
  const written: string[] = [];
  let failures = 0;

  const ask = (query: string, kind: 'asked' | 'curious' = 'asked') =>
    service.reserve({ userId, companionId, kind, tool: 'sim', query });

  console.log('');
  console.log(
    `Ceilings for this run: asked ${ASKED_CEILING}/day, curious 2/week`,
  );
  console.log('');

  console.log('Sequential, up to the ceiling:');
  for (let i = 1; i <= ASKED_CEILING + 2; i += 1) {
    const id = await ask(`sequential ${i}`);
    if (id) written.push(id);
    const verdict = id ? 'allowed' : 'REFUSED';
    console.log(`  ${String(i).padStart(2)}  ${verdict}`);
  }

  const allowedSequentially = written.length;
  if (allowedSequentially !== ASKED_CEILING) {
    failures += 1;
    console.log(
      `  !! allowed ${allowedSequentially}, expected exactly ${ASKED_CEILING}`,
    );
  }
  console.log('');

  console.log('A different kind is counted separately:');
  const curious = await ask('curious while asked is spent', 'curious');
  if (curious) written.push(curious);
  console.log(`  curious  ${curious ? 'allowed' : 'REFUSED'}`);
  if (!curious) {
    failures += 1;
    console.log('  !! a spent `asked` allowance must not spend `curious` too');
  }
  console.log('');

  await db
    .delete(companionSearches)
    .where(inArray(companionSearches.id, written));
  written.length = 0;

  const atOnce = ASKED_CEILING * 3;
  console.log(`Concurrent: ${atOnce} reservations fired together`);

  const raced = await Promise.all(
    Array.from({ length: atOnce }, (_, i) => ask(`concurrent ${i}`)),
  );

  const won = raced.filter((id): id is string => id !== null);
  written.push(...won);

  console.log(`  allowed: ${won.length}`);
  console.log(`  refused: ${raced.length - won.length}`);

  if (won.length !== ASKED_CEILING) {
    failures += 1;
    console.log(
      `  !! allowed ${won.length}, expected exactly ${ASKED_CEILING}. ` +
        `The per-pair lock is not holding.`,
    );
  } else {
    console.log(`  exactly the ceiling. The lock held.`);
  }
  console.log('');

  const [oneOfThem] = won;
  if (oneOfThem) {
    await service.settle(oneOfThem, 'done', 5);

    const [row] = await db
      .select()
      .from(companionSearches)
      .where(eq(companionSearches.id, oneOfThem));

    console.log('Settling:');
    console.log(`  outcome: ${row?.outcome}  results: ${row?.results}`);

    const stillFull = await ask('after settling');
    if (stillFull) {
      written.push(stillFull);
      failures += 1;
      console.log('  !! a settled search stopped counting against the ceiling');
    } else {
      console.log('  still refused, which is right: settling is not a refund');
    }
  }

  console.log('');
  console.log(failures === 0 ? 'All checks passed.' : `${failures} FAILED.`);
  console.log('');

  if (KEEP) {
    console.log(`Left ${written.length} row(s) in companion_searches.`);
    return;
  }

  await db
    .delete(companionSearches)
    .where(inArray(companionSearches.id, written));
  console.log(`Cleaned up ${written.length} row(s).`);
}

void main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);

void DEFAULT_CEILINGS;
