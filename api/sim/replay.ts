import {
  deriveAppraisal,
  deriveUptake,
} from '../src/appraisal/appraisal.heuristic';
import {
  Appraisal,
  AppraisalTurn,
  attributionFrom,
} from '../src/appraisal/appraisal.types';
import {
  applyTurn,
  EmotionState,
  initialState,
  TurnTrace,
} from '../src/emotion/emotion.engine';
import { deriveSignals } from '../src/emotion/emotion.signals';
import { hasPlayfulDynamic, temperamentFor } from '../src/emotion/temperament';
import {
  analyzeScores,
  EMOTION_KEYS,
  EmotionalAxes,
  EmotionScores,
  neutralResult,
  SentimentResult,
} from '../src/sentiment/sentiment.math';
import { Personality } from './personalities';
import { Scenario, Turn } from './scenarios';
import { interpretAffect } from '../src/appraisal/appraisal.affect';

export const DEFAULT_GAP_MINUTES = 0.75;

const WINDOW_SIZE = 5;

export interface TurnRecord {
  turn: Turn;
  sentiment: SentimentResult;
  appraisal: Appraisal;
  state: EmotionState;
  trace: TurnTrace;
}

export interface Replay {
  initial: EmotionState;
  records: TurnRecord[];
  final: EmotionState;
}

export function replay(scenario: Scenario, personality: Personality): Replay {
  const window: EmotionalAxes[] = [];
  const initial = {
    ...initialState(personality.config),
    ...scenario.startFrom,
  };
  let state = initial;
  const records: TurnRecord[] = [];

  const priorTurns: AppraisalTurn[] = [];

  for (const turn of scenario.turns) {
    let sentiment = turn.classifierUnavailable
      ? neutralResult()
      : analyzeScores(toModelOutput(turn.scores), turn.text, window);

    const appraisal: Appraisal = {
      ...deriveAppraisal(turn.text, sentiment, priorTurns),
      ...turn.appraisal,
    };

    if (!turn.appraisal?.uptake) {
      appraisal.uptake = deriveUptake(
        turn.text,
        appraisal.target === 'companion' ? appraisal.bid : 'none',
        priorTurns,
      );
    }
    priorTurns.push({ role: 'user', content: turn.text });

    if (turn.says) priorTurns.push({ role: 'assistant', content: turn.says });

    sentiment = interpretAffect(sentiment, appraisal, turn.text);
    if (!turn.classifierUnavailable) {
      window.push(sentiment.axes);
      if (window.length > WINDOW_SIZE) window.shift();
    }
    const signals = deriveSignals(sentiment, turn.text);
    const temperament = temperamentFor(personality.name, personality.config);
    const elapsedMs = (turn.gapMinutes ?? DEFAULT_GAP_MINUTES) * 60 * 1000;

    const { next, trace } = applyTurn(state, {
      config: personality.config,
      elapsedMs,
      temperament,
      sentiment,
      signals,
      attribution: attributionFrom(
        appraisal,
        hasPlayfulDynamic(state.closeness),
      ),
      bid: appraisal.bid,
      uptake: appraisal.uptake,
      stance: appraisal.stance,
      ask: appraisal.ask,
      repair: appraisal.repair,
    });

    state = next;
    records.push({ turn, sentiment, appraisal, state, trace });
  }

  return { initial, records, final: state };
}

export function toModelOutput(
  scores: Partial<EmotionScores>,
): Array<{ label: string; score: number }> {
  return EMOTION_KEYS.map((label) => ({ label, score: scores[label] ?? 0 }));
}

export function netDelta(run: Replay): Record<string, number> {
  const delta = {} as Record<string, number>;

  for (const key of Object.keys(run.initial) as (keyof EmotionState)[]) {
    const before = run.initial[key];
    const after = run.final[key];
    if (typeof before === 'number' && typeof after === 'number') {
      delta[key] = after - before;
    }
  }

  return delta;
}
