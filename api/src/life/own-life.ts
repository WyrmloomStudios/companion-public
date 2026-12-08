import { and, eq, inArray } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import { companionLifeChanges, lifeArcs } from '../../db/schema';
import { currentAt, Life, LifeFact } from './life';

const OWN_SOURCES = new Set(['seed', 'filled', 'event']);

export async function ownFacts(
  db: NodePgDatabase<typeof schema>,
  userId: string,
  companionId: string,
  life: Life,
  now: Date,
): Promise<LifeFact[]> {
  const current = currentAt(life, now);
  const started = [
    ...new Set(current.flatMap((f) => (f.startedBy ? [f.startedBy] : []))),
  ];
  if (!started.length) return [];
  const changes = await db
    .select({
      id: companionLifeChanges.id,
      source: companionLifeChanges.source,
      sourceId: companionLifeChanges.sourceId,
    })
    .from(companionLifeChanges)
    .where(
      and(
        eq(companionLifeChanges.userId, userId),
        eq(companionLifeChanges.companionId, companionId),
        inArray(companionLifeChanges.id, started),
      ),
    );
  const arcIds = changes.flatMap((c) =>
    c.source === 'arc' && c.sourceId ? [c.sourceId] : [],
  );
  const lifeArcIds = new Set(
    arcIds.length
      ? (
          await db
            .select({ id: lifeArcs.id })
            .from(lifeArcs)
            .where(
              and(inArray(lifeArcs.id, arcIds), eq(lifeArcs.origin, 'life')),
            )
        ).map((r) => r.id)
      : [],
  );
  const own = new Set(
    changes
      .filter(
        (c) =>
          OWN_SOURCES.has(c.source) ||
          (c.source === 'arc' &&
            c.sourceId !== null &&
            lifeArcIds.has(c.sourceId)),
      )
      .map((c) => c.id),
  );
  return current.filter((f) => f.startedBy && own.has(f.startedBy));
}
