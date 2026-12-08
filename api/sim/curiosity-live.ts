import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { and, eq, inArray } from 'drizzle-orm';

import { db } from '../db';
import {
  companionCuriosity,
  companionKnowledge,
  companions,
  companionSearches,
  users,
} from '../db/schema';
import { CuriosityRepository } from '../src/curiosity/curiosity.repository';
import { CuriosityService } from '../src/curiosity/curiosity.service';
import { LifeRepository } from '../src/life/life.repository';
import { renderWondering } from '../src/curiosity/curiosity';
import { ExaService } from '../src/exa/exa.service';
import { KnowledgeRepository } from '../src/knowledge/knowledge.repository';
import { LlmService } from '../src/llm/llm.service';
import { SearchBudgetService } from '../src/search/search-budget.service';

const KEEP = process.argv.includes('--keep');

function llm(): LlmService {
  const env: Record<string, string | undefined> = {
    LLM_BASE_URL: process.env.LLM_BASE_URL,
    LLM_MODEL: process.env.LLM_MODEL,
    LLM_API_KEY: process.env.LLM_API_KEY,
    APPRAISAL_MODEL: process.env.APPRAISAL_MODEL,
    APPRAISAL_BASE_URL: process.env.APPRAISAL_BASE_URL,
    APPRAISAL_API_KEY: process.env.APPRAISAL_API_KEY,
  };

  return new LlmService({
    get: (key: string, fallback?: unknown) => env[key] ?? fallback,
  } as unknown as ConfigService);
}

function config(): ConfigService {
  return {
    get: (key: string) => process.env[key],
  } as unknown as ConfigService;
}

async function main() {
  const [someone] = await db.select().from(users).limit(1);
  const [companion] = await db.select().from(companions).limit(1);

  if (!someone || !companion) {
    console.log('Needs a user and a companion. Run db:seed.');
    return;
  }

  const userId = someone.id;
  const companionId = companion.id;

  const service = new CuriosityService(
    db,
    new CuriosityRepository(db),
    new LifeRepository(db),
    new KnowledgeRepository(db),
    new SearchBudgetService(db, config()),
    new ExaService(config()),
    llm(),
  );

  console.log('');
  console.log(`Pair: ${companion.name} / ${someone.id.slice(0, 8)}`);
  console.log('');

  console.log('--- tick one: finding something to wonder about ---');
  await service.tick(userId, companionId);

  const wondering = await service.forPrompt(userId, companionId);

  if (!wondering) {
    console.log('');
    console.log(
      'They are not wondering anything. That is a real outcome: with',
    );
    console.log('no interests, no life facts and no concerns there is nothing');
    console.log('to build a question out of, and inventing one would be the');
    console.log('RSS-feed failure this is meant to avoid.');
    return;
  }

  console.log('');
  console.log(renderWondering(wondering));
  console.log('');

  console.log('--- tick two: going and finding out ---');
  const before = await db
    .select({ id: companionKnowledge.id })
    .from(companionKnowledge)
    .where(
      and(
        eq(companionKnowledge.userId, userId),
        eq(companionKnowledge.companionId, companionId),
      ),
    );

  await service.tick(userId, companionId);

  const after = await db
    .select({
      id: companionKnowledge.id,
      subject: companionKnowledge.subject,
      fact: companionKnowledge.fact,
      source: companionKnowledge.source,
      expiresAt: companionKnowledge.expiresAt,
    })
    .from(companionKnowledge)
    .where(
      and(
        eq(companionKnowledge.userId, userId),
        eq(companionKnowledge.companionId, companionId),
      ),
    );

  const known = new Set(before.map((r) => r.id));
  const fresh = after.filter((r) => !known.has(r.id));

  console.log('');
  if (fresh.length === 0) {
    console.log('Nothing new. Either the ceiling refused it (three a week is');
    console.log('a ceiling, not a quota) or the results did not answer it.');
  } else {
    console.log(`They now know ${fresh.length} thing(s) they did not before:`);
    for (const row of fresh) {
      const until = row.expiresAt
        ? `expires ${row.expiresAt.toISOString().slice(0, 10)}`
        : 'no expiry';
      console.log(`  [${row.subject}] (${row.source}, ${until}) ${row.fact}`);
    }
  }

  const settled = await db
    .select({ state: companionCuriosity.state })
    .from(companionCuriosity)
    .where(
      and(
        eq(companionCuriosity.userId, userId),
        eq(companionCuriosity.companionId, companionId),
      ),
    );

  console.log('');
  console.log(`Question state: ${settled.map((r) => r.state).join(', ')}`);
  console.log('');

  if (KEEP) {
    console.log('Left everything in place.');
    return;
  }

  if (fresh.length) {
    await db.delete(companionKnowledge).where(
      inArray(
        companionKnowledge.id,
        fresh.map((r) => r.id),
      ),
    );
  }

  await db
    .delete(companionCuriosity)
    .where(
      and(
        eq(companionCuriosity.userId, userId),
        eq(companionCuriosity.companionId, companionId),
      ),
    );

  await db
    .delete(companionSearches)
    .where(
      and(
        eq(companionSearches.userId, userId),
        eq(companionSearches.companionId, companionId),
        eq(companionSearches.tool, 'curiosity'),
      ),
    );

  console.log('Cleaned up: the question, the search and what it taught them.');
}

void main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
