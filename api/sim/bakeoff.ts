import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { ConfigService } from '@nestjs/config';
import { AppraisalService } from '../src/appraisal/appraisal.service';
import { Appraisal } from '../src/appraisal/appraisal.types';
import { deriveSignals } from '../src/emotion/emotion.signals';
import { LlmService } from '../src/llm/llm.service';
import { analyzeScores } from '../src/sentiment/sentiment.math';
import { toModelOutput } from './replay';
import { SCENARIOS, Turn } from './scenarios';

const args = process.argv.slice(2);
const flag = (name: string) =>
  args
    .find((a) => a.startsWith(`--${name}=`))
    ?.split('=')
    .slice(1)
    .join('=');

const models = (flag('models') ?? '').split(',').filter(Boolean);
const baseURL = flag('base');
const apiKey = flag('key');
const sarcasmPath = flag('sarcasm');

const only = flag('only');

if (models.length === 0) {
  console.error('Give it something to compare:');
  console.error('  npm run sim:bakeoff -- --models=model-a,model-b');
  process.exit(1);
}

interface Case {
  label: string;
  message: string;
  context: { role: 'user' | 'assistant'; content: string }[];

  scores: Turn['scores'];
  expected: Partial<Appraisal>;
}

function authoredCases(): Case[] {
  const cases: Case[] = [];

  for (const scenario of SCENARIOS) {
    if (only && !scenario.name.includes(only)) continue;
    const context: Case['context'] = [];
    for (const turn of scenario.turns) {
      if (turn.appraisal) {
        cases.push({
          label: scenario.name,
          message: turn.text,
          context: [...context],
          scores: turn.scores,
          expected: turn.appraisal,
        });
      }
      context.push({ role: 'user', content: turn.text });

      if (turn.says) context.push({ role: 'assistant', content: turn.says });
    }
  }

  return cases;
}

function sarcasmCases(path: string): Case[] {
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.trim())
    .map((line, index) => {
      const row = JSON.parse(line) as {
        text: string;
        label: string;
        context?: string[];
      };
      return {
        label: `sarcasm:${index}`,
        message: row.text,
        context: (row.context ?? []).map((content) => ({
          role: 'user' as const,
          content,
        })),

        scores: {},
        expected: { register: row.label as Appraisal['register'] },
      };
    });
}

interface Tally {
  hit: number;
  total: number;
}

interface Result {
  model: string;
  target: Tally;
  register: Tally;
  bid: Tally;
  uptake: Tally;
  ask: Tally;
  stance: Tally;

  malformed: number;

  unavailable: number;

  skipped: number;

  refused: { label: string; message: string; why: Appraisal['source'] }[];

  misses: {
    field: string;
    label: string;
    message: string;
    expected: string;
    got: string;
  }[];
  latencies: number[];
}

function score(result: Tally): string {
  if (result.total === 0) return '     -';
  return `${Math.round((result.hit / result.total) * 100)}%`.padStart(6);
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
}

function appraiserFor(model: string): AppraisalService {
  const env: Record<string, string | undefined> = {
    APPRAISAL_MODEL: model,
    APPRAISAL_BASE_URL: baseURL ?? process.env.LLM_BASE_URL,
    APPRAISAL_API_KEY: apiKey ?? process.env.LLM_API_KEY,
    LLM_BASE_URL: process.env.LLM_BASE_URL,
    LLM_MODEL: process.env.LLM_MODEL,
  };

  const config = {
    get: (key: string, fallback?: unknown) => env[key] ?? fallback,
  } as unknown as ConfigService;

  return new AppraisalService(new LlmService(config));
}

async function evaluate(model: string, cases: Case[]): Promise<Result> {
  const appraisal = appraiserFor(model);
  const result: Result = {
    model,
    target: { hit: 0, total: 0 },
    register: { hit: 0, total: 0 },
    bid: { hit: 0, total: 0 },
    uptake: { hit: 0, total: 0 },
    ask: { hit: 0, total: 0 },
    stance: { hit: 0, total: 0 },
    malformed: 0,
    unavailable: 0,
    skipped: 0,
    refused: [],
    misses: [],
    latencies: [],
  };

  for (const testCase of cases) {
    const sentiment = analyzeScores(
      toModelOutput(testCase.scores),
      testCase.message,
      [],
    );

    const signals = {
      ...deriveSignals(sentiment, testCase.message),
      observed: true,
    };

    const started = Date.now();
    const got = await appraisal.appraise(
      testCase.message,
      signals,
      testCase.context,
      'Ember',
    );
    result.latencies.push(Date.now() - started);

    if (got.source !== 'llm') {
      if (got.source === 'unavailable') result.unavailable += 1;
      else if (got.source === 'skipped') result.skipped += 1;
      else result.malformed += 1;
      result.refused.push({
        label: testCase.label,
        message: testCase.message,
        why: got.source,
      });
      continue;
    }

    const check = (
      key: 'target' | 'register' | 'bid' | 'uptake' | 'ask' | 'stance',
      expected: string | undefined,
    ) => {
      if (expected === undefined) return;
      result[key].total += 1;
      if (got[key] === expected) {
        result[key].hit += 1;
        return;
      }
      result.misses.push({
        field: key,
        label: testCase.label,
        message: testCase.message,
        expected,
        got: String(got[key]),
      });
    };

    check('target', testCase.expected.target);
    check('register', testCase.expected.register);
    check('bid', testCase.expected.bid);
    check('uptake', testCase.expected.uptake);
    check('ask', testCase.expected.ask);
    check('stance', testCase.expected.stance);
  }

  return result;
}

