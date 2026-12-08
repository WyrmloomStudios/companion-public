import 'dotenv/config';
import { readFileSync, writeFileSync } from 'node:fs';
import { ConfigService } from '@nestjs/config';
import { LlmService } from '../src/llm/llm.service';
import { AppraisalService } from '../src/appraisal/appraisal.service';
import { interpretAffect } from '../src/appraisal/appraisal.affect';
import {
  AppraisalTurn,
  Appraisal,
  attributionFrom,
} from '../src/appraisal/appraisal.types';
import { analyzeScores } from '../src/sentiment/sentiment.math';
import { deriveSignals, needsAppraisal } from '../src/emotion/emotion.signals';
import { applyTurn, initialState } from '../src/emotion/emotion.engine';
import { temperamentFor } from '../src/emotion/temperament';
import { PERSONALITIES } from './personalities';

async function main() {
  if (!process.argv[2] || !process.argv[3])
    throw new Error(
      'Usage: sentiment-appraisal-check.ts input.json output.json [repeats=1]',
    );
  const report = JSON.parse(readFileSync(process.argv[2], 'utf8')) as {
    results: {
      label: string;
      text: string;
      model: string;
      raw?: { label: string; score: number }[];
      recentTurns?: AppraisalTurn[];
      id?: string;
      expected?: {
        positive?: NonNullable<Appraisal['affect']>['positive'][];
        register?: Appraisal['register'][];
        target?: Appraisal['target'][];
        bid?: Appraisal['bid'][];
        interpreted?: boolean;
      };
    }[];
  };
  const appraiser = new AppraisalService(new LlmService(new ConfigService()));
  const repeats = Number(process.argv[4] ?? 1);
  if (!Number.isInteger(repeats) || repeats < 1 || repeats > 10)
    throw new Error('repeats must be an integer from 1 to 10');
  const results: {
    issues: string[];
    appraisal: Appraisal;
    id?: string;
    round: number;
  }[] = [];
  const startedAt = new Date().toISOString();
  for (let round = 1; round <= repeats; round++) {
    for (const row of report.results.filter(
      (r) => r.model === 'configured' && r.raw,
    )) {
      let sentiment = analyzeScores(row.raw!, row.text, []);
      let signals = deriveSignals(sentiment, row.text);
      const gate = needsAppraisal(signals);
      const appraisal = await appraiser.appraise(
        row.text,
        signals,
        row.recentTurns ?? [],
        'Andrea',
      );
      sentiment = interpretAffect(sentiment, appraisal, row.text);
      signals = deriveSignals(sentiment, row.text);
      const mood = Object.fromEntries(
        PERSONALITIES.filter((p) =>
          ['Andrea', 'Ember', 'Sap'].includes(p.name),
        ).map((p) => {
          const before = initialState(p.config);
          const { next } = applyTurn(before, {
            config: p.config,
            temperament: temperamentFor(p.name, p.config),
            sentiment,
            signals,
            attribution: attributionFrom(appraisal, false),
            elapsedMs: 0,
            bid: appraisal.bid,
            uptake: appraisal.uptake,
            stance: appraisal.stance,
            ask: appraisal.ask,
            repair: appraisal.repair,
          });
          return [
            p.name,
            Object.fromEntries(
              (['warmth', 'frustration', 'guard', 'trustScore'] as const).map(
                (key) => [key, next[key] - before[key]],
              ),
            ),
          ];
        }),
      );
      const observed = {
        positive: appraisal.affect?.positive,
        register: appraisal.register,
        target: appraisal.target,
        bid: appraisal.bid,
      };
      const issues: string[] = [];
      if (row.expected) {
        for (const key of ['positive', 'register', 'target', 'bid'] as const) {
          const allowed = row.expected[key] as readonly string[] | undefined;
          if (allowed && !allowed.includes(observed[key] ?? 'missing'))
            issues.push(key);
        }
        if (
          row.expected.interpreted !== undefined &&
          row.expected.interpreted !== Boolean(sentiment.effectiveScores)
        )
          issues.push('interpreted');
      }
      const result = {
        id: row.id,
        round,
        expected: row.expected,
        issues,
        text: row.text,
        category: row.label,
        recentTurns: row.recentTurns ?? [],
        gate,
        interpreted: Boolean(sentiment.effectiveScores),
        appraisal,
        mood,
      };
      results.push(result);
      writeFileSync(
        process.argv[3],
        JSON.stringify(
          {
            startedAt,
            updatedAt: new Date().toISOString(),
            classifierEndpoint: (report as { endpoint?: string }).endpoint,
            appraiser: process.env.APPRAISAL_MODEL ?? 'configured fallback',
            note: 'Synthetic diagnostic labels, not a population accuracy benchmark. Repeated fixed-score appraisals; context does not reconstruct relationship state. Sources other than llm are reported separately from semantic mismatches.',
            context:
              'initial state; per-case recentTurns when supplied; live appraisal with Andrea',
            repeats,
            planned:
              report.results.filter((r) => r.model === 'configured' && r.raw)
                .length * repeats,
            inputCases: report.results.length,
            excludedCases: report.results
              .filter((r) => r.model !== 'configured' || !r.raw)
              .map((r) => ({ id: r.id, text: r.text })),
            summary: {
              completed: results.length,
              sources: Object.fromEntries(
                [...new Set(results.map((r) => r.appraisal.source))].map(
                  (source) => [
                    source,
                    results.filter((r) => r.appraisal.source === source).length,
                  ],
                ),
              ),
              semanticMismatches: results.filter(
                (r) => r.appraisal.source === 'llm' && r.issues.length > 0,
              ).length,
              byCase: Object.fromEntries(
                [
                  ...new Set(
                    results
                      .map((r) => r.id)
                      .filter((id): id is string => Boolean(id)),
                  ),
                ].map((id) => [
                  id,
                  results
                    .filter((r) => r.id === id)
                    .map((r) => ({
                      round: r.round,
                      source: r.appraisal.source,
                      issues: r.issues,
                    })),
                ]),
              ),
            },
            results,
          },
          null,
          2,
        ),
      );
      console.log(JSON.stringify(result));
    }
  }
}
void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
