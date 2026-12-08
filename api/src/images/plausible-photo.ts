import { topicWords } from '../concerns/concern.mention';

export type PhotoRoute = 'self' | 'home' | 'now' | 'doing' | 'life';

export interface PhotoChance {
  kind: PhotoRoute;

  because: string;
}

export interface WhereSheIs {
  now?: string | null;

  doing?: readonly string[];

  life?: readonly string[];
}

const SELF =
  /^\s*(?:a\s+)?(?:selfie|photo of (?:me|myself)|mirror (?:selfie|pic))\s*$/i;

const SELF_START =
  /^\s*(?:(?:just|only)\s+)?(?:(?:a|an|one|another)\s+)?(?:(?:quick|little|cheeky|cute|goofy|silly|tired|sleepy|fresh|proper|real|lazy|messy)\s+)*(?:selfie|(?:photo|pic|picture|shot)\s+of\s+(?:me|myself|my\s+face)|mirror\s+(?:selfie|pic|photo|shot)|my\s+face)\b(.*)$/i;

const PLACE_AFTER =
  /\b(?:at|in|on|by|outside|inside|near|from|against|beside|under|behind|through|across|around|over)\s+(.+)$/i;
const LEAD_IN =
  /^\s*(?:(?:a|the|another)\s+)?(?:(?:quick|little)\s+)?(?:photo|pic|picture|shot|snap)\s+of\s+/i;

const COMPANY_TAIL =
  /\s*(?:,\s*|\s+(?:with|holding|and|plus|full\s+of|covered\s+in|surrounded\s+by)\s+).*$/i;

const MANNER_TAIL = /\s+(?:like|as\s+if|as\s+though)\s+.*$/;

const PLAIN_MANNER =
  /^\s+(?:like|as\s+if|as\s+though)(?:\s+(?:[a-z'\u2019]+|I(?:['\u2019](?:m|ve|d|ll))?)){1,6}\s*[.!]*$/;
const ANY_PREPOSITION =
  /\b(?:at|in|on|by|near|outside|inside|from|into|onto|behind|beside|besides|across|around|through|over|under|underneath|beneath|against|toward|towards|to|of|off|within|beyond|past|along|among|between|upon|via)\b/i;
const TIME_TAIL =
  /\s*,?\s*(?:right\s+now|rn|now|today|tonight|this\s+(?:morning|afternoon|evening)|at\s+the\s+moment|atm|currently|as\s+(?:it\s+is|is)|lol|lmao)\s*[.!]*\s*$/i;

function settingOf(text: string): string {
  return text
    .replace(LEAD_IN, '')
    .replace(TIME_TAIL, '')
    .replace(COMPANY_TAIL, '')
    .replace(/[.!,]+\s*$/, '')
    .trim();
}

function homeIn(text: string): boolean {
  const setting = settingOf(text);
  if (HOME.test(setting)) return true;
  const after = PLACE_AFTER.exec(setting);
  return after !== null && HOME.test(settingOf(after[1]));
}

const HOME =
  /^\s*(?:in\s+)?(?:(?:my|the|our)\s+)?(?:home|house|flat|apartment|place|room|bedroom|bathroom|kitchen|living\s+room|home\s+office|study|hallway|balcony|garden|yard|couch|sofa|bed|shower|mirror|desk)(?:\s+(?:counter|worktop|window|windowsill|sill|mirror|table|sink|door|doorway|wall|floor|rug|steps?|stairs|shelf|radiator|bath|chair|armchair))?\s*$/i;

const FURNITURE =
  /^\s*(?:(?:a|an|the|my|our)\s+)?(?:(?:old|comfy|cozy|cosy|favou?rite|usual|big|little|swivel|gaming|rocking|reading|dining|desk|kitchen)\s+)?(?:chair|armchair|recliner|stool|table|floor|window|windowsill|doorway)\s*$/i;

function furnitureOnly(text: string): boolean {
  const setting = text.replace(LEAD_IN, '').trim();
  const manner = MANNER_TAIL.exec(setting);
  if (
    manner &&
    (!PLAIN_MANNER.test(manner[0]) || ANY_PREPOSITION.test(manner[0]))
  ) {
    return false;
  }
  const head = setting
    .replace(MANNER_TAIL, '')
    .replace(TIME_TAIL, '')
    .replace(/[.!,]+\s*$/, '')
    .trim();
  return FURNITURE.test(head);
}

