import { EmotionState } from '../emotion/emotion.engine';
import { CompanionFeeling, RelationshipStatus } from './relationship.types';

export function evaluateStatusTransition(
  current: RelationshipStatus,
  state: EmotionState,
): RelationshipStatus | null {
  if (
    state.trustScore < 0.2 &&
    state.frustration > 80 &&
    !['estranged', 'stranger', 'enemies', 'nemesis', 'disliked'].includes(
      current,
    )
  ) {
    return 'estranged';
  }

  if (
    state.trustScore < 0.1 &&
    state.frustration > 90 &&
    ['rival', 'disliked', 'nemesis'].includes(current)
  ) {
    return 'enemies';
  }

  switch (current) {
    case 'stranger':
      if (state.frustration > 70 && state.trustScore < 0.2) {
        return 'disliked';
      }

      if (state.trustScore > 0.3 && state.interactionCount > 5) {
        return 'acquaintance';
      }
      break;

    case 'acquaintance':
      if (state.frustration > 65 && state.trustScore < 0.25) {
        return 'disliked';
      }

      if (state.trustScore > 0.5 && state.familiarity > 0.3) {
        return 'friend';
      }
      break;

    case 'friend':
      if (state.frustration > 65 && state.trustScore < 0.3) {
        return 'disliked';
      }

      if (state.trustScore > 0.7 && state.closeness > 30) {
        return 'close_friend';
      }
      break;

    case 'close_friend':
      if (state.trustScore < 0.35 && state.frustration > 70) {
        return 'complicated';
      }
      break;

    case 'disliked':
      if (
        state.frustration > 75 &&
        state.energy > 70 &&
        state.trustScore < 0.35
      ) {
        return 'rival';
      }

      if (state.trustScore > 0.4 && state.warmth > 50) {
        return 'acquaintance';
      }
      break;

    case 'rival':
      if (
        state.warmth > 60 &&
        state.frustration > 60 &&
        state.trustScore > 0.4
      ) {
        return 'frenemies';
      }

      if (state.trustScore < 0.15 && state.frustration > 85) {
        return 'enemies';
      }

      if (state.closeness > 30 && state.trustScore < 0.2) {
        return 'nemesis';
      }
      break;

    case 'frenemies':
      if (state.warmth > 75 && romanceExpressed(state) > 40) {
        return 'romantic_interest';
      }

      if (
        state.frustration > 80 &&
        state.warmth < 30 &&
        state.trustScore < 0.25
      ) {
        return 'enemies';
      }
      break;

    case 'enemies':
      if (state.closeness > 20 && state.frustration > 85) {
        return 'nemesis';
      }

      if (state.trustScore > 0.5 && state.frustration < 40) {
        return 'rival';
      }
      break;

    case 'nemesis':
      if (romanceExpressed(state) > 50 && state.closeness > 40) {
        return 'obsessed_with';
      }

      if (
        state.trustScore > 0.6 &&
        state.frustration < 30 &&
        state.familiarity > 0.7
      ) {
        return 'rival';
      }
      break;

    case 'obsessed_with':
      if (state.warmth > 70 && state.trustScore > 0.6) {
        return 'romantic_interest';
      }

      if (
        state.frustration > 80 &&
        state.warmth < 20 &&
        state.trustScore < 0.25
      ) {
        return 'enemies';
      }
      break;

    case 'complicated':
      if (state.trustScore > 0.6 && state.frustration < 40) {
        return 'friend';
      }

      if (state.trustScore < 0.25 && state.frustration > 75) {
        return 'estranged';
      }
      break;

    case 'estranged':
      if (state.trustScore > 0.4 && state.familiarity > 0.4) {
        return 'acquaintance';
      }
      break;

    default:
      break;
  }

  return null;
}

export function romanceExpressed(state: EmotionState): number {
  const aimedAtHer = state.trustScore > 0.55 || state.closeness > 20;
  if (!aimedAtHer) return 0;
  const profile = state.userEmotionProfile;
  return Math.max(profile['love'] ?? 0, profile['desire'] ?? 0);
}

export function deriveCompanionFeeling(state: EmotionState): CompanionFeeling {
  const romance = romanceExpressed(state);

  if (state.frustration > 85 && state.trustScore < 0.15) return 'hateful';
  if (state.frustration > 75 && state.trustScore < 0.25) return 'hostile';
  if (state.frustration > 65 && state.trustScore < 0.35) return 'distrustful';
  if (state.frustration > 55 && state.warmth < 40) return 'annoyed';

  if (state.frustration > 50 && state.warmth > 50 && state.trustScore < 0.5)
    return 'conflicted';

  if (romance > 60 && state.closeness > 50 && state.frustration > 40)
    return 'obsessed';

  if (state.warmth > 70 && state.guard > 60) return 'protective';

  if (state.frustration > 40 && state.closeness > 30 && romance > 30)
    return 'jealous';

  if (
    state.closeness > 70 &&
    state.trustScore > 0.8 &&
    state.warmth > 80 &&
    romance > 35
  )
    return 'in_love';

  if (romance > 40 && state.closeness > 50 && state.inhibition < 50)
    return 'romantically_interested';

  if (state.warmth > 65 && state.trustScore > 0.55) return 'interested';

  return 'neutral';
}

export function perceiveUserFeeling(state: EmotionState): string {
  const profile = state.userEmotionProfile;

  const love = profile['love'] ?? 0;
  const admiration = profile['admiration'] ?? 0;
  const desire = profile['desire'] ?? 0;
  const caring = profile['caring'] ?? 0;
  const anger = profile['anger'] ?? 0;
  const disgust = profile['disgust'] ?? 0;
  const annoyance = profile['annoyance'] ?? 0;
  const neutral = profile['neutral'] ?? 0;

  const treatedBadly = state.trustScore < 0.45;

  const treatedWarmly = state.trustScore > 0.55 || state.closeness > 20;

  if (treatedBadly) {
    if (disgust > 50 || anger > 60) return 'hostile';
    if (annoyance > 50 || anger > 40) return 'annoyed';
  }

  if (neutral > 60) return 'neutral';

  if (treatedWarmly) {
    if (love > 50 || desire > 50) return 'romantically_interested';
    if (admiration > 40 || caring > 40) return 'interested';
    if (love > 25 || admiration > 25) return 'interested';
  }

  return 'neutral';
}
