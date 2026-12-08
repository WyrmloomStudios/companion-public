const ABOUT_THE_COMPANION = /^\s*you(?:'(?:re|ve|d|ll)|\b)(?!r\b)/i;

export function isAboutThem(claim: string): boolean {
  return ABOUT_THE_COMPANION.test(claim);
}

const VIEW_VERBS = [
  'like|likes|liked|liking',
  'love|loves|loved|loving',
  'hate|hates|hated|hating',
  'dislike|dislikes|disliked|disliking',
  'prefer|prefers|preferred|preferring',
  'believe|believes|believed|believing',
  'reckon|reckons|reckoned|reckoning',
  'enjoy|enjoys|enjoyed|enjoying',

  'favour|favours|favoured|favouring|favor|favors|favored|favoring',
  'admire|admires|admired|admiring',
  'resent|resents|resented|resenting',
  'despise|despises|despised|despising',
  'disagree|disagrees|disagreed|disagreeing',
].join('|');

const NEEDS_OF = String.raw`(?:dis)?approve(?:s|d|ing)?\s+of\b`;

const AMBIGUOUS_HEADS = [
  String.raw`agree(?:s|d|ing)?(?!(?:\s+\S+){0,3}\s+to\b)`,
  String.raw`think(?:s|ing)?(?!\s+(?:in|about|of)\b)`,
  String.raw`thought(?!\s+(?:about|of)\b)`,
].join('|');

const PASSIVE =
  /^\s*you(?:'re|'ve)?\s+(?:are|is|was|were|have\s+been|has\s+been|had\s+been)\s+\S+(?:ed|en|n)\s+by\b/i;

const WOULD_RATHER = String.raw`^\s*you(?:'d|\s+would)\s+rather\b`;

const A_VIEW_NOT_A_FACT = new RegExp(
  `(?:${WOULD_RATHER})|` +
    String.raw`^\s*you(?:'(?:re|ve|d|ll))?\s+` +
    String.raw`(?:(?:have|has|had|are|is|was|were|do|does|did|would|will|` +
    String.raw`have\s+not|has\s+not|had\s+not|are\s+not|is\s+not|was\s+not|` +
    String.raw`were\s+not|do\s+not|does\s+not|did\s+not|will\s+not|` +
    String.raw`haven't|hasn't|hadn't|aren't|isn't|wasn't|weren't|` +
    String.raw`don't|doesn't|didn't|won't)\s+)?` +
    String.raw`(?:(?:really|genuinely|secretly|always|still|never|also|quite|now|already)\s+){0,3}` +
    String.raw`(?:${NEEDS_OF}|(?:${VIEW_VERBS}|${AMBIGUOUS_HEADS})\b)`,
  'i',
);

export function isAViewNotAFact(claim: string): boolean {
  if (PASSIVE.test(claim)) return false;

  return A_VIEW_NOT_A_FACT.test(claim);
}
