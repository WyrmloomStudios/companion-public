import 'dotenv/config';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { ConfigService } from '@nestjs/config';
import { LlmService } from '../src/llm/llm.service';
import { AppraisalService } from '../src/appraisal/appraisal.service';
import { interpretAffect } from '../src/appraisal/appraisal.affect';
import {
  Appraisal,
  AppraisalTurn,
  attributionFrom,
  unappraised,
} from '../src/appraisal/appraisal.types';
import {
  analyzeScores,
  EMOTION_KEYS,
  SentimentResult,
} from '../src/sentiment/sentiment.math';
import { deriveSignals, needsAppraisal } from '../src/emotion/emotion.signals';
import {
  applyTurn,
  EmotionState,
  initialState,
} from '../src/emotion/emotion.engine';
import { hasPlayfulDynamic, temperamentFor } from '../src/emotion/temperament';
import { PERSONALITIES } from './personalities';

type Direction = 'up' | 'down' | 'flat';
const FIELDS = ['positive', 'target', 'register', 'bid', 'repair'] as const;
type Field = (typeof FIELDS)[number];

interface Case {
  id: string;
  label: string;
  text: string;
  recentTurns: AppraisalTurn[];
  expected: Partial<Record<Field, string[]>> & { warmth?: Direction[] };
}

type Raw = { label: string; score: number }[];

const UP = 3;
const DOWN = -1.5;

const direction = (delta: number): Direction =>
  delta >= UP ? 'up' : delta <= DOWN ? 'down' : 'flat';

function arg(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? undefined : process.argv[at + 1];
}

const cast = PERSONALITIES.filter((p) =>
  ['Andrea', 'Ember', 'Sap'].includes(p.name),
);

function close(state: EmotionState): EmotionState {
  return {
    ...state,
    closeness: 40,

    familiarity: 0.5,
    interactionCount: 120,
    trustScore: 0.7,
  };
}

function warmthDelta(
  sentiment: SentimentResult,
  appraisal: Appraisal,
  text: string,
  start: (state: EmotionState) => EmotionState,
): number {
  const signals = deriveSignals(sentiment, text);
  const deltas = cast.map((p) => {
    const before = start(initialState(p.config));
    const { next } = applyTurn(before, {
      config: p.config,
      temperament: temperamentFor(p.name, p.config),
      sentiment,
      signals,
      attribution: attributionFrom(
        appraisal,
        hasPlayfulDynamic(before.closeness),
      ),
      elapsedMs: 0,
      bid: appraisal.bid,
      uptake: appraisal.uptake,
      stance: appraisal.stance,
      ask: appraisal.ask,
      repair: appraisal.repair,
    });
    return next.warmth - before.warmth;
  });
  return deltas.reduce((a, b) => a + b, 0) / deltas.length;
}

async function classify(text: string): Promise<Raw> {
  const apiKey = process.env.HF_API_KEY;
  const url = process.env.HF_API_URL;
  if (!apiKey || !url) throw new Error('HF_API_KEY and HF_API_URL required');
  let last: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          inputs: text,
          parameters: { top_k: null, function_to_apply: 'sigmoid' },
        }),
        signal: AbortSignal.timeout(30000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const json: unknown = await response.json();
      const raw = (
        Array.isArray(json) && Array.isArray(json[0]) ? json[0] : json
      ) as Raw;
      if (
        !Array.isArray(raw) ||
        EMOTION_KEYS.some((k) => !raw.some((x) => x.label === k))
      )
        throw new Error('Invalid emotion scores');
      return raw;
    } catch (error) {
      last = error;
    }
  }
  throw last;
}

async function pool<T>(
  items: T[],
  limit: number,
  work: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) await work(items[next++]);
    }),
  );
}

const pct = (hits: number, of: number) =>
  of === 0 ? '   -' : `${String(Math.round((100 * hits) / of)).padStart(3)}%`;

interface Round {
  id: string;
  label: string;
  round: number;
  gate: boolean;
  appraisal: Appraisal;
  interpreted: boolean;
  warmth: { fresh: number; close: number };
  misses: Field[];
  warmthMiss: { fresh: boolean; close: boolean };
}

