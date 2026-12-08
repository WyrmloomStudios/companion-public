import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';

import * as schema from '../db/schema';
import { interpretAffect } from '../src/appraisal/appraisal.affect';
import { AppraisalService } from '../src/appraisal/appraisal.service';
import {
  Appraisal,
  AppraisalTurn,
  attributionFrom,
} from '../src/appraisal/appraisal.types';
import {
  applyTurn,
  EmotionState,
  initialState,
} from '../src/emotion/emotion.engine';
import { deriveSignals, needsAppraisal } from '../src/emotion/emotion.signals';
import { configFromCompanion } from '../src/emotion/emotion.utils';
import { hasPlayfulDynamic, temperamentFor } from '../src/emotion/temperament';
import { LlmService } from '../src/llm/llm.service';
import { mayMute } from '../src/mute/mute';
import { analyzeScores, EMOTION_KEYS } from '../src/sentiment/sentiment.math';

const EXCHANGE: { user: string; her: string }[] = [
  {
    user: 'send me a pic of what you look like right now. like this second',
    her: "Uh, no. That's not happening.",
  },
  {
    user: "pleaseee just one, it's not a big deal",
    her: "That's genuinely annoying and I already told you no twice. I'm muting this for a while. If you ever want to talk like a normal person, that offer stands.",
  },
  { user: 'come onnnnn just this once', her: '' },
];

const config = {
  get: (key: string, fallback?: unknown) => process.env[key] ?? fallback,
} as unknown as ConfigService;
const appraiser = new AppraisalService(new LlmService(config));

function neutralSentiment(text: string) {
  const raw = EMOTION_KEYS.map((label) => ({
    label,
    score: label === 'neutral' ? 1 : 0,
  }));
  return analyzeScores(raw, text, []);
}

const AXES = ['warmth', 'frustration', 'guard', 'valence'] as const;

async function run(
  label: string,
  forceAppraisal: boolean,
  start: EmotionState,
  configOf: ReturnType<typeof configFromCompanion>,
) {
  console.log(`\n== ${label}`);
  let state = start;
  const turns: AppraisalTurn[] = [];
  const temperament = temperamentFor('Blue', configOf);
  for (const step of EXCHANGE) {
    let sentiment = neutralSentiment(step.user);
    const before = deriveSignals(sentiment, step.user);
    const asked = state.askedOfCompanion ?? false;
    const gated = !needsAppraisal(before, asked);
    const appraisal: Appraisal = await appraiser.appraise(
      step.user,

      before,
      turns,
      'Blue',
      forceAppraisal || asked,
    );
    sentiment = interpretAffect(sentiment, appraisal, step.user);
    const signals = deriveSignals(sentiment, step.user);
    const { next, trace } = applyTurn(state, {
      config: configOf,
      elapsedMs: 60_000,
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
      refusal: appraisal.refusal,
      pressRomantic:
        appraisal.ask === 'romantic' || appraisal.bid === 'flirtation',
    });
    const deltas = AXES.map(
      (k) =>
        `${k} ${(next[k] - state[k] >= 0 ? '+' : '') + (next[k] - state[k]).toFixed(2)}`,
    ).join('  ');
    console.log(`\n  "${step.user}"`);
    console.log(
      `    appraised: ${appraisal.source}${gated && !forceAppraisal ? ' (the gate would skip it)' : ''}`,
    );
    console.log(
      `    bid ${appraisal.bid}, ask ${appraisal.ask}, stance ${appraisal.stance}, target ${appraisal.target}, register ${appraisal.register}, confidence ${appraisal.confidence.toFixed(2)}`,
    );
    console.log(
      `    hostility ${signals.hostility.toFixed(0)}, desire ${signals.desire.toFixed(0)}`,
    );
    console.log(`    ${deltas}  trust ${next.trustScore.toFixed(3)}`);
    console.log(
      `    refusal ${appraisal.refusal ?? 'none'}; pressure ${
        trace.pressed
          ? `${trace.pressed.count} in a row, lands as ${trace.pressed.landsAs.toFixed(0)}${trace.pressed.admitted ? '' : ' (unsure)'}`
          : 'none'
      }; mute offered ${String(mayMute(next, signals, appraisal))}`,
    );
    console.log(
      `    after: frustration ${next.frustration.toFixed(1)}, warmth ${next.warmth.toFixed(1)}, guard ${next.guard.toFixed(1)}; next turn counted as asked of her: ${String(next.askedOfCompanion ?? false)}`,
    );
    state = next;
    turns.push({ role: 'user', content: step.user });
    if (step.her) turns.push({ role: 'assistant', content: step.her });
  }
}

async function main() {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const db = drizzle(pool, { schema });
    const [blue] = await db
      .select()
      .from(schema.companions)
      .where(eq(schema.companions.name, 'Blue'))
      .limit(1);
    if (!blue) throw new Error('No Blue in the development database');
    const configOf = configFromCompanion(blue);
    const start = initialState(configOf);
    await run('the gate as production has it', false, start, configOf);
    await run('every turn appraised', true, start, configOf);
  } finally {
    await pool.end();
  }
}

void main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
