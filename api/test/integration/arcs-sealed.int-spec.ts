import * as schema from '../../db/schema';
import { ArcProposalGenerator } from '../../src/director/generators/arc-proposal.generator';
import { Harness, harness } from './harness';

let h: Harness;
let arcs: ArcProposalGenerator;

beforeAll(async () => {
  h = await harness();

  arcs = Object.assign(Object.create(ArcProposalGenerator.prototype), {
    db: h.db,
  }) as ArcProposalGenerator;
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  await h.reset();
});

async function arc(title: string, userId: string | null, companionId: string) {
  await h.db.insert(schema.lifeArcs).values({
    companionId,
    userId,
    scope: userId ? 'USER' : 'GLOBAL',
    title,
    description: `${title}, described.`,
    emotionalWeight: 3,
  });
}

describe('whose arcs a companion is shown', () => {
  it("is this user's alone: not another user's, and not one saved with no user", async () => {
    const { userId, companionId } = await h.somebody();
    const [stranger] = await h.db
      .insert(schema.users)
      .values({
        email: `stranger-${Date.now()}@example.test`,
        passwordHash: 'not-a-real-hash',
      })
      .returning({ id: schema.users.id });

    await arc('Ours', userId, companionId);
    await arc('Theirs', stranger.id, companionId);
    await arc('Nobody in particular', null, companionId);

    const shown = await arcs.getActiveArcs(userId, companionId);
    expect(shown.map((a) => a.title)).toEqual(['Ours']);

    const theirs = await arcs.getActiveArcs(stranger.id, companionId);
    expect(theirs.map((a) => a.title)).toEqual(['Theirs']);
  });
});
