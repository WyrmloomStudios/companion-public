import 'dotenv/config';
import { desc, eq, isNotNull } from 'drizzle-orm';

import { db } from '../db';
import { companionImages, companions, photoFeedback } from '../db/schema';

type Seen = {
  faceWhole: boolean | null;
  cameraLow: boolean;
  lowerBodyDressed: boolean | null;
  upperBodyDressed: boolean | null;
  seeThrough: boolean;
};

const OBSERVED: [string, (s: Seen) => boolean][] = [
  ['face cut', (s) => s.faceWhole === false],
  ['no face', (s) => s.faceWhole === null],
  ['camera low', (s) => s.cameraLow],
  ['nothing below waist', (s) => s.lowerBodyDressed === false],
  ['nothing above waist', (s) => s.upperBodyDressed === false],
  ['see-through', (s) => s.seeThrough],
];

function seenOf(looked: unknown): Seen | null {
  const seen = (looked as { seen?: Seen } | null)?.seen;
  return seen && typeof seen === 'object' ? seen : null;
}

function rates(seens: Seen[]): string {
  if (!seens.length) return 'no photographs the check looked at';
  return OBSERVED.map(([name, test]) => {
    const n = seens.filter(test).length;
    return `${name} ${n}/${seens.length}`;
  }).join(', ');
}

async function main() {
  const listing = Number(process.argv[2] ?? 20);

  const remarks = await db
    .select({
      kind: photoFeedback.kind,
      said: photoFeedback.said,
      at: photoFeedback.createdAt,
      imageId: photoFeedback.imageId,
      description: companionImages.description,
      looked: companionImages.looked,
      companion: companions.name,
    })
    .from(photoFeedback)
    .innerJoin(companionImages, eq(companionImages.id, photoFeedback.imageId))
    .innerJoin(companions, eq(companions.id, photoFeedback.companionId))
    .orderBy(desc(photoFeedback.createdAt));

  const lookedAt = await db
    .select({
      id: companionImages.id,
      looked: companionImages.looked,
      groupId: companionImages.groupId,
    })
    .from(companionImages)
    .where(isNotNull(companionImages.looked));

  console.log('');
  console.log(
    `${remarks.length} remarks on ${new Set(remarks.map((r) => r.imageId)).size} photographs; ` +
      `${lookedAt.length} photographs the vision check looked at`,
  );

  const byKind = new Map<string, typeof remarks>();
  for (const r of remarks)
    byKind.set(r.kind, [...(byKind.get(r.kind) ?? []), r]);

  console.log('');
  console.log('BY KIND, and what the check saw in those photographs');
  for (const [kind, rows] of [...byKind].sort(
    (a, b) => b[1].length - a[1].length,
  )) {
    const once = new Map(rows.map((r) => [r.imageId, r.looked]));
    const seens = [...once.values()].map(seenOf).filter((s): s is Seen => !!s);
    console.log(
      `  ${kind.padEnd(12)} ${String(rows.length).padStart(3)}  ${rates(seens)}`,
    );
  }

  const remarked = new Set(remarks.map((r) => r.imageId));

  const quiet = lookedAt
    .filter((row) => !row.groupId && !remarked.has(row.id))
    .map((row) => seenOf(row.looked))
    .filter((s): s is Seen => !!s);
  console.log('');
  console.log(
    `  ${'no remark'.padEnd(12)} ${String(quiet.length).padStart(3)}  ${rates(quiet)}  (not group photos; includes any never sent)`,
  );

  console.log('');
  console.log(`THE LAST ${Math.min(listing, remarks.length)}`);
  for (const r of remarks.slice(0, listing)) {
    const seen = seenOf(r.looked);
    const saw = seen
      ? OBSERVED.filter(([, test]) => test(seen))
          .map(([name]) => name)
          .join(', ') || 'nothing of note'
      : 'not looked at';
    console.log(
      `  ${r.at.toISOString().slice(0, 16)} ${r.companion.padEnd(8)} "${r.description}" ${r.kind}: "${r.said}" [saw: ${saw}]`,
    );
  }
  process.exit(0);
}

void main();
