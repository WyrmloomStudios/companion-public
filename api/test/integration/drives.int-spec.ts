import { and, eq } from 'drizzle-orm';

import { companionDrives, emotionalState } from '../../db/schema';
import { SEED_SATISFIED } from '../../src/drives/drive.seed';
import { TurnRead } from '../../src/drives/drives';
import { DrivesRepository } from '../../src/drives/drives.repository';
import { EmotionService } from '../../src/emotion/emotion.service';
import { Harness, harness } from './harness';

let h: Harness;
let repo: DrivesRepository;
let userId: string;
let companionId: string;

const HOUR = 60 * 60 * 1000;

beforeAll(async () => {
  h = await harness();
  repo = new DrivesRepository(h.db);
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  await h.reset();
  ({ userId, companionId } = await h.somebody());
});

const seeds = [
  { kind: 'be_with' as const, strength: 60 },
  { kind: 'be_wanted' as const, strength: 50 },
  { kind: 'have_them' as const, strength: 40 },
];

const quiet: TurnRead = {
  affection: 0,
  hostility: 0,
  bid: 'none',
  uptake: 'answers',
  sinceTheySpokeMs: 2 * HOUR,
  rival: 0,
  closeness: 50,
  space: false,
};

describe('seeding', () => {
  it('writes every kind once, half-fed, and never again', async () => {
    await repo.seed(userId, companionId, seeds);
    await repo.seed(userId, companionId, [
      { kind: 'be_with', strength: 99 },
      { kind: 'be_theirs', strength: 70 },
    ]);
    const drives = await repo.load(userId, companionId);
    expect(drives.map((d) => [d.kind, d.strength, d.satisfied])).toEqual([
      ['be_theirs', 70, SEED_SATISFIED],
      ['be_wanted', 50, SEED_SATISFIED],
      ['be_with', 60, SEED_SATISFIED],
      ['have_them', 40, SEED_SATISFIED],
    ]);
  });
});

describe('feeding', () => {
  it('applies one turn inside the transaction it is given', async () => {
    await repo.seed(userId, companionId, seeds);
    const events = await h.db.transaction((tx) =>
      repo.feed(tx, userId, companionId, { ...quiet, affection: 80 }),
    );
    expect(events).toEqual([
      { kind: 'be_wanted', by: 8 },
      { kind: 'be_with', by: 6 },
      { kind: 'have_them', by: 2.4 },
    ]);
    const drives = await repo.load(userId, companionId);
    const company = drives.find((d) => d.kind === 'be_with')!;
    expect(company.satisfied).toBeCloseTo(56, 0);
    expect(company.fed).toBe(1);
    expect(company.paceMs).toBe(2 * HOUR);
  });

  it('leaves the rows untouched when the transaction fails', async () => {
    await repo.seed(userId, companionId, seeds);
    await expect(
      h.db.transaction(async (tx) => {
        await repo.feed(tx, userId, companionId, { ...quiet, affection: 80 });
        throw new Error('the mood write failed');
      }),
    ).rejects.toThrow('the mood write failed');
    const [row] = await h.db
      .select()
      .from(companionDrives)
      .where(
        and(
          eq(companionDrives.userId, userId),
          eq(companionDrives.kind, 'be_with'),
        ),
      );
    expect(row.satisfied).toBe(SEED_SATISFIED);
    expect(row.fed).toBe(0);
    expect(row.paceMs).toBeNull();
  });

  it('feeds nothing for a pair that was never seeded', async () => {
    expect(await repo.feed(h.db, userId, companionId, quiet)).toEqual([]);
  });
});

describe('what an ache does to the mood, through the real clock', () => {
  function service(): EmotionService {
    const stub = {} as never;
    return new EmotionService(
      h.db,
      stub,
      stub,
      stub,
      { markFelt: () => Promise.resolve() } as never,
      { markFelt: () => Promise.resolve() } as never,
      repo,
    );
  }

  it('lets longing lower where valence comes to rest, by the real rows', async () => {
    const emotion = service();
    const internals = emotion as unknown as {
      loadOrInitRow(u: string, c: string): Promise<{ id: string }>;
    };
    const row = await internals.loadOrInitRow(userId, companionId);
    const DAY = 24 * HOUR;

    await h.db
      .update(emotionalState)
      .set({ valence: 50, updatedAt: new Date(Date.now() - 2 * DAY) })
      .where(eq(emotionalState.id, row.id));

    await repo.seed(userId, companionId, [{ kind: 'be_with', strength: 60 }]);
    await h.db
      .update(companionDrives)
      .set({ satisfied: 0, satisfiedAt: new Date(Date.now() - 2 * DAY) })
      .where(eq(companionDrives.userId, userId));

    const { valence } = await emotion.settledState(userId, companionId);
    expect(valence).toBeLessThan(48);
    expect(valence).toBeGreaterThan(47);

    const again = await emotion.settledState(userId, companionId);
    expect(again.valence).toBeCloseTo(valence, 1);
  });
});