const PLACE_CLAIM =
  /\b(?:at|in|on|outside|inside)\s+(?=((?:a|an|the|my|our|his|her|their)\s+.+))/gi;

const PHOTO_DETAIL =
  /^(?:a|an|the|my|our|his|her|their)\s+(?:(?:left|right)\s+)?(?:left|right|hands?|fingers?|wrists?|arms?|elbows?|forearms?|shoulders?|face|cheeks?|jaw|chin|mouth|lips?|nose|brows?|eyes?|lashes|head|hair|neck|throat|collarbones?|chest|waist|stomach|hips?|thighs?|knees?|shins?|calves|ankles?|feet|foot|toes?|back|skin|lap|side|frame|foreground|background|midground|lens|shot|composition|edge|corner)\b/i;

export function placeClaimsIn(framing: string): string[] {
  const claims: string[] = [];

  for (const match of framing.matchAll(PLACE_CLAIM)) {
    const claim = match[1]
      .split(',')[0]
      .trim()
      .replace(/[.;:]+$/, '');

    if (!claim || PHOTO_DETAIL.test(claim)) continue;
    if (!claims.includes(claim)) claims.push(claim);
  }

  return claims;
}

export function placeClaimIn(framing: string): string | null {
  return placeClaimsIn(framing)[0] ?? null;
}

const PUTS_HER_THERE = [
  /\b(?:have|has|own|owns|keep|keeps|rent|rents)\s+(?:a|an|the|my|your|his|her|their|two|three|four|several)\b/i,

  /\b(?:live|lives|work|works|train|trains|coach|coaches|study|studies|studied)\b/i,
];

const WORK_BLOCK =
  /\b(?:at\s+work|work\s+shift|working\s+(?:a|the)\b|shift\s+in\b|on\s+shift|clients?\b|appointment|service\s+at|coaching|teaching|admin\s+day|fittings|on\s+set|filming|doing\s+the\s+books|invoices)/i;

const NOT_WORK =
  /\bnot\s+(?:coaching|working|teaching|at\s+work)\b|\bday\s+off\b|\boff\s+work\b/i;

interface KnownPlace {
  words: Set<string>;

  acronyms: Set<string>;
}

function knownPlace(text: string): KnownPlace {
  return {
    words: topicWords(text),
    acronyms: new Set(
      text.split(/[^A-Za-z]+/).filter((w) => /^[A-Z]{2,4}$/.test(w)),
    ),
  };
}

function placeOfBlock(now: string): KnownPlace {
  const at = /\b(?:at|in|behind|on)\s+(.+)$/i.exec(now);
  const place = knownPlace(at ? at[1] : '');

  if (!at) {
    for (const [job, rooms] of IMPLIED_ROOMS) {
      if (job.test(now)) for (const room of rooms) place.words.add(room);
    }
  }
  return place;
}

const IMPLIED_ROOMS: readonly (readonly [RegExp, readonly string[]])[] = [
  [
    /\bteaching\s+(?:\w+\s+)?grade\b|\bkindergarten\b|\bpreschool\b/i,
    ['classroom', 'school', 'playground'],
  ],
];

const DETERMINERS = new Set(['a', 'an', 'the', 'my', 'our']);

const ANYWHERE_AT_WORK = new Set([
  'work',
  'job',
  'shift',
  'office',
  'stockroom',
  'storeroom',
  'stock',
  'back',
  'break',
  'staff',
  'locker',
  'room',
  'front',
  'desk',
  'reception',
  'register',
  'till',
  'floor',
  'kitchen',
  'counter',
  'bathroom',
  'chair',
  'stool',
  'table',
  'window',
  'mirror',
]);

function atWorkNow(place: string, now: string): boolean {
  if (!WORK_BLOCK.test(now) || NOT_WORK.test(now)) return false;
  return readPlace(place, placeOfBlock(now)) !== null;
}

