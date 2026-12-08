import type { Appraisal } from '../appraisal/appraisal.types';
import { ROMANTIC_WANTS_FROM } from '../wants/wants.repository';
import { QUIET_IN_DISTRESS, QUIET_WHEN_ESTRANGED } from './drives.narrate';

export {
  ageRival,
  nextRivalAge,
  RIVAL_CLEARS_MS,
  RIVAL_FRESH_MS,
  rivalFresh,
} from '../emotion/rival-age';

export const RIVAL_SURE = 0.6;

export interface RivalGates {
  closeness: number;

  estrangement: number;

  distress: number;

  observed: boolean;
}

export function rivalWeight(appraisal: Appraisal, gates: RivalGates): number {
  if (!gates.observed) return 0;
  if (appraisal.source !== 'llm') return 0;
  if (appraisal.target !== 'third_party') return 0;
  if (appraisal.about !== 'partner_or_prospect') return 0;
  if (appraisal.leaning !== 'drawn') return 0;
  if (appraisal.register !== 'sincere') return 0;
  if (appraisal.affect?.positive !== 'genuine') return 0;
  const sure = Math.min(appraisal.confidence, appraisal.affect.confidence);
  if (sure < RIVAL_SURE) return 0;
  if (gates.closeness < ROMANTIC_WANTS_FROM) return 0;
  if (gates.estrangement >= QUIET_WHEN_ESTRANGED) return 0;
  if (gates.distress >= QUIET_IN_DISTRESS) return 0;
  return Math.min(1, sure);
}

export function reassuredBy(appraisal: Appraisal): boolean {
  return (
    appraisal.source === 'llm' &&
    appraisal.reassurance === 'addresses_rival' &&
    appraisal.confidence >= RIVAL_SURE
  );
}
