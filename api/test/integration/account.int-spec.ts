import { count, eq } from 'drizzle-orm';

import * as schema from '../../db/schema';
import { AccountRepository } from '../../src/account/account.repository';
import { DrivesRepository } from '../../src/drives/drives.repository';
import { Harness, harness } from './harness';

let h: Harness;
let repo: AccountRepository;

beforeAll(async () => {
  h = await harness();
  repo = new AccountRepository(h.db);
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  await h.reset();
});

async function rowsFor(
  table: typeof schema.conversations | typeof schema.companionDrives,
  userId: string,
): Promise<number> {
  const [row] = await h.db
    .select({ n: count() })
    .from(table)
    .where(eq(table.userId, userId));
  return Number(row.n);
}

describe('an account in the database', () => {
  it('names every companion the user has anything with, talked to or not', async () => {
    const { userId, companionId } = await h.somebody();
    const other = await h.somebody();
    await h.db.insert(schema.conversations).values({ userId, companionId });

    await new DrivesRepository(h.db).seed(userId, other.companionId, [
      { kind: 'be_with', strength: 60 },
    ]);

    expect(await repo.companionsOf(userId)).toEqual(
      [companionId, other.companionId].sort(),
    );
    expect(await repo.companionsOf(other.userId)).toEqual([]);
  });

  it('takes everything of theirs with the row, and nothing of anybody else', async () => {
    const { userId, companionId } = await h.somebody();
    const other = await h.somebody();
    const [companion] = await h.db
      .select({ worldId: schema.companions.worldId })
      .from(schema.companions)
      .where(eq(schema.companions.id, companionId));

    await h.db.insert(schema.conversations).values({ userId, companionId });
    await new DrivesRepository(h.db).seed(userId, companionId, [
      { kind: 'be_with', strength: 60 },
    ]);
    await h.db
      .insert(schema.userWorldStates)
      .values({ userId, worldId: companion.worldId as string });
    await h.db
      .insert(schema.conversations)
      .values({ userId: other.userId, companionId: other.companionId });

    expect(await repo.passwordHashOf(userId)).toBe('not-a-real-hash');

    expect(await repo.deleteUser(userId)).toBe(true);

    expect(await rowsFor(schema.conversations, userId)).toBe(0);
    expect(await rowsFor(schema.companionDrives, userId)).toBe(0);
    const [worlds] = await h.db
      .select({ n: count() })
      .from(schema.userWorldStates)
      .where(eq(schema.userWorldStates.userId, userId));
    expect(Number(worlds.n)).toBe(0);
    expect(await repo.passwordHashOf(userId)).toBeNull();

    expect(await rowsFor(schema.conversations, other.userId)).toBe(1);

    expect(await repo.deleteUser(userId)).toBe(false);
  });
});