function readPlace(
  place: string,
  known: KnownPlace,

  { rooms = true }: { rooms?: boolean } = {},
): 'named' | 'rooms' | null {
  const setting = place
    .replace(LEAD_IN, '')
    .replace(TIME_TAIL, '')
    .replace(/[.!,]+\s*$/, '')
    .trim();
  const phases: number[] = [];
  for (const raw of setting.split(/\s+/).filter(Boolean)) {
    const token = raw.toLowerCase();
    if (DETERMINERS.has(token)) {
      phases.push(0);
      continue;
    }
    if (/^[A-Z]{2,4}$/.test(raw) && known.acronyms.has(raw)) {
      phases.push(1);
      continue;
    }
    if (!/^[a-z]+$/.test(token)) return null;
    const [root] = [...topicWords(token)];
    if (!root) return null;
    if (known.words.has(root)) phases.push(1);
    else if (rooms && ANYWHERE_AT_WORK.has(root)) phases.push(2);
    else return null;
  }
  let phase = 0;
  for (const next of phases) {
    if (next < phase) return null;
    phase = next;
  }
  if (phases.includes(1)) return 'named';
  return phases.includes(2) ? 'rooms' : null;
}

const RUNS_A_PLACE =
  /\bruns?\s+(?=(?:a|an|the|my|your|her|his|their)\b)|\bteach(?:es)?\b|\btends?(?=\s+bar\b)/i;

function placeOfFact(fact: string): KnownPlace | null {
  const verb = RUNS_A_PLACE.exec(fact);
  if (!verb) return null;
  const rest = fact
    .slice(verb.index + verb[0].length)

    .split(
      /[,.;]|\b(?:and\s+you|like|as\s+if|as\s+though|for|while|because|when|whenever|so)\b/i,
    )[0];
  return knownPlace(rest);
}

function placeOnly(qualifier: string): string | null {
  const place = PLACE_AFTER.exec(qualifier);
  if (!place) return null;
  return qualifier.slice(0, place.index).trim() ? null : place[1];
}

function shares(asked: Set<string>, source: string): boolean {
  if (asked.size === 0) return false;

  for (const word of topicWords(source)) {
    if (asked.has(word)) return true;
  }

  return false;
}

export function couldPhotograph(
  what: string,
  where: WhereSheIs,
): PhotoChance | null {
  if (SELF.test(what)) return { kind: 'self', because: 'their own face' };
  const selfie = SELF_START.exec(what);
  if (selfie) {
    const qualifier = settingOf(selfie[1]);
    const place = PLACE_AFTER.exec(qualifier);
    if (!place) return { kind: 'self', because: 'their own face' };
    if (homeIn(place[1])) return { kind: 'home', because: 'where they live' };

    const raw = PLACE_AFTER.exec(selfie[1]);
    if (raw && furnitureOnly(raw[1])) {
      return { kind: 'self', because: 'their own face, sitting down' };
    }
  } else if (homeIn(what)) {
    return { kind: 'home', because: 'where they live' };
  } else if (furnitureOnly(what)) {
    return { kind: 'home', because: 'something anybody has' };
  }

  const now = where.now?.trim();
  const named = selfie ? placeOnly(selfie[1]) : what;
  if (now && named && atWorkNow(named, now)) {
    return { kind: 'now', because: now };
  }

  const asked = topicWords(what);
  if (asked.size === 0) return null;

  for (const activity of where.doing ?? []) {
    if (shares(asked, activity)) return { kind: 'doing', because: activity };
  }

  for (const fact of where.life ?? []) {
    if (!PUTS_HER_THERE.some((pattern) => pattern.test(fact))) continue;
    if (shares(asked, fact)) return { kind: 'life', because: fact };
  }

  for (const fact of where.life ?? []) {
    const place = placeOfFact(fact);
    if (
      place &&
      named &&
      readPlace(named, place, { rooms: false }) === 'named'
    ) {
      return { kind: 'life', because: fact };
    }
  }

  return null;
}

export function cannotRightNow(what: string): string {
  return [
    `You cannot take this picture. You are not where that is, and you do`,
    `not have one lying around.`,
    ``,
    `Say so the way anybody would -- you are not there, or not now, and you`,
    `can another time if you want to offer that. Do not apologise, do not`,
    `explain yourself at length, and do NOT describe the picture you are not`,
    `sending. Saying what it would have looked like is worse than refusing.`,
    ``,
    `What was asked for: ${what}`,
  ].join('\n');
}
