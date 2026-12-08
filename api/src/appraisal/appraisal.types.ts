export interface Appraisal {
  affect?: {
    positive: 'genuine' | 'sarcastic' | 'mixed' | 'unclear';
    confidence: number;
    evidence: string;
  };

  target: 'companion' | 'self' | 'third_party' | 'unknown';

  register: 'sincere' | 'playful' | 'unclear';

  bid:
    | 'none'
    | 'affection'
    | 'apology'
    | 'gratitude'
    | 'flirtation'
    | 'attack'
    | 'withdrawal'
    | 'support_seeking'
    | 'request'
    | 'defers'
    | 'leads';

  stance: 'none' | 'went_along' | 'refused' | 'hedged';

  refusal?: 'none' | 'pressed' | 'dropped' | 'granted';

  uptake: 'answers' | 'ignores' | 'opening' | 'unclear';

  repair?: 'none' | 'hurt' | 'accepted';

  about?: 'none' | 'partner_or_prospect' | 'family' | 'friend' | 'other';

  leaning?: 'none' | 'drawn';

  reassurance?: 'none' | 'addresses_rival';

  apologyFor?: string | null;

  repairEvidence?: string | null;

  contest?: 'none' | 'conflict' | 'peace';

  contestAbout?: string | null;

  contestEvidence?: string | null;

  ask: 'none' | 'trivial' | 'real' | 'costly' | 'romantic';

  confidence: number;

  evidence?: readonly string[];

  source: 'llm' | 'heuristic' | 'skipped' | 'failed' | 'unavailable';
}

export interface AppraisalTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface Attribution {
  hostility: number;

  provocation: number;
  affection: number;
  desire: number;

  withdrawal: number;

  directed: number;

  apology: number;

  elsewhere: number;

  reproach: number;

  rival: number;
}

export const UNATTRIBUTED: Attribution = {
  hostility: 0,
  provocation: 0,
  affection: 0,
  desire: 0,
  withdrawal: 0,
  directed: 0,
  apology: 0,
  elsewhere: 0,
  reproach: 0,
  rival: 0,
};

export function unappraised(source: Appraisal['source']): Appraisal {
  return {
    target: 'unknown',
    register: 'unclear',
    bid: 'none',

    stance: 'none',
    uptake: 'unclear',
    ask: 'none',
    about: 'none',
    leaning: 'none',
    reassurance: 'none',
    confidence: 0,
    evidence: [],
    source,
  };
}

export function attributionFrom(
  appraisal: Appraisal,
  playfulDynamic = false,

  rival = 0,
): Attribution {
  const weight = Math.max(0, Math.min(1, appraisal.confidence));

  if (appraisal.target === 'third_party')
    return {
      ...UNATTRIBUTED,
      elsewhere: weight,
      rival: Math.max(0, Math.min(1, rival)),
    };
  if (appraisal.target === 'self')
    return { ...UNATTRIBUTED, elsewhere: weight };
  if (appraisal.target !== 'companion') return UNATTRIBUTED;

  const venting = appraisal.bid === 'support_seeking';

  const hurt =
    appraisal.repair === 'hurt' &&
    appraisal.bid !== 'attack' &&
    appraisal.register !== 'playful';
  const playful =
    !venting &&
    playfulDynamic &&
    (appraisal.register === 'playful' ||
      (appraisal.register === 'unclear' && appraisal.bid === 'attack'));

  return {
    rival: 0,
    hostility: appraisal.bid === 'attack' && !playful ? weight : 0,
    provocation: playful ? weight : 0,
    affection:
      appraisal.bid === 'affection' || appraisal.bid === 'gratitude'
        ? weight
        : 0,

    desire: appraisal.bid === 'flirtation' ? weight : 0,
    withdrawal: appraisal.bid === 'withdrawal' ? weight : 0,

    directed: weight,
    apology: appraisal.bid === 'apology' ? weight : 0,

    elsewhere: venting && !hurt ? weight : 0,
    reproach: hurt ? weight : 0,
  };
}

export function hostilityExplained(
  appraisal: Appraisal | undefined,
  playfulDynamic: boolean,
): boolean {
  if (!appraisal) return false;
  const weights = attributionFrom(appraisal, playfulDynamic);
  return weights.elsewhere + weights.provocation >= 0.5;
}
