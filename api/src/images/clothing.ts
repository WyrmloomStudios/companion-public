export type OutfitRegister = 'sleep' | 'everyday' | 'smart' | 'active';

export type OutfitCondition = 'fresh' | 'slept_in';

const described = (noun: string) =>
  String.raw`(?:a|an|the|my|her|his|their)(?:\s+[\w-]+){0,3}\s+${noun}\b`;

const SMART = new RegExp(
  String.raw`\b(?:` +
    [
      String.raw`heels?|stilettos?|dress\s+shoes|brogues|oxfords|court\s+shoes`,

      String.raw`neck\s*tie|bow\s+tie|black\s+tie|(?<!-)\btie(?!-)\b`,

      String.raw`collar(?:ed)?\s+shirt|dress\s+shirt`,
      String.raw`suit\b|tuxedo|tux\b|blazer|waistcoat|dinner\s+jacket`,
      String.raw`gown|cocktail|evening\s+wear|pencil\s+skirt|blouse|slacks`,

      String.raw`smart\s+(?:shirt|trousers|shoes|dress|jacket|casual)`,
      described('dress'),
      described('skirt'),
    ].join('|') +
    String.raw`)`,
  'i',
);

const ACTIVE = new RegExp(
  String.raw`\b(?:` +
    [
      String.raw`swim(?:suit|wear)|swimming\s+(?:costume|trunks)|bathing\s+suit`,
      String.raw`bikini|wetsuit|one-?piece`,
      String.raw`gym\s+(?:kit|clothes|gear|leggings|shorts|top)`,
      String.raw`running\s+(?:kit|gear|shorts|tights|shoes|top)|sports\s+top`,
      String.raw`(?:yoga|cycling|football|rugby|tennis)\s+(?:kit|gear|shorts|top|leggings)`,
      String.raw`leotard|tracksuit|training\s+kit`,
    ].join('|') +
    String.raw`)`,
  'i',
);

const SLEEP = new RegExp(
  String.raw`\b(?:` +
    [
      String.raw`pyjamas?|pajamas?|pjs?\b`,
      String.raw`nightie|nightdress|nightgown|nightshirt`,
      String.raw`dressing\s+gown|bathrobe|onesie`,
      described('robe'),
      String.raw`just\s+a\s+t-?shirt|an?\s+old\s+t-?shirt\s+and`,
    ].join('|') +
    String.raw`)`,
  'i',
);

export function registerOf(wearing: string | null | undefined): OutfitRegister {
  const said = wearing?.trim().replace(/\s+/g, ' ');
  if (!said) return 'everyday';

  if (SLEEP.test(said)) return 'sleep';
  if (SMART.test(said)) return 'smart';
  if (ACTIVE.test(said)) return 'active';

  return 'everyday';
}

const LASTS_FOR_MS: Record<OutfitRegister, number> = {
  everyday: 16 * 60 * 60 * 1000,
  sleep: 12 * 60 * 60 * 1000,

  smart: 6 * 60 * 60 * 1000,
  active: 2 * 60 * 60 * 1000,
};

export const SAME_OUTFIT_FOR_MS = LASTS_FOR_MS.everyday;

const ASLEEP_FROM_MINUTE = 1 * 60;
const ASLEEP_TO_MINUTE = 6 * 60;

const ENOUGH_SLEEP_MINUTES = 3 * 60;

function likelySleptSince(
  elapsedMs: number,
  nowHour: number,
  nowMinute: number,
): boolean {
  if (!Number.isFinite(nowHour)) return false;

  const nowAt = (((Math.floor(nowHour) % 24) + 24) % 24) * 60 + nowMinute;
  const startedAt = nowAt - elapsedMs / 60_000;

  let slept = 0;
  for (const dayOffset of [0, -24 * 60]) {
    const from = dayOffset + ASLEEP_FROM_MINUTE;
    const to = dayOffset + ASLEEP_TO_MINUTE;

    slept += Math.max(0, Math.min(nowAt, to) - Math.max(startedAt, from));
  }

  return slept >= ENOUGH_SLEEP_MINUTES;
}

export interface LastOutfit {
  wearing: string;

  at: Date;

  condition?: OutfitCondition;
}

export interface OutfitQuestion {
  wearing?: string | null;

  last?: LastOutfit | null;

  hour?: number | null;

  awayOvernight?: boolean;

  now: Date;
}

export function outfitFor(question: OutfitQuestion): string | null {
  return resolveOutfit(question)?.wearing ?? null;
}

const SLEPT_ELSEWHERE = new RegExp(
  [
    String.raw`\b(?:stayed|staying|slept|crashed|kipped)\s+(?:over|round)\b`,
    String.raw`\b(?:stayed|slept|crashed|kipped)\s+(?:at|on|with)\s+(?!home\b)`,
    String.raw`\bsleepover\b`,
    String.raw`\b(?:spent|stayed)\s+the\s+night\b`,
    String.raw`\bout\s+all\s+night\b|\bstill\s+out\b`,

    String.raw`\b(?:at|in)\s+(?:a|an|the|my|her|his|their)\s+(?:hotel|hostel|motel|airbnb|b&b)\b`,
    String.raw`\bcamping\b|\bsleeper\s+(?:train|car)\b|\bred-?eye\b`,

    String.raw`\b(?:stayed|staying|away)\s+overnight\b|\bovernight\s+(?:at|in|with)\b`,

    String.raw`\bwoke\s+up\s+(?:at|in|on)\s+(?:someone|somebody|a\s+(?:sofa|couch|friend|mate)|\w+['\u2019]s)\b`,
  ].join('|'),
  'i',
);

