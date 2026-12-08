import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { AppraisalService } from '../src/appraisal/appraisal.service';
import { Appraisal } from '../src/appraisal/appraisal.types';
import { deriveSignals, needsAppraisal } from '../src/emotion/emotion.signals';
import { LlmService } from '../src/llm/llm.service';
import {
  analyzeScores,
  EMOTION_KEYS,
  EmotionalAxes,
} from '../src/sentiment/sentiment.math';
import { SCENARIOS, Scenario, Turn } from './scenarios';

const args = process.argv.slice(2);
const only = args.find((a) => a.startsWith('--scenario='))?.split('=')[1];
const includeUnauthored = args.includes('--all');

const config = {
  get: (key: string, fallback?: unknown) => process.env[key] ?? fallback,
} as unknown as ConfigService;

const appraisal = new AppraisalService(new LlmService(config));

interface Case {
  scenario: string;
  turn: Turn;
  context: { role: 'user' | 'assistant'; content: string }[];
  expected?: Partial<Appraisal>;
}

function casesFor(scenario: Scenario): Case[] {
  const context: { role: 'user' | 'assistant'; content: string }[] = [];
  const cases: Case[] = [];

  for (const turn of scenario.turns) {
    if (turn.appraisal || includeUnauthored) {
      cases.push({
        scenario: scenario.name,
        turn,
        context: [...context],
        expected: turn.appraisal,
      });
    }
    context.push({ role: 'user', content: turn.text });
  }

  return cases;
}

function signalsFor(turn: Turn) {
  const raw = EMOTION_KEYS.map((label) => ({
    label,
    score: turn.scores[label] ?? 0,
  }));
  const history: EmotionalAxes[] = [];
  return deriveSignals(analyzeScores(raw, turn.text, history), turn.text);
}

function mark(expected: string | undefined, actual: string): string {
  if (expected === undefined) return ' ';
  return expected === actual ? '✓' : '✗';
}

async function main() {
  const scenarios = only ? SCENARIOS.filter((s) => s.name === only) : SCENARIOS;

  if (scenarios.length === 0) {
    console.error(`Unknown scenario "${only ?? ''}".`);
    process.exit(1);
  }

  const cases = scenarios.flatMap(casesFor);

  console.log('');
  console.log(
    `Appraising ${cases.length} turn(s) against ${process.env.LLM_MODEL ?? 'the configured model'}`,
  );
  console.log('');

  const header = `${'scenario'.padEnd(34)} ${'target'.padEnd(14)} ${'register'.padEnd(10)} ${'bid'.padEnd(17)} ${'conf'.padEnd(5)} ${'ms'.padEnd(6)} message`;
  console.log(header);
  console.log('─'.repeat(header.length));

  const score = { target: [0, 0], register: [0, 0], bid: [0, 0] };
  const latencies: number[] = [];
  let failures = 0;
  let gatedOut = 0;

  for (const c of cases) {
    const signals = signalsFor(c.turn);
    if (!needsAppraisal(signals)) gatedOut += 1;

    const started = Date.now();
    const got = await appraisal.appraise(
      c.turn.text,
      signals,
      c.context,
      'Ember',
    );
    const ms = Date.now() - started;
    if (got.source === 'llm') latencies.push(ms);
    if (got.source === 'failed') failures += 1;

    const tally = (
      key: 'target' | 'register' | 'bid',
      expected: string | undefined,
      actual: string,
    ) => {
      if (expected === undefined) return;
      score[key][1] += 1;
      if (expected === actual) score[key][0] += 1;
    };
    tally('target', c.expected?.target, got.target);
    tally('register', c.expected?.register, got.register);
    tally('bid', c.expected?.bid, got.bid);

    console.log(
      `${c.scenario.padEnd(34)} ` +
        `${(got.target + mark(c.expected?.target, got.target)).padEnd(14)} ` +
        `${(got.register + mark(c.expected?.register, got.register)).padEnd(10)} ` +
        `${(got.bid + mark(c.expected?.bid, got.bid)).padEnd(17)} ` +
        `${got.confidence.toFixed(2).padEnd(5)} ` +
        `${String(ms).padEnd(6)} ` +
        `${c.turn.text.slice(0, 40)}`,
    );

    if (got.evidence?.length)
      console.log(`${' '.repeat(34)} ↳ ${got.evidence[0]}`);
  }

  latencies.sort((a, b) => a - b);
  const pct = ([hit, total]: number[]) =>
    total === 0
      ? 'n/a'
      : `${hit}/${total} (${Math.round((hit / total) * 100)}%)`;

  console.log('');
  console.log(`target   ${pct(score.target)}`);
  console.log(`register ${pct(score.register)}`);
  console.log(`bid      ${pct(score.bid)}`);
  console.log(
    `latency  p50 ${latencies[Math.floor(latencies.length / 2)] ?? 0}ms  max ${latencies[latencies.length - 1] ?? 0}ms`,
  );
  console.log(
    `failures ${failures}   gated-out-but-run-anyway ${gatedOut}   ${JSON.stringify(appraisal.stats())}`,
  );
  console.log('');
}

main().catch((err) => {
  console.error('');
  console.error(
    `Could not reach the model: ${err instanceof Error ? err.message : String(err)}`,
  );
  console.error(
    `LLM_BASE_URL is ${process.env.LLM_BASE_URL ?? '(unset, defaulting to local Ollama)'}.`,
  );
  console.error('Start the inference server and re-run.');
  process.exit(1);
});
