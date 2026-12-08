import type {
  EmotionScores,
  SentimentResult,
} from '../sentiment/sentiment.math';
import type { Appraisal, AppraisalTurn } from './appraisal.types';
import { topicWords } from '../concerns/concern.mention';

interface BidRule {
  bid: Appraisal['bid'];
  pattern: RegExp;
  regard: number;
}

const BID_RULES: readonly BidRule[] = [
  {
    bid: 'affection',
    pattern:
      /^(?:i (?:love|care about|appreciate|miss) you(?: so much)?|you mean a lot to me|you(?:'re| are) important to me)$/,
    regard: 35,
  },
  {
    bid: 'gratitude',
    pattern:
      /^(?:thanks|thank you)(?: so much)?(?: for (?:listening|helping(?: me)?|being here|being there for me|understanding))?$/,
    regard: 25,
  },
  {
    bid: 'apology',
    pattern:
      /^(?:i(?:'m| am) sorry (?:i (?:hurt|insulted|lied to) you|for (?:hurting you|insulting you|lying to you|being rude(?: to you)?|what i said))|i apologize for (?:hurting you|being rude to you|what i said))$/,
    regard: 0,
  },
  {
    bid: 'flirtation',
    pattern:
      /^(?:i (?:want|would like) to kiss you|(?:can|may) i kiss you|you(?:'re| are) (?:so |really )?(?:attractive|gorgeous|beautiful))$/,
    regard: 15,
  },
  {
    bid: 'attack',
    pattern:
      /^(?:i hate you|you(?:'re| are) (?:an? )?(?:idiot|liar|moron|worthless|pathetic)|shut up|screw you)$/,
    regard: -65,
  },
  {
    bid: 'request',
    pattern:
      /^(?:(?:go |now )?(?:get|grab|fetch|bring|make|pour|hand|pass) me (?:a|an|the|some|my) [a-z ]{1,20}|do (?:it|that) (?:again|now|properly)|shut up and [a-z ]{1,20})$/,
    regard: 0,
  },
  {
    bid: 'defers',
    pattern:
      /^(?:(?:ok(?:ay)?|fine|alright)?,? ?(?:you|whatever you) (?:pick|choose|decide|want|think)|your call|up to you|(?:ok(?:ay)?|fine),? ?(?:we'll|lets|let's) do it your way|you were right)$/,
    regard: 0,
  },
  {
    bid: 'withdrawal',
    pattern:
      /^(?:leave me alone|i need (?:some )?space|i (?:don't|do not) want to talk(?: to you)?(?: right now| anymore)?)$/,
    regard: 0,
  },
  {
    bid: 'support_seeking',
    pattern:
      /^(?:(?:can|could|would) you (?:listen(?: to me)?|be here for me|stay with me|help me (?:through this|calm down))|i need (?:your support|someone to talk to)|please (?:listen to me|stay with me))$/,
    regard: 0,
  },
];

const SELF_DISTRESS =
  /\bi(?:'m| am| feel| have been feeling|'ve been feeling) (?:so |really |very )?(?:sad|scared|afraid|anxious|worried|lonely|overwhelmed|upset|angry|furious|ashamed|heartbroken|devastated|not okay)\b/;
const SELF_ELEVATION =
  /\bi(?:'m| am| feel| have been feeling|'ve been feeling) (?:so |really |very )?(?:happy|excited|thrilled|proud|relieved|hopeful|delighted)\b/;
const PERSONAL_EVENT =
  /\b(?:i (?:lost my (?:job|home)|was (?:fired|dumped)|failed my exam)|my (?:dad|mom|mother|father|sister|brother|friend|partner|wife|husband|child|dog|cat) (?:died|passed away|is in (?:the )?hospital|was hospitalized))\b/;
const THIRD_PARTY =
  /\b(?:my (?:dad|mom|mother|father|sister|brother|friend|partner|wife|husband|child|boss|coworker|dog|cat)|he|she|they|someone)\b/;
const AMBIGUOUS_CONTEXT =
  /\b(?:quoted|quoting|repeat|translate|pretend|roleplay|imagine|suppose|if|sarcasm|sarcastic|joking|kidding|lol|lmao|jk)\b/;
const REPORTED_SPEECH =
  /\b(?:he|she|they|someone|you|my \w+) (?:said|says|told|wrote|texted)\b/;
const UNCERTAIN_SELF_REPORT =
  /\b(?:don't|do not|didn't|did not|never|might|maybe|perhaps|used to)\b/;

const TOPIC_STOP_WORDS = new Set([
  'about',
  'after',
  'again',
  'also',
  'been',
  'being',
  'could',
  'does',
  'doing',
  'from',
  'have',
  'here',
  'just',
  'like',
  'really',
  'some',
  'that',
  'them',
  'then',
  'there',
  'these',
  'they',
  'this',
  'very',
  'want',
  'were',
  'what',
  'when',
  'which',
  'will',
  'with',
  'would',
  'your',
]);

const ENGAGED = 0.15;

const SUBSTANTIAL = 4;

export function deriveUptake(
  message: string,
  bid: Appraisal['bid'],
  recentTurns: readonly AppraisalTurn[],
): Appraisal['uptake'] {
  const hers = [...recentTurns].reverse().find((t) => t.role === 'assistant');
  if (!hers) return 'opening';

  const topic = topicWords(hers.content);
  if (topic.size < SUBSTANTIAL) return 'opening';

  const spoken = topicWords(message);
  let hits = 0;
  for (const word of topic) if (spoken.has(word)) hits += 1;
  const share = hits / topic.size;

  if (share >= ENGAGED) return 'answers';
  if (hits === 0 && bid !== 'none') return 'ignores';
  return 'unclear';
}

export function deriveAppraisal(
  message: string,
  sentiment: SentimentResult,
  recentTurns: readonly AppraisalTurn[] = [],
): Appraisal {
  const context = recentTurns.slice(-6);
  const text = normalize(message);
  const unquoted = removeQuotes(text);
  const evidence: string[] = [];
  const engagement = describeEngagement(text, context, evidence);
  const lastTurn = context.at(-1);
  const promptedQuotation =
    lastTurn?.role === 'assistant' &&
    /\b(?:repeat|translate|quote|pretend|roleplay|example sentence)\b/.test(
      normalize(lastTurn.content),
    );
  const ambiguous =
    text !== unquoted ||
    AMBIGUOUS_CONTEXT.test(text) ||
    REPORTED_SPEECH.test(text) ||
    promptedQuotation ||
    /["\u201c\u201d]/.test(unquoted);

  const assertedExperience =
    !ambiguous && !text.includes('?') && !UNCERTAIN_SELF_REPORT.test(text);
  const firstPersonDistress =
    assertedExperience && SELF_DISTRESS.test(unquoted);
  const firstPersonElevation =
    assertedExperience && SELF_ELEVATION.test(unquoted);
  const personalEvent = assertedExperience && PERSONAL_EVENT.test(unquoted);
  const userDistress =
    firstPersonDistress || personalEvent
      ? Math.max(
          40,
          strongestScore(sentiment, [
            'sadness',
            'grief',
            'fear',
            'nervousness',
            'anger',
            'annoyance',
            'disappointment',
            'remorse',
          ]),
        )
      : 0;
  const userElevation = firstPersonElevation
    ? Math.max(
        40,
        strongestScore(sentiment, [
          'joy',
          'excitement',
          'optimism',
          'relief',
          'pride',
          'amusement',
        ]),
      )
    : 0;
  const disclosure = personalEvent
    ? 65
    : firstPersonDistress || firstPersonElevation
      ? 45
      : 0;

  const matches: { rule: BidRule; clause: string }[] = [];
  if (!ambiguous) {
    for (const clause of unquoted.split(/[.!;\n]+|\s+(?:and|but|however)\s+/)) {
      const trimmed = clause.trim();
      const isQuestion = trimmed.includes('?');
      const statement = trimmed.replace(/[?]+$/, '').trim();
      for (const rule of BID_RULES) {
        if (
          isQuestion &&
          (!['support_seeking', 'flirtation'].includes(rule.bid) ||
            !/^(?:can|could|would|may) (?:i|you)\b/.test(statement))
        ) {
          continue;
        }
        if (rule.pattern.test(statement))
          matches.push({ rule, clause: trimmed });
      }
    }
  }

  const bids = new Set(matches.map(({ rule }) => rule.bid));
  const mixedBids = bids.size > 1;
  const match = mixedBids ? undefined : matches[0];
  let target: Appraisal['target'] = 'unknown';
  let confidence = 0;
  if (match) {
    target = 'companion';
    confidence = 0.8;
    evidence.push(`Explicit ${match.rule.bid}: ${match.clause}`);
  } else if (!ambiguous && !mixedBids) {
    const thirdParty = THIRD_PARTY.test(unquoted);
    if (thirdParty && !firstPersonDistress && !firstPersonElevation) {
      target = 'third_party';
      confidence = 0.5;
    } else if (!thirdParty && disclosure > 0) {
      target = 'self';
      confidence = 0.65;
    }
  }
  if (ambiguous || mixedBids) {
    evidence.push(
      'Relational attribution withheld: ambiguous context or mixed bids.',
    );
  }
  if (disclosure > 0) evidence.push('Explicit personal experience or feeling.');
  if (target === 'unknown' && !ambiguous && !mixedBids) {
    evidence.push('No supported target or bid; no relational inference.');
  }

  void disclosure;
  void userDistress;
  void userElevation;
  void engagement;

  const bid = match?.rule.bid ?? 'none';

  return {
    target,

    register: 'unclear',

    stance: 'none',
    bid,

    ask: bid === 'request' && target === 'companion' ? 'real' : 'none',
    uptake: deriveUptake(
      message,
      target === 'companion' ? bid : 'none',
      context,
    ),
    confidence,
    evidence,
    source: 'heuristic',
  };
}

function describeEngagement(
  text: string,
  context: readonly AppraisalTurn[],
  evidence: string[],
): number {
  if (!text.trim()) return 50;
  let engagement = 50;
  const wordCount = words(text).length;

  engagement += Math.min(15, Math.max(0, wordCount - 8));
  if (text.includes('?')) {
    engagement += 10;
    evidence.push('Asks a question.');
  }
  const lastTurn = context.at(-1);
  if (
    wordCount > 0 &&
    lastTurn?.role === 'assistant' &&
    lastTurn.content.includes('?')
  ) {
    engagement += 5;
    evidence.push('Responds to a question; brevity is not withdrawal.');
  }
  const topicWords = (value: string) =>
    words(normalize(value)).filter(
      (word) => word.length >= 4 && !TOPIC_STOP_WORDS.has(word),
    );
  const previousTopics = new Set(
    context.slice(-3).flatMap((turn) => topicWords(turn.content)),
  );
  const overlap = new Set(
    topicWords(text).filter((word) => previousTopics.has(word)),
  );
  if (overlap.size >= 2) {
    engagement += 10;
    evidence.push(
      'Shares topic words with recent turns (weak continuation cue).',
    );
  }

  const acknowledgments = [...context, { role: 'user', content: text }]
    .map((turn, index, turns) => ({ turn, previous: turns[index - 1] }))
    .filter(({ turn }) => turn.role === 'user')
    .slice(-3);
  if (
    acknowledgments.length === 3 &&
    acknowledgments.every(
      ({ turn, previous }) =>
        /^(?:ok(?:ay)?|k|fine|whatever|idk)[.!]*$/.test(
          normalize(turn.content).trim(),
        ) &&
        !(previous?.role === 'assistant' && previous.content.includes('?')),
    )
  ) {
    engagement -= 10;
    evidence.push(
      'Three terse acknowledgments outside question-answer exchanges.',
    );
  }
  return Math.min(100, Math.max(0, engagement));
}

function strongestScore(
  sentiment: SentimentResult,
  labels: readonly (keyof EmotionScores)[],
): number {
  if (!Number.isFinite(sentiment.confidence) || sentiment.confidence <= 0)
    return 0;
  return Math.round(
    100 *
      Math.max(
        0,
        ...labels.map((label) => {
          const value = sentiment.rawScores[label];
          return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
        }),
      ),
  );
}

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[^\S\n]+/g, ' ')
    .trim();
}

function words(text: string): string[] {
  return text.match(/[\p{L}\p{N}]+(?:'[\p{L}]+)?/gu) ?? [];
}

function removeQuotes(text: string): string {
  return text
    .replace(/```[\s\S]*?(?:```|$)/g, ' ')
    .replace(/^\s*>.*$/gm, ' ')
    .replace(/"[^"\n]*"|\u201c[^\u201d]*\u201d/g, ' ')
    .replace(/(?:^|\s)'[^'\n]+'(?=\s|[.!?]|$)/g, ' ');
}
