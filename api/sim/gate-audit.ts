import { deriveSignals, needsAppraisal } from '../src/emotion/emotion.signals';
import { analyzeScores } from '../src/sentiment/sentiment.math';
import { toModelOutput } from './replay';
import { SCENARIOS } from './scenarios';

const only = process.argv
  .slice(2)
  .find((a) => a.startsWith('--only='))
  ?.split('=')[1];

let missed = 0;
let authored = 0;
let admitted = 0;
let turns = 0;

for (const scenario of SCENARIOS) {
  if (only && !scenario.name.includes(only)) continue;
  const lines: string[] = [];

  let askedOfCompanion = false;

  for (const turn of scenario.turns) {
    const sentiment = analyzeScores(toModelOutput(turn.scores), turn.text, []);
    const signals = { ...deriveSignals(sentiment, turn.text), observed: true };
    const asked = needsAppraisal(signals, askedOfCompanion);

    const bid = turn.appraisal?.bid;
    askedOfCompanion = bid === 'request' || bid === 'leads';

    turns += 1;
    if (asked) admitted += 1;
    if (!turn.appraisal) continue;

    authored += 1;
    if (asked) continue;

    missed += 1;
    const a = turn.appraisal;
    lines.push(
      `  ${(a.bid ?? '-').padEnd(16)}${(a.ask ?? '-').padEnd(9)}` +
        `host ${String(Math.round(signals.hostility)).padStart(3)}  ` +
        `aff ${String(Math.round(signals.affection)).padStart(3)}  ` +
        `contr ${String(Math.round(signals.contrition)).padStart(3)}  ` +
        `des ${String(Math.round(signals.desire)).padStart(3)}  ` +
        `ask ${String(Math.round(signals.directedAsk)).padStart(3)}   ` +
        JSON.stringify(turn.text).slice(0, 48),
    );
  }

  if (lines.length) {
    console.log(`\n${scenario.name}`);
    console.log(lines.join('\n'));
  }
}

const pct = (n: number, d: number) => `${Math.round((n / d) * 100)}%`;

console.log(
  `\n${missed} of ${authored} authored appraisals never reach a model.` +
    `\n${admitted} of ${turns} turns overall are sent (${pct(admitted, turns)} of chat).` +
    '\nGate: hostility>20 | affection>25 | contrition>20 | desire>15 | directedAsk>40\n',
);