async function main() {
  const repeats = Number(arg('repeats') ?? 3);
  const concurrency = Number(arg('concurrency') ?? 4);
  const only = arg('only')?.split(',');
  const corpusPath = arg('corpus') ?? 'sim/fixtures/affect-corpus.json';
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const out = arg('out') ?? `sim/out/affect-eval-${stamp}.json`;
  const cachePath = 'sim/out/affect-scores.json';

  const cases = (
    JSON.parse(readFileSync(corpusPath, 'utf8')) as { cases: Case[] }
  ).cases.filter((c) => !only || only.includes(c.label));

  const cache: Record<string, { text: string; raw: Raw }> = existsSync(
    cachePath,
  )
    ? (JSON.parse(readFileSync(cachePath, 'utf8')) as Record<
        string,
        { text: string; raw: Raw }
      >)
    : {};
  const missing = cases.filter((c) => cache[c.id]?.text !== c.text);
  if (missing.length) console.log(`classifying ${missing.length} cases`);
  await pool(missing, 4, async (c) => {
    cache[c.id] = { text: c.text, raw: await classify(c.text) };
  });
  mkdirSync(dirname(cachePath), { recursive: true });
  writeFileSync(cachePath, JSON.stringify(cache, null, 2));

  const unread = new Map(
    cases.map((c) => {
      const sentiment = analyzeScores(cache[c.id].raw, c.text, []);
      const delta = warmthDelta(
        sentiment,
        unappraised('unavailable'),
        c.text,
        (s) => s,
      );
      return [c.id, delta];
    }),
  );

  const appraiser = new AppraisalService(new LlmService(new ConfigService()));
  const rounds: Round[] = [];
  const tasks = cases.flatMap((c) =>
    Array.from({ length: repeats }, (_, i) => ({ c, round: i + 1 })),
  );
  let done = 0;
  await pool(tasks, concurrency, async ({ c, round }) => {
    const sentiment = analyzeScores(cache[c.id].raw, c.text, []);
    const signals = deriveSignals(sentiment, c.text);
    const appraisal = await appraiser.appraise(
      c.text,
      signals,
      c.recentTurns,
      'Andrea',
    );
    const read = interpretAffect(sentiment, appraisal, c.text);
    const observed: Record<Field, string | undefined> = {
      positive: appraisal.affect?.positive,
      target: appraisal.target,
      register: appraisal.register,
      bid: appraisal.bid,
      repair: appraisal.repair ?? 'none',
    };
    const misses =
      appraisal.source === 'llm'
        ? FIELDS.filter(
            (f) =>
              c.expected[f] && !c.expected[f].includes(observed[f] ?? 'none'),
          )
        : [];
    const warmth = {
      fresh: warmthDelta(read, appraisal, c.text, (s) => s),
      close: warmthDelta(read, appraisal, c.text, close),
    };
    const allowed = c.expected.warmth;
    rounds.push({
      id: c.id,
      label: c.label,
      round,
      gate: needsAppraisal(signals),
      appraisal,
      interpreted: Boolean(read.effectiveScores),
      warmth,
      misses,
      warmthMiss: {
        fresh: Boolean(allowed && !allowed.includes(direction(warmth.fresh))),
        close: Boolean(allowed && !allowed.includes(direction(warmth.close))),
      },
    });
    done += 1;
    if (done % 20 === 0) console.log(`${done}/${tasks.length}`);
  });

  const labels = [...new Set(cases.map((c) => c.label))];
  const header =
    'category                 n  read  positive target register   bid repair | warm:fresh close unread | mean d';
  const lines = [header, '-'.repeat(header.length)];
  const row = (name: string, rs: Round[], ids: Set<string>) => {
    const llm = rs.filter((r) => r.appraisal.source === 'llm');
    const field = (f: Field) => {
      const scored = llm.filter(
        (r) => cases.find((c) => c.id === r.id)!.expected[f],
      );
      return pct(
        scored.filter((r) => !r.misses.includes(f)).length,
        scored.length,
      );
    };
    const scoredWarmth = rs.filter(
      (r) => cases.find((c) => c.id === r.id)!.expected.warmth,
    );
    const unreadCases = cases.filter((c) => ids.has(c.id) && c.expected.warmth);
    const unreadHits = unreadCases.filter((c) =>
      c.expected.warmth!.includes(direction(unread.get(c.id)!)),
    ).length;
    const mean =
      rs.reduce((a, r) => a + r.warmth.fresh, 0) / Math.max(1, rs.length);
    lines.push(
      [
        name.padEnd(22),
        String(rs.length).padStart(4),
        pct(llm.length, rs.length),
        '  ' + field('positive'),
        '  ' + field('target'),
        '   ' + field('register'),
        '  ' + field('bid'),
        '  ' + field('repair'),
        ' |    ' +
          pct(
            scoredWarmth.filter((r) => !r.warmthMiss.fresh).length,
            scoredWarmth.length,
          ),
        '  ' +
          pct(
            scoredWarmth.filter((r) => !r.warmthMiss.close).length,
            scoredWarmth.length,
          ),
        '   ' + pct(unreadHits, unreadCases.length),
        ' | ' + mean.toFixed(1).padStart(6),
      ].join(''),
    );
  };
  for (const label of labels) {
    const ids = new Set(
      cases.filter((c) => c.label === label).map((c) => c.id),
    );
    row(
      label,
      rounds.filter((r) => r.label === label),
      ids,
    );
  }
  lines.push('-'.repeat(header.length));
  row('all', rounds, new Set(cases.map((c) => c.id)));

  const sources = Object.entries(
    rounds.reduce<Record<string, number>>((acc, r) => {
      acc[r.appraisal.source] = (acc[r.appraisal.source] ?? 0) + 1;
      return acc;
    }, {}),
  )
    .map(([k, v]) => `${k} ${v}`)
    .join(', ');
  lines.push(
    '',
    `sources: ${sources}`,
    '',
    'misses (case: field observed x count; warmth fresh/close/unread)',
  );

  for (const c of cases) {
    const rs = rounds.filter((r) => r.id === c.id);
    const fieldMisses = FIELDS.flatMap((f) => {
      const wrong = rs.filter((r) => r.misses.includes(f));
      if (!wrong.length) return [];
      const seen = wrong.reduce<Record<string, number>>((acc, r) => {
        const v =
          f === 'positive'
            ? `${r.appraisal.affect?.positive ?? 'none'}@${r.appraisal.affect?.confidence ?? '-'}`
            : String(r.appraisal[f]);
        acc[v] = (acc[v] ?? 0) + 1;
        return acc;
      }, {});
      return [
        `${f}=${Object.entries(seen)
          .map(([v, n]) => `${v}x${n}`)
          .join('/')}`,
      ];
    });
    const warmMiss = rs.some((r) => r.warmthMiss.fresh || r.warmthMiss.close);
    if (!fieldMisses.length && !warmMiss) continue;
    const fresh = rs.map((r) => r.warmth.fresh.toFixed(1)).join(',');
    const near = rs.map((r) => r.warmth.close.toFixed(1)).join(',');
    lines.push(
      `${c.id.padEnd(12)} ${JSON.stringify(c.text).slice(0, 60)}`,
      `             ${fieldMisses.join('  ') || '(fields ok)'}  warmth ${fresh} / ${near} / ${unread.get(c.id)!.toFixed(1)}  want ${c.expected.warmth?.join('|') ?? '-'}`,
    );
  }

  const report = lines.join('\n');
  console.log('\n' + report);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(
    out,
    JSON.stringify(
      {
        at: new Date().toISOString(),
        corpus: corpusPath,
        appraiser: process.env.APPRAISAL_MODEL ?? 'chat model',
        repeats,
        thresholds: { up: UP, down: DOWN },
        report,
        unread: Object.fromEntries(unread),
        rounds,
      },
      null,
      2,
    ),
  );
  console.log(`\nwrote ${out}`);
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack : String(error));
  process.exitCode = 1;
});
