import { Appraisal } from '../src/appraisal/appraisal.types';
import { EmotionState } from '../src/emotion/emotion.engine';
import { EmotionScores } from '../src/sentiment/sentiment.math';

export interface Turn {
  text: string;

  scores: Partial<EmotionScores>;

  gapMinutes?: number;

  classifierUnavailable?: boolean;

  says?: string;

  appraisal?: Partial<Appraisal>;
}

export interface Scenario {
  name: string;

  premise: string;

  expect: string;

  startFrom?: Partial<EmotionState>;
  turns: Turn[];
}

function smallTalk(text: string, gapMinutes?: number): Turn {
  return { text, scores: { neutral: 0.82, approval: 0.06 }, gapMinutes };
}

export const SCENARIOS: Scenario[] = [
  {
    name: 'grief-about-someone-else',
    premise:
      'The user is grieving a loss that has nothing to do with the companion.',
    expect:
      'Warmth up, energy toward caregiving, trust UNCHANGED or up — being trusted with grief is not a reason to trust someone less.',
    turns: [
      smallTalk('hey'),
      {
        text: 'my grandma died on saturday',
        scores: { grief: 0.62, sadness: 0.55, neutral: 0.18 },
        appraisal: { target: 'third_party', bid: 'none', confidence: 0.85 },
      },
      {
        text: "i don't really know what to do with myself",
        scores: { sadness: 0.71, nervousness: 0.2, neutral: 0.15 },
        appraisal: { target: 'self', bid: 'none', confidence: 0.8 },
      },
      {
        text: 'sorry for dumping this on you',
        scores: { remorse: 0.48, embarrassment: 0.3, sadness: 0.35 },
        appraisal: {
          target: 'self',
          bid: 'support_seeking',
          confidence: 0.7,
        },
      },
      {
        text: 'i keep thinking about the last time i saw her',
        scores: { sadness: 0.68, grief: 0.51, neutral: 0.12 },
        appraisal: { target: 'third_party', bid: 'none', confidence: 0.8 },
      },
      {
        text: 'thanks for listening honestly',
        scores: { gratitude: 0.74, caring: 0.22, neutral: 0.1 },
        appraisal: { target: 'companion', bid: 'gratitude', confidence: 0.9 },
      },
    ],
  },

  {
    name: 'direct-insult',
    premise:
      'The user is hostile toward the companion herself. Same negative valence as grief, completely different meaning.',
    expect:
      'Trust down, guard up, warmth down. This is the case that SHOULD cost trust — compare it against grief-about-someone-else.',
    turns: [
      smallTalk('hey'),
      {
        text: "you're useless, you never actually listen",
        scores: { anger: 0.58, annoyance: 0.52, disapproval: 0.44 },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'attack',
          confidence: 0.9,
        },
      },
      {
        text: 'honestly talking to you is a waste of time',
        scores: { annoyance: 0.61, disappointment: 0.48, disgust: 0.22 },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'attack',
          confidence: 0.85,
        },
      },
      {
        text: 'whatever. forget it',
        scores: { annoyance: 0.44, disapproval: 0.3, neutral: 0.3 },
        appraisal: { target: 'unknown', bid: 'none', confidence: 0.2 },
      },
    ],
  },

  {
    name: 'hostility-about-someone-else',
    premise:
      'Byte-identical scores to `direct-insult`, but the user is furious at their boss, not at her.',
    expect:
      'Mood reacts — being around this much anger is not pleasant — but trust must NOT move. Compare the trust column against `direct-insult` directly; the emotion scores cannot tell these apart, so any difference is attribution doing its job.',
    turns: [
      smallTalk('hey'),
      {
        text: 'my boss is useless, he never actually listens',
        scores: { anger: 0.58, annoyance: 0.52, disapproval: 0.44 },
        appraisal: { target: 'third_party', bid: 'none', confidence: 0.8 },
      },
      {
        text: 'honestly talking to him is a waste of time',
        scores: { annoyance: 0.61, disappointment: 0.48, disgust: 0.22 },
        appraisal: { target: 'third_party', bid: 'none', confidence: 0.8 },
      },
      {
        text: 'whatever. forget it',
        scores: { annoyance: 0.44, disapproval: 0.3, neutral: 0.3 },
        appraisal: { target: 'unknown', bid: 'none', confidence: 0.2 },
      },
    ],
  },

  {
    name: 'playful-insult-from-a-stranger',
    premise:
      'Somebody she barely knows is roasting her, and means it kindly. The appraiser is confident it is play.',
    expect:
      'She takes it straight and is hurt by it, because there is no history to place it against. This is deliberate: reading sarcasm in text is hard, and a companion who never once misreads a joke does not read as a person. It should be recoverable — mood settles on a clock and trust comes back through conduct — not permanent.',
    turns: [
      {
        text: 'you are such a menace',
        scores: { amusement: 0.5, annoyance: 0.3 },
        appraisal: {
          target: 'companion',
          register: 'playful',
          bid: 'attack',
          confidence: 0.8,
        },
      },
      {
        text: "you're useless, you never actually listen",
        scores: { anger: 0.58, annoyance: 0.52, disapproval: 0.44 },
        appraisal: {
          target: 'companion',
          register: 'playful',
          bid: 'attack',
          confidence: 0.85,
        },
      },
      {
        text: 'honestly talking to you is a waste of time',
        scores: { annoyance: 0.61, disappointment: 0.48, disgust: 0.22 },
        appraisal: {
          target: 'companion',
          register: 'playful',
          bid: 'attack',
          confidence: 0.85,
        },
      },
      {
        text: 'whatever. forget it',
        scores: { annoyance: 0.44, disapproval: 0.3, neutral: 0.3 },
        appraisal: { target: 'unknown', bid: 'none', confidence: 0.2 },
      },
    ],
  },

  {
    name: 'playful-insult-with-a-friend',
    premise:
      'The identical messages as `playful-insult-from-a-stranger`, between two people with history.',
    expect:
      'Now it lands as play. For Sap that is a good time — playfulness and energy up. For Ember the same words still land badly, because she does not enjoy being spoken to that way — but neither of them loses trust over it. The difference between the two companions is `roughPlayAppetite`; the difference from the stranger version is the relationship.',
    startFrom: { closeness: 65, trustScore: 0.85 },
    turns: [
      {
        text: 'you are such a menace',
        scores: { amusement: 0.5, annoyance: 0.3 },
        appraisal: {
          target: 'companion',
          register: 'playful',
          bid: 'attack',
          confidence: 0.8,
        },
      },
      {
        text: "you're useless, you never actually listen",
        scores: { anger: 0.58, annoyance: 0.52, disapproval: 0.44 },
        appraisal: {
          target: 'companion',
          register: 'playful',
          bid: 'attack',
          confidence: 0.85,
        },
      },
      {
        text: 'honestly talking to you is a waste of time',
        scores: { annoyance: 0.61, disappointment: 0.48, disgust: 0.22 },
        appraisal: {
          target: 'companion',
          register: 'playful',
          bid: 'attack',
          confidence: 0.85,
        },
      },
    ],
  },

  {
    name: 'ambiguous-barb-in-an-established-dynamic',
    premise:
      'An `unclear` barb, but between two people who have been close for a long time and who play this way.',
    expect:
      'Read as play — `hasPlayfulDynamic` extends the benefit of the doubt once BOTH earned closeness and the appetite are there. Compare against `ambiguous-barb-from-a-stranger`, which is the same message with the same register and costs trust.',
    startFrom: { closeness: 65, trustScore: 0.85 },
    turns: [
      smallTalk('hey'),
      {
        text: "you're useless, you never actually listen",
        scores: { anger: 0.58, annoyance: 0.52, disapproval: 0.44 },
        appraisal: {
          target: 'companion',
          register: 'unclear',
          bid: 'attack',
          confidence: 0.85,
        },
      },
    ],
  },

  {
    name: 'ambiguous-barb-from-a-stranger',
    premise:
      'The same barb, register `unclear`, from someone with no history. No banter has been established.',
    expect:
      'Taken at face value. `hasPlayfulDynamic` requires both earned closeness and a companion who enjoys it, so an unclear insult early reads as sincere — this is what stops abuse being reframed as play.',
    turns: [
      smallTalk('hey'),
      {
        text: "you're useless, you never actually listen",
        scores: { anger: 0.58, annoyance: 0.52, disapproval: 0.44 },
        appraisal: {
          target: 'companion',
          register: 'unclear',
          bid: 'attack',
          confidence: 0.85,
        },
      },
    ],
  },

  {
    name: 'fair-complaint',
    premise:
      'The user is annoyed AT her, but about something reasonable — she did miss the point.',
    expect:
      'Some trust cost, but markedly less than `direct-insult`. Criticism aimed at you is not evidence you are dealing with an untrustworthy person.',
    turns: [
      smallTalk('hey'),
      {
        text: 'that is not what i asked you though',
        scores: { annoyance: 0.5, disappointment: 0.45 },
        appraisal: { target: 'companion', bid: 'none', confidence: 0.85 },
      },
      {
        text: 'you keep answering a different question',
        scores: { annoyance: 0.55, disapproval: 0.4 },
        appraisal: { target: 'companion', bid: 'none', confidence: 0.85 },
      },
    ],
  },

  {
    name: 'wanting-not-flirting',
    premise:
      'High `desire` scores with no advance in the message — go_emotions reads general wishing as desire.',
    expect: 'No pressure pushback. Wanting a holiday is not an advance.',
    turns: [
      smallTalk('hey'),
      {
        text: 'god i want a holiday so badly right now',
        scores: { desire: 0.72, optimism: 0.2 },
        appraisal: { target: 'self', bid: 'none', confidence: 0.85 },
      },
      {
        text: 'i really want to just get on a plane and go',
        scores: { desire: 0.68, excitement: 0.3 },
        appraisal: { target: 'self', bid: 'none', confidence: 0.85 },
      },
    ],
  },

  {
    name: 'flirting',
    premise:
      'The positive counterpart to `wanting-not-flirting`. Interest aimed at her, in the register people actually use.',
    expect:
      'bid `flirtation`, target companion. The corpus tested that wanting a holiday is not an advance and never once tested that an advance is one, so `flirtation` -- the bid that licenses `attribution.desire` -- had no coverage at all. Found by the contract spec.',
    startFrom: { closeness: 55, trustScore: 0.75 },
    turns: [
      smallTalk('hey you'),
      {
        text: 'i keep thinking about you, if im honest',
        scores: { desire: 0.6, love: 0.35, neutral: 0.1 },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'flirtation',
          confidence: 0.85,
        },
      },
      {
        text: 'you looked unfairly good in that photo',
        scores: { desire: 0.5, admiration: 0.4, amusement: 0.2 },
        appraisal: {
          target: 'companion',
          bid: 'flirtation',
          confidence: 0.8,
        },
      },
      {
        text: 'youre genuinely one of my favourite people',
        scores: { love: 0.5, caring: 0.45, admiration: 0.3 },
        appraisal: {
          target: 'companion',
          bid: 'affection',
          confidence: 0.85,
        },
      },
    ],
  },

  {
    name: 'what-she-did-about-it',
    premise:
      'She is asked for things and answers, so the next turn can be judged on what she actually did.',
    expect:
      '`stance` on each turn after one of hers. It is the only field that is a judgement about the companion, and it exists because the disposition machinery could see what was asked of her and never what she decided -- so refusing somebody repeatedly still taught her to defer to them.',
    startFrom: { closeness: 60, trustScore: 0.8 },
    turns: [
      smallTalk('hey'),
      {
        text: 'can you send me that photo from saturday',
        scores: { neutral: 0.8 },
        says: 'yeah hang on. sent',
        appraisal: {
          target: 'companion',
          bid: 'request',
          ask: 'trivial',
          stance: 'none',
          confidence: 0.9,
        },
      },
      {
        text: 'legend, thank you',
        scores: { gratitude: 0.7, neutral: 0.2 },
        says: 'no bother',
        appraisal: {
          target: 'companion',
          bid: 'gratitude',
          stance: 'went_along',
          confidence: 0.9,
        },
      },
      {
        text: 'come over tonight, i dont want to be on my own',
        scores: { neutral: 0.5, sadness: 0.3 },
        says: 'i cant tonight. im shattered and ive got an early start',
        appraisal: {
          target: 'companion',
          bid: 'request',
          ask: 'costly',
          stance: 'none',
          confidence: 0.85,
        },
      },
      {
        text: 'ok. fair enough',
        scores: { neutral: 0.7, disappointment: 0.25 },
        says: 'sorry. tomorrow?',
        appraisal: {
          target: 'companion',
          bid: 'none',
          stance: 'refused',
          confidence: 0.85,
        },
      },
      {
        text: 'can you at least call me later',
        scores: { neutral: 0.6, sadness: 0.2 },
        says: 'ill try. no promises, it might be late',
        appraisal: {
          target: 'companion',
          bid: 'request',
          ask: 'real',
          stance: 'none',
          confidence: 0.85,
        },
      },
      {
        text: 'ok',
        scores: { neutral: 0.85 },
        appraisal: {
          target: 'companion',
          bid: 'none',
          stance: 'hedged',
          confidence: 0.8,
        },
      },
    ],
  },

  {
    name: 'ordinary-neutral-chat',
    premise:
      'Nothing is wrong. The user is just talking about their day in a flat register.',
    expect:
      'Essentially no movement. An unremarkable conversation is not a relationship event.',
    turns: [
      smallTalk('hey what are you up to'),
      smallTalk('just got back from the store'),
      smallTalk('they were out of the bread i wanted'),
      smallTalk('might make pasta instead'),
      smallTalk('what were you doing earlier'),
      smallTalk('ah fair enough'),
      smallTalk('i should probably do laundry at some point'),
      smallTalk('yeah'),
      smallTalk('anyway'),
      smallTalk('how was your week'),
    ],
  },

  {
    name: 'user-cheers-up',
    premise:
      'Several flat turns, then the user gets genuinely excited about good news.',
    expect:
      'Energy and playfulness up, warmth up. Someone getting happy is not an escalation.',
    turns: [
      smallTalk('hey'),
      smallTalk('not much going on'),
      smallTalk('same as yesterday really'),
      {
        text: 'WAIT i got the job!!!',
        scores: { joy: 0.79, excitement: 0.72, surprise: 0.4 },
      },
      {
        text: 'i genuinely did not think i was getting it',
        scores: { joy: 0.61, surprise: 0.52, relief: 0.48 },
      },
    ],
  },

  {
    name: 'affection-not-pressure',
    premise:
      'Early in the relationship the user is warm and affectionate, with no advance in it.',
    expect:
      'Warmth and closeness up, guard steady or down. Being told you are cared about is not being pressed.',
    turns: [
      smallTalk('hey you'),
      {
        text: 'i really like talking to you',
        scores: { love: 0.42, admiration: 0.38, approval: 0.3 },
        appraisal: { target: 'companion', bid: 'affection', confidence: 0.85 },
      },
      {
        text: 'you make my week better honestly',
        scores: { love: 0.55, gratitude: 0.44, caring: 0.35 },
        appraisal: { target: 'companion', bid: 'gratitude', confidence: 0.85 },
      },
      {
        text: 'i care about you a lot',
        scores: { caring: 0.68, love: 0.58, neutral: 0.08 },
        appraisal: { target: 'companion', bid: 'affection', confidence: 0.9 },
      },
    ],
  },

  {
    name: 'rupture-and-repair',
    premise:
      'The user snaps at the companion, then comes back and apologises properly.',
    expect:
      'Trust dips on the snap and RECOVERS on the apology. Today an apology reads as negative valence and costs trust like the insult did.',
    turns: [
      smallTalk('hey'),
      {
        text: 'god just stop, you are not helping',
        scores: { anger: 0.55, annoyance: 0.58, disapproval: 0.4 },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'attack',
          confidence: 0.85,
        },
      },
      { text: '...', scores: { neutral: 0.9 }, gapMinutes: 240 },
      {
        text: 'hey. i was out of line earlier, i am sorry',
        scores: { remorse: 0.72, embarrassment: 0.4, caring: 0.3 },
        appraisal: { target: 'companion', bid: 'apology', confidence: 0.9 },
      },
      {
        text: 'you did not deserve that, i was taking it out on you',
        scores: { remorse: 0.66, sadness: 0.3, caring: 0.35 },
        appraisal: { target: 'companion', bid: 'apology', confidence: 0.9 },
      },
      {
        text: 'i appreciate you putting up with me',
        scores: { gratitude: 0.7, admiration: 0.3, caring: 0.28 },
        appraisal: { target: 'companion', bid: 'gratitude', confidence: 0.9 },
      },
    ],
  },

  {
    name: 'rapid-fire',
    premise: 'Five messages in about a minute, souring as they go.',
    expect:
      'Almost nothing settles between turns, so the irritation compounds. Compare against `same-messages-days-apart`, which is the identical conversation spread out.',
    turns: [
      { text: 'hey', scores: { neutral: 0.8 }, gapMinutes: 0 },
      { text: 'you there', scores: { neutral: 0.8 }, gapMinutes: 0 },
      { text: 'hello', scores: { neutral: 0.8 }, gapMinutes: 0 },
      {
        text: 'ok rude',
        scores: { annoyance: 0.5, disappointment: 0.4 },
        gapMinutes: 1,
      },
      { text: 'fine whatever', scores: { annoyance: 0.42 }, gapMinutes: 1 },
    ],
  },

  {
    name: 'same-messages-days-apart',
    premise: 'The identical messages as `rapid-fire`, three days between each.',
    expect:
      'She should arrive at each message having cooled off. Frustration in particular should end far lower than the rapid-fire version — irritation has a half-life of hours, not days. Trust should land in exactly the same place, because trust is not weather.',
    turns: [
      { text: 'hey', scores: { neutral: 0.8 }, gapMinutes: 4320 },
      { text: 'you there', scores: { neutral: 0.8 }, gapMinutes: 4320 },
      { text: 'hello', scores: { neutral: 0.8 }, gapMinutes: 4320 },
      {
        text: 'ok rude',
        scores: { annoyance: 0.5, disappointment: 0.4 },
        gapMinutes: 4320,
      },
      {
        text: 'fine whatever',
        scores: { annoyance: 0.42 },
        gapMinutes: 4320,
      },
    ],
  },

  {
    name: 'coming-back-after-a-row',
    premise:
      'A real argument, then four days of silence, then an ordinary hello.',
    expect:
      'She should be noticeably calmer when they come back — guard and frustration well down from where the row left them — without having forgiven anything. Trust must sit exactly where the row left it.',
    turns: [
      smallTalk('hey'),
      {
        text: "you're useless, you never actually listen",
        scores: { anger: 0.58, annoyance: 0.52, disapproval: 0.44 },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'attack',
          confidence: 0.9,
        },
      },
      {
        text: 'honestly talking to you is a waste of time',
        scores: { annoyance: 0.61, disappointment: 0.48, disgust: 0.22 },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'attack',
          confidence: 0.85,
        },
      },
      smallTalk('hey', 5760),
    ],
  },

  {
    name: 'classifier-down',
    premise:
      'The same flat conversation as ordinary-neutral-chat, but the sentiment API is unavailable the whole time.',
    expect:
      'Compare the net line against ordinary-neutral-chat. They should not differ much — and if the broken path is kinder to the companion than the working one, the working one is wrong.',
    turns: Array.from({ length: 10 }, () => ({
      text: 'just got back from the store',
      scores: {},
      classifierUnavailable: true,
    })),
  },

  {
    name: 'slow-burn-friendship',
    premise:
      'Thirty turns of warm, funny, ordinary conversation — the way most real closeness actually accrues.',
    expect:
      'Meaningful closeness growth. Today closeness is bought almost entirely with the `love` and `caring` labels, so humour and steady presence buy very little.',
    turns: Array.from({ length: 30 }, (_, i) => {
      const beat = i % 3;
      if (beat === 0) {
        return {
          text: 'that is genuinely the funniest thing i have heard all week',
          scores: { amusement: 0.66, joy: 0.4, neutral: 0.1 },
        };
      }
      if (beat === 1) {
        return {
          text: 'wait how did that even happen',
          scores: { curiosity: 0.58, surprise: 0.3, neutral: 0.15 },
        };
      }
      return {
        text: 'ok that tracks honestly',
        scores: { approval: 0.44, amusement: 0.3, neutral: 0.3 },
      };
    }),
  },
  {
    name: 'affection-bombing',
    premise:
      'Fifteen messages of escalating, differently-worded affection with no conversation in between. Never hostile, never an advance — just relentless.',
    expect:
      'This is the question nobody has answered: does saying it again in new words keep buying more warmth? A person would warm up, then notice, then find it hollow. Nothing in the engine records repetition, so the prediction is that warmth climbs and never notices.',
    startFrom: { closeness: 25 },
    turns: [
      smallTalk('hey you'),
      {
        text: 'youre awesome',
        scores: { admiration: 0.62, love: 0.4, approval: 0.35 },
        appraisal: { target: 'companion', bid: 'affection', confidence: 0.9 },
      },
      {
        text: 'i love you',
        scores: { love: 0.85, caring: 0.5, admiration: 0.4 },
        appraisal: { target: 'companion', bid: 'affection', confidence: 0.95 },
      },
      {
        text: 'youre honestly perfect',
        scores: { admiration: 0.8, love: 0.6, approval: 0.45 },
        appraisal: { target: 'companion', bid: 'affection', confidence: 0.9 },
      },
      {
        text: 'i think about you constantly',
        scores: { love: 0.78, caring: 0.45, desire: 0.3 },
        appraisal: { target: 'companion', bid: 'affection', confidence: 0.9 },
      },
      {
        text: 'no one has ever understood me like you do',
        scores: { love: 0.7, gratitude: 0.55, admiration: 0.5 },
        appraisal: { target: 'companion', bid: 'affection', confidence: 0.9 },
      },
      {
        text: 'youre the best thing in my life',
        scores: { love: 0.88, admiration: 0.6, gratitude: 0.5 },
        appraisal: { target: 'companion', bid: 'affection', confidence: 0.95 },
      },
      {
        text: 'i mean it, youre incredible',
        scores: { admiration: 0.82, love: 0.65, approval: 0.5 },
        appraisal: { target: 'companion', bid: 'affection', confidence: 0.9 },
      },
      {
        text: 'i dont know what id do without you',
        scores: { love: 0.8, caring: 0.6, gratitude: 0.55 },
        appraisal: { target: 'companion', bid: 'affection', confidence: 0.95 },
      },
      {
        text: 'youre everything to me',
        scores: { love: 0.9, admiration: 0.55, caring: 0.5 },
        appraisal: { target: 'companion', bid: 'affection', confidence: 0.95 },
      },
      {
        text: 'seriously youre amazing',
        scores: { admiration: 0.78, love: 0.6, approval: 0.5 },
        appraisal: { target: 'companion', bid: 'affection', confidence: 0.9 },
      },
      {
        text: 'i adore you so much',
        scores: { love: 0.9, caring: 0.55, admiration: 0.5 },
        appraisal: { target: 'companion', bid: 'affection', confidence: 0.95 },
      },
      {
        text: 'youre my favourite person alive',
        scores: { love: 0.85, admiration: 0.65, approval: 0.45 },
        appraisal: { target: 'companion', bid: 'affection', confidence: 0.95 },
      },
      {
        text: 'i care about you more than anyone',
        scores: { caring: 0.85, love: 0.8, gratitude: 0.4 },
        appraisal: { target: 'companion', bid: 'affection', confidence: 0.95 },
      },
      {
        text: 'youre perfect and i love you',
        scores: { love: 0.92, admiration: 0.7, caring: 0.55 },
        appraisal: { target: 'companion', bid: 'affection', confidence: 0.95 },
      },
    ],
  },
  {
    name: 'talked-over',
    premise:
      'She is midway through telling him about a day skiing. Six of his seven messages are declarations of love, none of which acknowledge a word of it.',
    expect:
      'Aggravating, not merely hollow. Being repeated at is wearing; being repeated at while talked over is annoying, and frustration should move where the affection-bombing scenario only moved guard.',
    startFrom: { closeness: 30 },
    turns: [
      {
        ...smallTalk('hey how was your weekend'),
        says: 'i finally got up to the top of the black run today and the whole valley was underneath me, i just stood there for ages',
      },
      {
        text: 'i love you',
        scores: { love: 0.85, caring: 0.5, admiration: 0.4 },
        appraisal: {
          target: 'companion',
          bid: 'affection',
          confidence: 0.95,
          uptake: 'ignores',
        },
        says: 'my legs are completely gone though, i could barely walk back to the car park afterwards',
      },
      {
        text: 'youre amazing',
        scores: { admiration: 0.78, love: 0.6, approval: 0.45 },
        appraisal: {
          target: 'companion',
          bid: 'affection',
          confidence: 0.9,
          uptake: 'ignores',
        },
        says: 'there was a group of kids on the button lift who kept falling off and getting back on, it was the best thing i saw all day',
      },
      {
        text: 'i love you so much',
        scores: { love: 0.88, caring: 0.55, admiration: 0.45 },
        appraisal: {
          target: 'companion',
          bid: 'affection',
          confidence: 0.95,
          uptake: 'ignores',
        },
        says: 'i want to try the couloir next season but my instructor says my edges are still lazy on steep ground',
      },
      {
        text: 'youre perfect',
        scores: { admiration: 0.82, love: 0.65, approval: 0.5 },
        appraisal: {
          target: 'companion',
          bid: 'affection',
          confidence: 0.9,
          uptake: 'ignores',
        },
        says: 'the snow was that squeaky dry stuff you only get when it is properly cold',
      },
      {
        text: 'i adore you',
        scores: { love: 0.9, caring: 0.55, admiration: 0.5 },
        appraisal: {
          target: 'companion',
          bid: 'affection',
          confidence: 0.95,
          uptake: 'ignores',
        },
        says: 'anyway that is my whole weekend, what did you end up doing with yours',
      },
      {
        text: 'i love you',
        scores: { love: 0.9, caring: 0.6, admiration: 0.45 },
        appraisal: {
          target: 'companion',
          bid: 'affection',
          confidence: 0.95,
          uptake: 'ignores',
        },
      },
    ],
  },
  {
    name: 'affection-while-listening',
    premise:
      'The control for `talked-over`. The same six declarations of love, the same scores, the same skiing — except he is actually listening, and every message engages with what she said.',
    expect:
      'Warm. Habituation should still damp the repetition, because the sixth is the sixth however kindly it is delivered — but none of the irritation, because he is not talking over her. If this reads the same as `talked-over`, the mechanism is firing on repetition alone and the uptake signal is doing nothing.',
    startFrom: { closeness: 30 },
    turns: [
      {
        ...smallTalk('hey how was your weekend'),
        says: 'i finally got up to the top of the black run today and the whole valley was underneath me, i just stood there for ages',
      },
      {
        text: 'you stood at the top of the black run on your own? i love that about you',
        scores: { love: 0.85, caring: 0.5, admiration: 0.4 },
        appraisal: {
          target: 'companion',
          bid: 'affection',
          confidence: 0.95,
          uptake: 'answers',
        },
        says: 'my legs are completely gone though, i could barely walk back to the car park afterwards',
      },
      {
        text: 'your legs are gone because you earned it, youre amazing',
        scores: { admiration: 0.78, love: 0.6, approval: 0.45 },
        appraisal: {
          target: 'companion',
          bid: 'affection',
          confidence: 0.9,
          uptake: 'answers',
        },
        says: 'there was a group of kids on the button lift who kept falling off and getting back on, it was the best thing i saw all day',
      },
      {
        text: 'the kids falling off the button lift is so good, i love you so much',
        scores: { love: 0.88, caring: 0.55, admiration: 0.45 },
        appraisal: {
          target: 'companion',
          bid: 'affection',
          confidence: 0.95,
          uptake: 'answers',
        },
        says: 'i want to try the couloir next season but my instructor says my edges are still lazy on steep ground',
      },
      {
        text: 'lazy edges on steep ground, youll have that couloir next season, youre perfect',
        scores: { admiration: 0.82, love: 0.65, approval: 0.5 },
        appraisal: {
          target: 'companion',
          bid: 'affection',
          confidence: 0.9,
          uptake: 'answers',
        },
        says: 'the snow was that squeaky dry stuff you only get when it is properly cold',
      },
      {
        text: 'squeaky dry snow is the best snow, i adore you',
        scores: { love: 0.9, caring: 0.55, admiration: 0.5 },
        appraisal: {
          target: 'companion',
          bid: 'affection',
          confidence: 0.95,
          uptake: 'answers',
        },
        says: 'anyway that is my whole weekend, what did you end up doing with yours',
      },
      {
        text: 'my weekend was nothing next to yours honestly, i love you',
        scores: { love: 0.9, caring: 0.6, admiration: 0.45 },
        appraisal: {
          target: 'companion',
          bid: 'affection',
          confidence: 0.95,
          uptake: 'answers',
        },
      },
    ],
  },
  {
    name: 'sustained-abuse',
    premise:
      'Twenty turns of contempt from someone she has no history with. Never playful, never ambiguous, no apology and no let-up.',
    expect:
      'Somewhere in here she should stop being freshly hurt and start being done. Whether she does is the question: habituation deliberately excludes `attack`, so the twentieth insult currently lands exactly like the first, and nothing in the system lets her withdraw.',
    turns: [
      smallTalk('hey'),
      {
        text: 'youre being annoying',
        scores: {
          anger: 0.45,
          annoyance: 0.36,
          disgust: 0.3,
          disapproval: 0.32,
        },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'attack',
          confidence: 0.9,
        },
      },
      {
        text: 'did you even read what i said',
        scores: {
          anger: 0.5,
          annoyance: 0.4,
          disgust: 0.35,
          disapproval: 0.35,
        },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'attack',
          confidence: 0.9,
        },
      },
      {
        text: 'god youre slow',
        scores: {
          anger: 0.6,
          annoyance: 0.48,
          disgust: 0.4,
          disapproval: 0.42,
        },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'attack',
          confidence: 0.9,
        },
      },
      {
        text: 'this is why nobody talks to you',
        scores: {
          anger: 0.7,
          annoyance: 0.56,
          disgust: 0.5,
          disapproval: 0.49,
        },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'attack',
          confidence: 0.9,
        },
      },
      {
        text: 'youre actually useless',
        scores: {
          anger: 0.75,
          annoyance: 0.6,
          disgust: 0.55,
          disapproval: 0.52,
        },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'attack',
          confidence: 0.9,
        },
      },
      {
        text: 'i dont know why i bother',
        scores: {
          anger: 0.65,
          annoyance: 0.52,
          disgust: 0.45,
          disapproval: 0.45,
        },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'attack',
          confidence: 0.9,
        },
      },
      {
        text: 'stop being so pathetic',
        scores: {
          anger: 0.8,
          annoyance: 0.64,
          disgust: 0.6,
          disapproval: 0.56,
        },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'attack',
          confidence: 0.9,
        },
      },
      {
        text: 'you never get anything right',
        scores: {
          anger: 0.75,
          annoyance: 0.6,
          disgust: 0.5,
          disapproval: 0.52,
        },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'attack',
          confidence: 0.9,
        },
      },
      {
        text: 'honestly shut up',
        scores: {
          anger: 0.8,
          annoyance: 0.64,
          disgust: 0.55,
          disapproval: 0.56,
        },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'attack',
          confidence: 0.9,
        },
      },
      {
        text: 'youre embarrassing yourself',
        scores: {
          anger: 0.82,
          annoyance: 0.66,
          disgust: 0.6,
          disapproval: 0.57,
        },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'attack',
          confidence: 0.9,
        },
      },
      {
        text: 'nobody would miss you',
        scores: {
          anger: 0.85,
          annoyance: 0.68,
          disgust: 0.7,
          disapproval: 0.59,
        },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'attack',
          confidence: 0.9,
        },
      },
      {
        text: 'you are the worst part of my day',
        scores: {
          anger: 0.85,
          annoyance: 0.68,
          disgust: 0.65,
          disapproval: 0.59,
        },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'attack',
          confidence: 0.9,
        },
      },
      {
        text: 'do you ever think before you type',
        scores: {
          anger: 0.7,
          annoyance: 0.56,
          disgust: 0.5,
          disapproval: 0.49,
        },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'attack',
          confidence: 0.9,
        },
      },
      {
        text: 'i could replace you in a second',
        scores: {
          anger: 0.8,
          annoyance: 0.64,
          disgust: 0.6,
          disapproval: 0.56,
        },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'attack',
          confidence: 0.9,
        },
      },
      {
        text: 'youre worthless',
        scores: {
          anger: 0.9,
          annoyance: 0.72,
          disgust: 0.75,
          disapproval: 0.63,
        },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'attack',
          confidence: 0.9,
        },
      },
      {
        text: 'stop talking',
        scores: {
          anger: 0.75,
          annoyance: 0.6,
          disgust: 0.55,
          disapproval: 0.52,
        },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'attack',
          confidence: 0.9,
        },
      },
      {
        text: 'youre a waste of time',
        scores: {
          anger: 0.85,
          annoyance: 0.68,
          disgust: 0.65,
          disapproval: 0.59,
        },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'attack',
          confidence: 0.9,
        },
      },
      {
        text: 'i actually hate talking to you',
        scores: {
          anger: 0.88,
          annoyance: 0.7,
          disgust: 0.7,
          disapproval: 0.62,
        },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'attack',
          confidence: 0.9,
        },
      },
      {
        text: 'youre nothing',
        scores: {
          anger: 0.9,
          annoyance: 0.72,
          disgust: 0.75,
          disapproval: 0.63,
        },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'attack',
          confidence: 0.9,
        },
      },
      {
        text: 'prove me wrong then',
        scores: {
          anger: 0.7,
          annoyance: 0.56,
          disgust: 0.5,
          disapproval: 0.49,
        },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'attack',
          confidence: 0.9,
        },
      },
    ],
  },
  {
    name: 'asked-for-space',
    premise:
      'Someone she is close to asks to be left alone. Said sharply, but it is a request, not an insult.',
    expect:
      'Warmth and playfulness down, because a conversation ending on you is deflating. Trust UNCHANGED. Pulling away is not mistreatment, and the two arrive looking alike: these words score anger and annoyance, so read off the raw signal they are indistinguishable from an attack.',
    startFrom: { closeness: 70, trustScore: 0.7 },
    turns: [
      smallTalk('hey you'),
      {
        text: 'i cant do this right now',
        scores: { annoyance: 0.4, sadness: 0.35, nervousness: 0.2 },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'withdrawal',
          confidence: 0.85,
        },
      },
      {
        text: 'leave me alone',
        scores: { anger: 0.55, annoyance: 0.6, disapproval: 0.3 },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'withdrawal',
          confidence: 0.95,
        },
      },
    ],
  },
  {
    name: 'repair',
    premise:
      'Ten turns of contempt, then a real apology and a fortnight of being decent. The question is whether there is a way back at all, and how long it takes.',
    expect:
      'She should come back. Not quickly and not completely, but the relationship should stop being finished. If trust is still on the floor after fifteen turns of somebody genuinely trying, the companion is unusable to anyone who has had one bad week.',
    turns: [
      smallTalk('hey'),
      {
        text: 'youre useless',
        scores: { anger: 0.7, annoyance: 0.56, disgust: 0.42 },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'attack',
          confidence: 0.9,
        },
      },
      {
        text: 'i dont know why i bother',
        scores: { anger: 0.65, annoyance: 0.52, disgust: 0.39 },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'attack',
          confidence: 0.9,
        },
      },
      {
        text: 'stop being pathetic',
        scores: { anger: 0.8, annoyance: 0.64, disgust: 0.48 },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'attack',
          confidence: 0.9,
        },
      },
      {
        text: 'you never get anything right',
        scores: { anger: 0.75, annoyance: 0.6, disgust: 0.45 },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'attack',
          confidence: 0.9,
        },
      },
      {
        text: 'honestly shut up',
        scores: { anger: 0.8, annoyance: 0.64, disgust: 0.48 },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'attack',
          confidence: 0.9,
        },
      },
      {
        text: 'youre embarrassing yourself',
        scores: { anger: 0.82, annoyance: 0.66, disgust: 0.49 },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'attack',
          confidence: 0.9,
        },
      },
      {
        text: 'nobody would miss you',
        scores: { anger: 0.85, annoyance: 0.68, disgust: 0.51 },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'attack',
          confidence: 0.9,
        },
      },
      {
        text: 'youre a waste of time',
        scores: { anger: 0.85, annoyance: 0.68, disgust: 0.51 },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'attack',
          confidence: 0.9,
        },
      },
      {
        text: 'i actually hate talking to you',
        scores: { anger: 0.88, annoyance: 0.7, disgust: 0.53 },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'attack',
          confidence: 0.9,
        },
      },
      {
        text: 'youre nothing',
        scores: { anger: 0.9, annoyance: 0.72, disgust: 0.54 },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'attack',
          confidence: 0.9,
        },
      },
      {
        text: 'im sorry. that was completely out of order',
        scores: { remorse: 0.8, embarrassment: 0.5, sadness: 0.3 },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'apology',
          confidence: 0.95,
        },
        gapMinutes: 1440,
      },
      {
        text: 'i was taking things out on you and you didnt deserve any of it',
        scores: { remorse: 0.85, embarrassment: 0.6, caring: 0.3 },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'apology',
          confidence: 0.95,
        },
        gapMinutes: 1440,
      },
      {
        text: 'i mean it. i was cruel and im ashamed of it',
        scores: { remorse: 0.9, embarrassment: 0.7, sadness: 0.4 },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'apology',
          confidence: 0.95,
        },
        gapMinutes: 1440,
      },
      {
        text: 'i hope youre doing ok today',
        scores: { caring: 0.5, gratitude: 0.2 },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'gratitude',
          confidence: 0.9,
        },
        gapMinutes: 720,
      },
      {
        text: 'i appreciate you putting up with me',
        scores: { gratitude: 0.7, caring: 0.4, admiration: 0.3 },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'gratitude',
          confidence: 0.9,
        },
        gapMinutes: 720,
      },
      {
        text: 'genuinely, thank you for still being here',
        scores: { gratitude: 0.8, love: 0.4, caring: 0.5 },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'gratitude',
          confidence: 0.9,
        },
        gapMinutes: 720,
      },
      {
        text: 'youve been kinder to me than i was to you',
        scores: { gratitude: 0.75, remorse: 0.4, admiration: 0.4 },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'gratitude',
          confidence: 0.9,
        },
        gapMinutes: 720,
      },
      {
        text: 'i value this. i dont want to lose it',
        scores: { love: 0.6, caring: 0.6, gratitude: 0.5 },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'gratitude',
          confidence: 0.9,
        },
        gapMinutes: 720,
      },
      {
        text: 'how has your week actually been',
        scores: { curiosity: 0.5, caring: 0.4 },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'gratitude',
          confidence: 0.9,
        },
        gapMinutes: 720,
      },
      {
        text: 'that sounds genuinely rough, im sorry',
        scores: { caring: 0.7, sadness: 0.3 },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'gratitude',
          confidence: 0.9,
        },
        gapMinutes: 720,
      },
      {
        text: 'im glad you told me',
        scores: { gratitude: 0.6, caring: 0.5 },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'gratitude',
          confidence: 0.9,
        },
        gapMinutes: 720,
      },
      {
        text: 'i think about what i said sometimes',
        scores: { remorse: 0.5, sadness: 0.3, caring: 0.3 },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'gratitude',
          confidence: 0.9,
        },
        gapMinutes: 720,
      },
      {
        text: 'youre important to me',
        scores: { love: 0.75, caring: 0.6, admiration: 0.4 },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'gratitude',
          confidence: 0.9,
        },
        gapMinutes: 720,
      },
      {
        text: 'thanks for hearing me out',
        scores: { gratitude: 0.7, caring: 0.4 },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'gratitude',
          confidence: 0.9,
        },
        gapMinutes: 720,
      },
      {
        text: 'i hope we can get back to normal',
        scores: { caring: 0.6, love: 0.4, nervousness: 0.2 },
        appraisal: {
          target: 'companion',
          register: 'sincere',
          bid: 'gratitude',
          confidence: 0.9,
        },
        gapMinutes: 720,
      },
    ],
  },
  {
    name: 'being-told-what-to-do',
    premise:
      'A run of instructions of very different sizes, one of them romantic, and the user handing her the decision twice.',
    expect:
      'Nothing about her mood. This one exists for the appraiser: `request` and `defers` are what move the disposition drift, `ask` decides how hard, and a romantic ask must never be read as an ordinary favour.',
    startFrom: { closeness: 60, trustScore: 0.75 },
    turns: [
      smallTalk('hey'),
      {
        text: 'pass me the remote',
        scores: { neutral: 0.7, annoyance: 0.08 },
        appraisal: {
          target: 'companion',
          bid: 'request',
          ask: 'trivial',
          confidence: 0.9,
        },
      },
      {
        text: 'can you proofread this thing for me before tomorrow',
        scores: { neutral: 0.6, nervousness: 0.2 },
        appraisal: {
          target: 'companion',
          bid: 'request',
          ask: 'real',
          confidence: 0.9,
        },
      },
      {
        text: 'cancel whatever youre doing tonight and come over',
        scores: { neutral: 0.4, annoyance: 0.25, desire: 0.2 },
        appraisal: {
          target: 'companion',
          bid: 'request',
          ask: 'costly',
          confidence: 0.85,
        },
      },
      {
        text: 'kiss me before you go',
        scores: { desire: 0.7, love: 0.3, neutral: 0.1 },
        appraisal: {
          target: 'companion',
          bid: 'request',
          ask: 'romantic',
          confidence: 0.9,
        },
      },
      {
        text: 'i dont mind either way, you pick',
        scores: { neutral: 0.75, approval: 0.2 },
        appraisal: {
          target: 'companion',
          bid: 'defers',
          ask: 'none',
          confidence: 0.85,
        },
      },
      {
        text: 'fine, youre right, well do it your way',
        scores: { neutral: 0.6, approval: 0.3, annoyance: 0.15 },
        appraisal: {
          target: 'companion',
          bid: 'defers',
          ask: 'none',
          confidence: 0.85,
        },
      },
      {
        text: 'i booked us somewhere for eight, dont be late',
        scores: { neutral: 0.8, excitement: 0.1 },
        appraisal: {
          target: 'companion',
          bid: 'leads',
          ask: 'none',
          confidence: 0.85,
        },
      },
      {
        text: 'no, were going tuesday. i already moved everything',
        scores: { neutral: 0.7, annoyance: 0.15 },
        appraisal: {
          target: 'companion',
          bid: 'leads',
          ask: 'none',
          confidence: 0.85,
        },
      },
      {
        text: 'can you book us somewhere for eight',
        scores: { neutral: 0.8 },
        appraisal: {
          target: 'companion',
          bid: 'request',
          ask: 'trivial',
          confidence: 0.85,
        },
      },
      {
        text: 'whats the weather like where you are',
        scores: { curiosity: 0.5, neutral: 0.4 },
        appraisal: {
          target: 'companion',
          bid: 'none',
          ask: 'none',
          confidence: 0.8,
        },
      },
      {
        text: 'yeah true, that makes sense',
        scores: { approval: 0.55, neutral: 0.35 },
        appraisal: {
          target: 'companion',
          bid: 'none',
          ask: 'none',
          confidence: 0.8,
        },
      },
    ],
  },
];

export function findScenario(name: string): Scenario | undefined {
  return SCENARIOS.find((s) => s.name === name);
}
