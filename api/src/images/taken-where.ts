import { WhereSheIs } from './plausible-photo';
import { Taken } from './taken';

export interface PastSources {
  lifeAt(userId: string, companionId: string, at: Date): Promise<string[]>;

  eventsAt(userId: string, companionId: string, at: Date): Promise<string[]>;
  doingAt(
    userId: string,
    companionId: string,
    at: Date,
  ): Promise<string | null>;
  tripsTouching(
    userId: string,
    companionId: string,
    from: Date,
    to: Date,
  ): Promise<{ place: string }[]>;
}

const TRIPS_BACK = 365 * 24 * 60 * 60 * 1000;

export async function whereSheWas(
  sources: PastSources,
  pair: { userId: string; companionId: string },
  taken: Taken,
  now: Date = new Date(),
): Promise<WhereSheIs> {
  const { userId, companionId } = pair;
  const day = taken.reach === 'day';
  const quietly = <T>(read: () => Promise<T>, nothing: T) =>
    read().catch(() => nothing);

  const [life, events, doing, trips] = await Promise.all([
    quietly(() => sources.lifeAt(userId, companionId, taken.at), []),
    day
      ? quietly(() => sources.eventsAt(userId, companionId, taken.at), [])
      : Promise.resolve([] as string[]),
    day
      ? quietly(() => sources.doingAt(userId, companionId, taken.at), null)
      : Promise.resolve(null),
    quietly(
      () =>
        sources.tripsTouching(
          userId,
          companionId,

          day ? taken.dayStart : new Date(now.getTime() - TRIPS_BACK),
          day ? new Date(Math.min(taken.dayEnd.getTime(), now.getTime())) : now,
        ),
      [] as { place: string }[],
    ),
  ]);

  return {
    now: doing,
    doing: [...events, ...trips.map((trip) => `a trip to ${trip.place}`)],
    life,
  };
}
