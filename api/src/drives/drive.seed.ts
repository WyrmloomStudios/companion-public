import { clamp } from '../emotion/emotion.engine';
import { Temperament } from '../emotion/temperament';
import { DriveKind } from './drives';

export interface SeedInput {
  temperament: Pick<
    Temperament,
    | 'affectionSensitivity'
    | 'empathy'
    | 'threatSensitivity'
    | 'boredomIntolerance'
  >;
}

export const SEED_SATISFIED = 50;

export function seedDrives(
  input: SeedInput,
): { kind: DriveKind; strength: number }[] {
  const t = input.temperament;
  const strength: Record<DriveKind, number> = {
    be_with: 20 + 50 * t.boredomIntolerance + 20 * t.affectionSensitivity,

    be_wanted: 25 + 60 * t.affectionSensitivity,

    have_them: 10 + 50 * t.threatSensitivity + 20 * t.affectionSensitivity,
    be_theirs: 20 + 40 * t.affectionSensitivity + 20 * t.empathy,
  };
  return (Object.keys(strength) as DriveKind[]).map((kind) => ({
    kind,
    strength: Math.round(clamp(strength[kind]) * 10) / 10,
  }));
}
