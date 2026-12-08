export const RIVAL_FRESH_MS = 24 * 60 * 60 * 1000;

export const RIVAL_CLEARS_MS = 72 * 60 * 60 * 1000;

export function ageRival(
  stored: number | null | undefined,
  elapsedMs: number,
): number | null {
  if (stored === null || stored === undefined) return null;
  const age = stored + Math.max(0, elapsedMs);
  return age > RIVAL_CLEARS_MS ? null : age;
}

export function rivalFresh(age: number | null | undefined): boolean {
  return age !== null && age !== undefined && age <= RIVAL_FRESH_MS;
}

export function nextRivalAge(
  current: number | null,
  rival: boolean,
  reassured: boolean,
): number | null {
  if (reassured) return null;
  if (rival && current === null) return 0;
  return current;
}
