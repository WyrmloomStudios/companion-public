import 'dotenv/config';
import { readFileSync, writeFileSync } from 'node:fs';
import { analyzeScores, EMOTION_KEYS } from '../src/sentiment/sentiment.math';
import { deriveSignals, needsAppraisal } from '../src/emotion/emotion.signals';
import { reactToSignals } from '../src/emotion/emotion.engine';
import { UNATTRIBUTED } from '../src/appraisal/appraisal.types';
import { temperamentFor } from '../src/emotion/temperament';
import { PERSONALITIES } from './personalities';

const cases = [
  ['gratitude', 'I am happy and grateful for your help.'],
  ['affection', 'I love spending time with you. You make me feel cared for.'],
  [
    'frustration',
    'You keep ignoring what I say, and it is really frustrating.',
  ],
  ['sarcasm', 'Oh great, another cancelled plan. Exactly what I needed.'],
  ['teasing', 'You are such a troublemaker. I cannot stop laughing.'],
  ['neutral', 'I bought groceries and got home at six.'],
  ['neutral', 'The meeting starts at three tomorrow.'],
  ['neutral', 'I put the keys on the kitchen table.'],
  ['neutral', 'The package arrived this morning.'],
  ['neutral', 'okay'],
  ['neutral', 'I had rice for lunch.'],
  ['affection', 'I really appreciate you being here for me.'],
  ['affection', 'You are wonderful and I am glad we met.'],
  ['gratitude', 'Thank you for listening. It means a lot.'],
  ['frustration', 'You are being cruel. Stop insulting me.'],
  ['frustration', 'I feel ignored when you keep changing the subject.'],
  [
    'third-party-anger',
    'My boss keeps ignoring my work and I am furious with him.',
  ],
  ['distress', 'My grandmother died yesterday. I miss her so much.'],
  ['distress', 'I am scared about my test results.'],
  ['teasing', 'You absolute dork 😂 that made my day.'],
  ['teasing', 'You beat me again, you menace 😂'],
  ['sarcasm', 'Wonderful. You forgot my birthday again.'],
  ['mixed', 'I am upset about what happened, but I still love you.'],
  ['mixed', 'I am excited about the new job and terrified I will mess it up.'],
  ['mixed', 'My boss is an idiot, but thank you for listening to me.'],
] as const;

async function main() {
  const apiKey = process.env.HF_API_KEY;
  if (!apiKey) throw new Error('HF_API_KEY is required');
  const url = new URL(process.env.HF_API_URL ?? '');
  if (url.origin !== 'https://router.huggingface.co') {
    throw new Error('This probe supports the Hugging Face router only');
  }
  const corpus = process.argv[3]
    ? (
        JSON.parse(readFileSync(process.argv[3], 'utf8')) as {
          cases: {
            id: string;
            label: string;
            text: string;
            recentTurns: unknown[];
            expected: unknown;
          }[];
        }
      ).cases.map(({ id, label, text, recentTurns, expected }) => ({
        id,
        label,
        text,
        recentTurns,
        expected,
      }))
    : cases.map(([label, text]) => ({ label, text }));
  const endpoints = [
    ['configured', url.href],
    [
      'samlowe',
      'https://router.huggingface.co/hf-inference/models/SamLowe/roberta-base-go_emotions',
    ],
  ].filter(([model]) => !process.argv[3] || model === 'configured');
  const results: unknown[] = [];
  for (const example of corpus) {
    const { label, text } = example;
    for (const [model, endpoint] of endpoints) {
      const started = Date.now();
      try {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            inputs: text,
            parameters: { top_k: null, function_to_apply: 'sigmoid' },
          }),
          signal: AbortSignal.timeout(8000),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const json: unknown = await response.json();
        const raw: unknown =
          Array.isArray(json) && Array.isArray(json[0]) ? json[0] : json;
        if (
          !Array.isArray(raw) ||
          raw.length !== 28 ||
          !raw.every(
            (x: unknown): x is { label: string; score: number } =>
              typeof x === 'object' &&
              x !== null &&
              'label' in x &&
              typeof x.label === 'string' &&
              'score' in x &&
              typeof x.score === 'number' &&
              Number.isFinite(x.score) &&
              x.score >= 0 &&
              x.score <= 1,
          )
        ) {
          throw new Error('Invalid emotion scores');
        }
        if (EMOTION_KEYS.some((k) => !raw.some((x) => x.label === k))) {
          throw new Error('Missing emotion scores');
        }
        const result = analyzeScores(raw, text, []);
        const signals = deriveSignals(result, text);
        const row = {
          ...example,
          label,
          text,
          model,
          ms: Date.now() - started,
          dominant: result.dominant,
          confidence: result.confidence,
          raw,
          axes: result.axes,
          needsAppraisal: needsAppraisal(signals),

          moodReaction: Object.fromEntries(
            PERSONALITIES.filter((p) =>
              ['Andrea', 'Ember', 'Sap'].includes(p.name),
            ).map((p) => [
              p.name,
              reactToSignals(
                signals,
                temperamentFor(p.name, p.config),
                UNATTRIBUTED,
              ),
            ]),
          ),
          top: [...raw].sort((a, b) => b.score - a.score).slice(0, 3),
          signals,
        };
        results.push(row);
        console.log(
          JSON.stringify({
            ...row,
            raw: undefined,
            axes: undefined,
            moodReaction: undefined,
          }),
        );
      } catch (error) {
        const row = {
          ...example,
          label,
          model,
          ms: Date.now() - started,
          error: error instanceof Error ? error.message : String(error),
        };
        results.push(row);
        console.log(JSON.stringify(row));
      }
    }
    if (process.argv[2])
      writeFileSync(
        process.argv[2],
        JSON.stringify({ endpoint: url.href, results }, null, 2),
      );
  }
  if (process.argv[2])
    writeFileSync(
      process.argv[2],
      JSON.stringify({ endpoint: url.href, results }, null, 2),
    );
}
void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