function report(title: string, results: Result[], caution?: string) {
  console.log('');
  console.log(title);
  if (caution) console.log(caution);
  console.log('');
  console.log(
    `${'model'.padEnd(34)}${'target'.padStart(7)}${'register'.padStart(9)}${'bid'.padStart(7)}${'uptake'.padStart(8)}${'ask'.padStart(6)}${'stance'.padStart(8)}${'mangled'.padStart(9)}${'no answer'.padStart(11)}${'skipped'.padStart(9)}${'p50'.padStart(8)}${'p95'.padStart(8)}`,
  );
  console.log('─'.repeat(88));

  for (const r of results) {
    console.log(
      r.model.slice(0, 33).padEnd(34) +
        score(r.target).padStart(7) +
        score(r.register).padStart(9) +
        score(r.bid).padStart(7) +
        score(r.uptake).padStart(8) +
        score(r.ask).padStart(6) +
        score(r.stance).padStart(8) +
        String(r.malformed).padStart(9) +
        String(r.unavailable).padStart(11) +
        String(r.skipped).padStart(9) +
        `${percentile(r.latencies, 0.5)}ms`.padStart(8) +
        `${percentile(r.latencies, 0.95)}ms`.padStart(8),
    );
  }

  for (const r of results) {
    if (r.refused.length === 0) continue;
    console.log('');
    console.log(
      `  ${r.model} — no reading on ${r.refused.length} (${r.malformed} mangled, ${r.unavailable} never answered, ${r.skipped} never asked):`,
    );
    for (const { label, message, why } of r.refused) {
      console.log(
        `    ${why.padEnd(12)}${label.padEnd(28)} ${message.slice(0, 54)}`,
      );
    }
  }

  for (const r of results) {
    if (r.misses.length === 0) continue;
    console.log('');
    console.log(`  ${r.model} — what it got wrong (${r.misses.length}):`);

    const byField = new Map<string, typeof r.misses>();
    for (const miss of r.misses) {
      const list = byField.get(miss.field) ?? [];
      list.push(miss);
      byField.set(miss.field, list);
    }

    for (const [field, list] of byField) {
      console.log(`    ${field} (${list.length})`);
      for (const m of list.slice(0, 10)) {
        console.log(
          `      want ${m.expected.padEnd(14)} got ${m.got.padEnd(14)} ` +
            JSON.stringify(m.message.slice(0, 48)),
        );
      }
      if (list.length > 10) {
        console.log(`      ... and ${list.length - 10} more`);
      }
    }
  }
}

async function main() {
  const authored = authoredCases();

  console.log('');
  console.log(
    `Comparing ${models.length} model(s) over ${authored.length} authored case(s)` +
      (baseURL ? ` via ${new URL(baseURL).host}` : ''),
  );

  const authoredResults: Result[] = [];
  for (const model of models) {
    process.stdout.write(`  ${model} … `);
    authoredResults.push(await evaluate(model, authored));
    process.stdout.write('done\n');
  }

  report(
    'AUTHORED CORPUS — can it produce well-formed attribution?',
    authoredResults,
    'Synthetic. Treat `register` here as an upper bound, not a measurement.',
  );

  if (!sarcasmPath) {
    console.log('');
    console.log(
      'No organic sarcasm corpus given, so nothing here measures sarcasm.',
    );
    console.log(
      'Pass --sarcasm=<file.jsonl>. See sim/corpora/README.md for where to get one.',
    );
    console.log('');
    return;
  }

  const organic = sarcasmCases(sarcasmPath);
  console.log('');
  console.log(`Organic sarcasm: ${organic.length} case(s) from ${sarcasmPath}`);

  const organicResults: Result[] = [];
  for (const model of models) {
    process.stdout.write(`  ${model} … `);
    organicResults.push(await evaluate(model, organic));
    process.stdout.write('done\n');
  }

  report(
    'ORGANIC CORPUS — can it read sarcasm it did not write?',
    organicResults,
    'This is the number that predicts production. Human accuracy is ~91%.',
  );
  console.log('');
}

main().catch((err: unknown) => {
  console.error('');
  console.error(
    `Bake-off failed: ${err instanceof Error ? err.message : String(err)}`,
  );
  console.error(
    `Endpoint: ${baseURL ?? process.env.LLM_BASE_URL ?? '(unset)'}`,
  );
  process.exit(1);
});
