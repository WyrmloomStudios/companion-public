import { eq } from 'drizzle-orm';

import * as schema from '../../db/schema';
import { keepTimezone } from '../../src/auth/clock';
import { Harness, harness } from './harness';

let h: Harness;

beforeAll(async () => {
  h = await harness();
});

afterAll(async () => {
  await h.close();
});

beforeEach(async () => {
  await h.reset();
});

async function zoneOf(userId: string): Promise<string> {
  const [row] = await h.db
    .select({ timezone: schema.users.timezone })
    .from(schema.users)
    .where(eq(schema.users.id, userId));
  return row.timezone;
}

describe("the account's clock", () => {
  it('follows the browser, and only this account', async () => {
    const { userId } = await h.somebody();
    const other = await h.somebody();

    expect(await zoneOf(userId)).toBe('UTC');

    await keepTimezone(h.db, userId, 'America/Chicago');
    expect(await zoneOf(userId)).toBe('America/Chicago');
    expect(await zoneOf(other.userId)).toBe('UTC');

    await keepTimezone(h.db, userId, 'America/Chicago');
    expect(await zoneOf(userId)).toBe('America/Chicago');
    await keepTimezone(h.db, userId, 'Europe/Lisbon');
    expect(await zoneOf(userId)).toBe('Europe/Lisbon');
  });
});
