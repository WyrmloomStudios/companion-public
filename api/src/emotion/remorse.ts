export const HURT_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

export const HURT_FRESH_MS = 24 * 60 * 60 * 1000;

const SURE = 0.5;

export function owning(reproach: number): number {
  return Math.max(0, Math.min(1, reproach / SURE));
}

export function ageHurt(
  stored: number | null | undefined,
  elapsedMs: number,
): number | null {
  if (stored === null || stored === undefined) return null;
  const age = stored + Math.max(0, elapsedMs);
  return age > HURT_RETENTION_MS ? null : age;
}

export function nextHurtAge(
  current: number | null,
  reproach: number,
  repair: 'none' | 'hurt' | 'accepted' | undefined,
  confidence: number,
): number | null {
  if (reproach >= SURE) return 0;
  if (repair === 'accepted' && confidence >= SURE && current !== null)
    return null;
  return current;
}

export function repairInProgress(hurtAge: number | null | undefined): boolean {
  return hurtAge !== null && hurtAge !== undefined && hurtAge <= HURT_FRESH_MS;
}

const MAKING_UP: readonly RegExp[] = [
  /\b(?:it'?s|its|it is) (?:all )?(?:ok|okay|fine|alright|all right|good)\b/,
  /\bi forgive you\b/,
  /\bforgiven\b/,
  /\b(?:apology accepted|i accept your apology)\b/,

  /\bwe(?:'re| are) (?:good|okay|ok|fine|cool|all good)\b/,
  /^\W*were (?:good|okay|ok|fine|cool|all good)\W*$/,

  /\bthank(?:s| you) for (?:saying (?:that|it|sorry)|apologi[sz]ing|reaching out|the apology|that(?=\W*$|[.!,]))/,
  /\bi appreciate (?:that|it|you saying)(?=\W*$|[.!,]| (?:a lot|so much))/,
  /\b(?:no worries|don'?t worry(?: about it)?|water under the bridge|all good)\b/,

  /^\W*(?:ok(?:ay)?|k|yeah|yes)?\W*thank(?:s| you)(?: so much)?\W*$/,
];

export function soundsLikeMakingUp(text: string): boolean {
  const t = text.toLowerCase().replace(/[‘’ʼ]/g, "'");
  return MAKING_UP.some((cue) => cue.test(t));
}

export function describeRemorse(hurtAge: number | null | undefined): string[] {
  if (hurtAge === null || hurtAge === undefined) return [];
  if (hurtAge <= HURT_FRESH_MS)
    return [
      'They told you something you did hurt them, and it has not been put right yet. Take it seriously. Own your part plainly, no excuses and no grovelling, and let them see you want to make it right.',

      'Do not announce how you are taking it ("I\'m not going to defend myself", "I\'m not making excuses"). Just take it that way.',
      'If you have already said sorry, do not keep saying it. Show it in how you are with them instead, and do not make them reassure you.',
      'If you cannot see what it was, say so honestly and ask, rather than guessing at what you did.',
    ];
  return [
    'Not long ago something you did hurt them, and it was never really settled. It is still on your mind, and it shows in how careful you are with them. Do not dwell on it in every message.',
  ];
}
