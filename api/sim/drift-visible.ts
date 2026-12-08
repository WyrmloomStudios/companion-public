import { Companion } from '../src/companions/companions.service';
import { buildBehavioralBlock } from '../src/emotion/emotion.narrate';
import {
  DEFAULT_EMOTION_CONFIG,
  initialState,
} from '../src/emotion/emotion.engine';
import { TEMPERAMENTS } from '../src/emotion/temperament';

const ASKS = ['none', 'trivial', 'real', 'costly'] as const;

const shell = (name: string) => ({ name }) as unknown as Companion;

function stateFor(drift: number) {
  return {
    ...initialState(DEFAULT_EMOTION_CONFIG),
    closeness: 85,
    trustScore: 0.9,
    guard: 15,
    deferenceDrift: drift,
    dominanceDrift: -drift,
  };
}

function withoutDriftProse(block: string): string {
  const kept = block
    .split('\n')
    .filter(
      (line) =>
        !line.includes('got used to going along') &&
        !line.includes('less than you used to') &&
        !line.includes('the one who decides things here') &&
        !line.includes('let this one lead'),
    );

  return kept
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trimEnd();
}

function firstDifference(a: string, b: string): string | null {
  const left = a.split('\n');
  const right = b.split('\n');
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    if (left[i] !== right[i]) {
      return `line ${i + 1}\n      A: ${JSON.stringify(left[i] ?? '(absent)')}\n      B: ${JSON.stringify(right[i] ?? '(absent)')}`;
    }
  }
  return null;
}

console.log('');
console.log('Does the drift reach the model as anything but prose?');
console.log('');
console.log(
  `${'companion'.padEnd(9)}${'ask'.padEnd(9)}${'drift'.padEnd(8)}` +
    `${'A vs B'.padEnd(10)}${'A vs D'.padEnd(10)}`,
);
console.log('-'.repeat(48));

let numeric = 0;
let total = 0;

for (const who of Object.keys(TEMPERAMENTS).filter((n) => n !== 'fallback')) {
  for (const drift of [0.115, 0.25]) {
    for (const ask of ASKS) {
      const a = withoutDriftProse(
        buildBehavioralBlock(stateFor(0), null, shell(who), ask, 0),
      );

      const b = withoutDriftProse(
        buildBehavioralBlock(stateFor(drift), null, shell(who), ask, 0),
      );

      const d = buildBehavioralBlock(stateFor(drift), null, shell(who), ask, 0);

      const differs = a !== b;
      total += 1;
      if (differs) numeric += 1;

      console.log(
        who.padEnd(9) +
          ask.padEnd(9) +
          String(drift).padEnd(8) +
          (differs ? 'DIFFERS' : 'same').padEnd(10) +
          (a !== d ? 'DIFFERS' : 'same').padEnd(10),
      );

      if (differs) {
        const where = firstDifference(a, b);
        if (where) console.log(`      ${where}`);
      }
    }
  }
}

console.log('');
console.log(`The numbers change the prompt in ${numeric} of ${total} cases.`);
console.log('');
console.log(
  [
    'Read that as band-crossing, not as a dial: the numbers reach the model',
    'only when a drift moves her across a band in `describeDeference`.',
    '',
    'Do NOT read it as "the numbers do not matter". This fixture injects',
    'equal and opposite offsets, deference +d and dominance -d, and those',
    'are not the trajectories the pressure rules actually produce. Replaying',
    'real histories instead gives Andrea +0.148/-0.415 after ninety days of',
    'being led, and Ember -0.157/+0.438 after thirty days of being deferred',
    'to -- and at those offsets the numbers change all three request prompts.',
    'The first version of this script concluded the numeric path was nearly',
    'dead at any plausible age. That conclusion came from the diagonal',
    'assumption above, not from the machinery.',
    '',
    'So the honest use of this is to group cases by whether their assembled',
    'prompts are actually equal, and spend no generation calls telling apart',
    'two conditions that are the same string. Generate the snapshots from',
    'explicit histories in both directions rather than from an injected d.',
  ].join('\n'),
);
console.log('');