const WAS_HOME = new RegExp(
  [
    String.raw`\b(?:went|got|came|heading|headed|drove|walked)\s+(?:back\s+)?home\b`,
    String.raw`\b(?:back|slept)\s+(?:at|in)\s+(?:my|her|his|their)\s+own\s+(?:bed|place|flat|house)\b`,
    String.raw`\b(?:my|her|his|their)\s+own\s+bed\b`,
    String.raw`\b(?:stayed|slept)\s+in\b(?!\s+(?:a|an|the|my|her|his|their)\b)`,
    String.raw`\bslept\s+badly\b|\bat\s+home\b`,
    String.raw`\btomorrow\b|\bnext\s+\w+\b|\bplanning\b|\bgoing\s+to\s+stay\b`,
  ].join('|'),
  'i',
);

export function stayedOutOvernight(doing: readonly string[] = []): boolean {
  if (doing.some((activity) => WAS_HOME.test(activity))) return false;

  return doing.some((activity) => SLEPT_ELSEWHERE.test(activity));
}

export interface ResolvedOutfit {
  wearing: string;
  condition: OutfitCondition;

  from: 'stated' | 'inherited';

  since?: string;
}

export function resolveOutfit(question: OutfitQuestion): ResolvedOutfit | null {
  const said = question.wearing?.trim();

  if (said) return { wearing: said, condition: 'fresh', from: 'stated' };

  const last = question.last;
  if (!last?.wearing.trim()) return null;

  const worn = last.wearing.trim();
  const elapsed = question.now.getTime() - last.at.getTime();
  if (!Number.isFinite(elapsed) || elapsed < 0) return null;

  const register = registerOf(worn);
  if (elapsed > LASTS_FOR_MS[register]) return null;

  const slept =
    register !== 'sleep' &&
    likelySleptSince(
      elapsed,
      question.hour ?? Number.NaN,
      question.now.getMinutes(),
    );

  if (slept) {
    if (!question.awayOvernight) return null;

    return {
      wearing: worn,
      condition: 'slept_in',
      from: 'inherited',
      since: last.at.toISOString(),
    };
  }

  return {
    wearing: worn,
    condition: last.condition ?? 'fresh',
    from: 'inherited',
    since: last.at.toISOString(),
  };
}

export function wornAs(outfit: ResolvedOutfit | null): string | null {
  if (!outfit) return null;

  if (outfit.condition === 'slept_in') {
    return `${outfit.wearing}, slept in and creased`;
  }
  return outfit.wearing;
}

export type OutfitEffect = 'set' | 'unchanged';

export function outfitEffectOf(shot: {
  wearing?: string | null;
  subject?: 'self' | 'scene';
}): OutfitEffect {
  if (shot.subject === 'scene') return 'unchanged';

  return shot.wearing?.trim() ? 'set' : 'unchanged';
}

const AN_OCCASION =
  /\b(?:part(?:y|ies)|concert|gig|nightclub|club(?:bing)?|wedding|reception|gala|premiere|dinner|theatre|theater|awards?|funeral|graduation|ball\b|festival|rave|pub\b|bar\b|restaurant)\b/i;

const WAS_THERE =
  /\b(?:at|attending|attended|out\s+at|went\s+to|going\s+to|headed\s+to|heading\s+to|on\s+the\s+way\s+(?:to|back|home)|back\s+from|left|leaving|danc(?:ed|ing)|drinks\s+at)\b/i;

const NOT_NOW =
  /\b(?:tomorrow|next\s+\w+|cancel(?:led|ed)|call(?:ed)?\s+off|postponed|rain(?:ed)?\s+off|getting\s+ready|planning|thinking\s+about|invited\s+to|on\s+(?:tv|television|the\s+telly)|watch(?:ed|ing)|stream(?:ed|ing))\b/i;

export function atAnOccasion(doing: readonly string[] = []): boolean {
  return doing.some(
    (activity) =>
      AN_OCCASION.test(activity) &&
      WAS_THERE.test(activity) &&
      !NOT_NOW.test(activity),
  );
}

export function plausibleAt(
  register: OutfitRegister,
  hour: number,
  options: { atAnOccasion?: boolean } = {},
): boolean {
  if (!Number.isFinite(hour)) return true;

  const local = ((Math.floor(hour) % 24) + 24) % 24;
  const smallHours = local >= 23 || local <= 5;

  if (!smallHours) return true;
  if (options.atAnOccasion) return true;

  return register === 'sleep' || register === 'everyday';
}

export function registerAt(hour: number): OutfitRegister {
  if (!Number.isFinite(hour)) return 'everyday';

  const local = ((Math.floor(hour) % 24) + 24) % 24;

  return local >= 23 || local <= 6 ? 'sleep' : 'everyday';
}
