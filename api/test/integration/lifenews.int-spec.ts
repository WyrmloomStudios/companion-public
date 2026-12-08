import * as schema from '../../db/schema';
import {
  companionInitiations,
  companionLife,
  companionLifeChanges,
  conversations,
} from '../../db/schema';
import { untoldLifeChanges } from '../../src/initiation/life-news';
import { Harness, harness } from './harness';

let h: Harness;
let userId: string;
let companionId: string;

beforeAll(async () => {
  h = await harness();
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  await h.reset();
  const who = await h.somebody();
  userId = who.userId;
  companionId = who.companionId;
  await h.db.insert(conversations).values({ userId, companionId });
});

async function untold(forUser = userId, forCompanion = companionId) {
  return untoldLifeChanges(h.db, forUser, forCompanion).then((rows) =>
    rows.map((row) => row.id),
  );
}

async function change(
  id: string,
  source: 'arc' | 'event' | 'seed' | 'filled',
  hoursAgo = 1,
) {
  await h.db.insert(companionLifeChanges).values({
    id,
    userId,
    companionId,
    at: new Date(Date.now() - hoursAgo * 3_600_000),
    reason: `Something happened (${id}).`,
    source,
    dedupeKey: `test:${id}`,
    basedOnVersion: 0,
  });
}

async function started(changeId: string, subject: string) {
  await h.db.insert(companionLife).values({
    id: `${changeId}-fact`,
    userId,
    companionId,
    kind: 'work',
    subject,
    detail: 'Something she does.',
    startedAt: new Date(),
    startedBy: changeId,
  });
}

async function ended(
  changeId: string,
  subject: string,
  reason: 'ended' | 'corrected',
) {
  await h.db.insert(companionLife).values({
    id: `${changeId}-${reason}`,
    userId,
    companionId,
    kind: 'work',
    subject,
    detail: 'Something she did.',
    startedAt: new Date(Date.now() - 86_400_000),
    endedAt: new Date(),
    endReason: reason,
    endedBy: changeId,
  });
}

describe('which changes are news', () => {
  it('counts a change that started something', async () => {
    await change('c-start', 'arc');
    await started('c-start', 'the new job');

    expect(await untold()).toEqual(['c-start']);
  });

  it('counts a change that ended something that had been true', async () => {
    await change('c-end', 'arc');
    await ended('c-end', 'the gym', 'ended');

    expect(await untold()).toEqual(['c-end']);
  });

  it('does not count a correction', async () => {
    await change('c-fix', 'arc');
    await ended('c-fix', 'the gym that never was', 'corrected');

    expect(await untold()).toEqual([]);
  });

  it('counts a change that corrects and also starts something', async () => {
    await change('c-both', 'arc');
    await ended('c-both', 'the wrong employer', 'corrected');
    await started('c-both', 'the real employer');

    expect(await untold()).toEqual(['c-both']);
  });

  it('does not count a change with no facts behind it', async () => {
    await change('c-empty', 'arc');

    expect(await untold()).toEqual([]);
  });

  it.each(['seed', 'filled'] as const)(
    'does not count a %s change even with a fact',
    async (source) => {
      await change(`c-${source}`, source);
      await started(`c-${source}`, 'something');

      expect(await untold()).toEqual([]);
    },
  );

  it('counts a concern outcome', async () => {
    await change('c-outcome', 'event');
    await started('c-outcome', 'shift lead');

    expect(await untold()).toEqual(['c-outcome']);
  });
});

describe('whether they have already heard', () => {
  beforeEach(async () => {
    await change('c-told', 'arc', 2);
    await started('c-told', 'the new job');
    await change('c-untold', 'arc', 5);
    await started('c-untold', 'the course');
  });

  it('offers both before she has said anything', async () => {
    expect(await untold()).toEqual(['c-told', 'c-untold']);
  });

  it('drops only the one she texted about', async () => {
    await h.db.insert(companionInitiations).values({
      userId,
      companionId,
      reason: 'life_news',
      dedupeKey: 'life:c-told',
    });

    expect(await untold()).toEqual(['c-untold']);
  });

  it('is not confused by another companion having texted about it', async () => {
    const other = await h.somebody();
    await h.db.insert(companionInitiations).values({
      userId,
      companionId: other.companionId,
      reason: 'life_news',
      dedupeKey: 'life:c-untold',
    });

    expect(await untold()).toEqual(['c-told', 'c-untold']);
  });

  it('is not confused by a daily event sharing the ledger', async () => {
    await h.db.insert(companionInitiations).values({
      userId,
      companionId,
      reason: 'daily_event',
      dedupeKey: 'c-told',
    });

    expect(await untold()).toEqual(['c-told', 'c-untold']);
  });
});

describe('whose news it is', () => {
  it("never offers another user's news with the same companion", async () => {
    const [stranger] = await h.db
      .insert(schema.users)
      .values({
        email: `stranger-${Date.now()}@example.test`,
        passwordHash: 'not-a-real-hash',
      })
      .returning({ id: schema.users.id });
    await h.db.insert(companionLifeChanges).values({
      id: 'c-theirs',
      userId: stranger.id,
      companionId,
      at: new Date(),
      reason: 'Something in their life with her.',
      source: 'arc',
      dedupeKey: 'test:c-theirs',
      basedOnVersion: 0,
    });
    await h.db.insert(companionLife).values({
      id: 'c-theirs-ended',
      userId: stranger.id,
      companionId,
      kind: 'work',
      subject: 'their gym',
      detail: 'Something she did.',
      startedAt: new Date(Date.now() - 86_400_000),
      endedAt: new Date(),
      endReason: 'ended',
      endedBy: 'c-theirs',
    });

    expect(await untold()).toEqual([]);

    expect(await untold(stranger.id, companionId)).toEqual(['c-theirs']);
  });

  it("never offers this user's news about another companion", async () => {
    const other = await h.somebody();
    await change('c-mine', 'arc');
    await ended('c-mine', 'the gym', 'ended');

    expect(await untold(userId, other.companionId)).toEqual([]);
  });
});
