import { TEMPERAMENTS } from '../src/emotion/temperament';
import { ageDrift, learnFrom, pressureFrom } from '../src/emotion/disposition';

const HOUR = 60 * 60 * 1000;

const STYLES = {
  yielded: () => pressureFrom('leads', 'real', 1, 1, 0, 1),

  half: () => pressureFrom('leads', 'real', 1, 0, 0, 0.5),

  presuming: () => pressureFrom('leads', 'real', 0.4, 0.6, 0, 0.2),
};

const TURNS = [4, 8, 16];

const DEFERENTIAL = 0.3;

function daysToReach(
  core: number,
  pressure: number,
  turnsPerDay: number,
  target: number,
  capDays = 3650,
): number | null {
  let drift = 0;
  const gap = (24 / turnsPerDay) * HOUR;

  for (let day = 1; day <= capDays; day++) {
    for (let turn = 0; turn < turnsPerDay; turn++) {
      drift = learnFrom({
        core,
        drift: ageDrift(core, drift, gap),
        pressure,
        dose: gap,
      });
    }

    if (core + drift <= target) return day;
  }

  return null;
}

const andrea = TEMPERAMENTS.Andrea;

console.log('');
console.log(
  `Andrea starts at dominance ${andrea.dominance.toFixed(2)}, deference ${andrea.deference.toFixed(2)}.`,
);
console.log(
  `"Deferential to this one" is dominance below ${DEFERENTIAL} -- where the bands change.`,
);
console.log('');
console.log('days of being led before dominance crosses that line');
console.log('');
console.log('style      turns/day   days      becomes');
console.log('-'.repeat(48));

for (const [name, build] of Object.entries(STYLES)) {
  const pressure = build();

  for (const turns of TURNS) {
    const days = daysToReach(
      andrea.dominance,
      pressure.dominance,
      turns,
      DEFERENTIAL,
    );

    let drift = 0;
    const gap = (24 / turns) * HOUR;
    for (let i = 0; i < 365 * turns * 3; i++) {
      drift = learnFrom({
        core: andrea.dominance,
        drift: ageDrift(andrea.dominance, drift, gap),
        pressure: pressure.dominance,
        dose: gap,
      });
    }

    console.log(
      `${name.padEnd(10)} ${String(turns).padStart(9)}   ` +
        `${(days === null ? 'never' : String(days)).padStart(6)}      ` +
        `${(andrea.dominance + drift).toFixed(3)} after 3 years`,
    );
  }
}

console.log('');
console.log('and back: days to return halfway once the pressure stops');

const settledDrift = -(andrea.dominance - 0.2);
let relaxing = settledDrift;
let backDays: number | null = null;
for (let day = 1; day <= 3650; day++) {
  relaxing = ageDrift(andrea.dominance, relaxing, 24 * HOUR);
  if (Math.abs(relaxing) <= Math.abs(settledDrift) / 2) {
    backDays = day;
    break;
  }
}
console.log(
  `  ${backDays === null ? 'never' : `${backDays} days`} from dominance 0.20 back toward ${(andrea.dominance + settledDrift / 2).toFixed(2)}`,
);

console.log('');
console.log(
  `for contrast, the same question for Ember (dominance ${TEMPERAMENTS.Ember.dominance.toFixed(2)}):`,
);
for (const turns of [8]) {
  const pressure = STYLES.yielded();
  const days = daysToReach(
    TEMPERAMENTS.Ember.dominance,
    pressure.dominance,
    turns,
    DEFERENTIAL,
  );
  console.log(
    `  yielded, ${turns} turns/day -> ${days === null ? 'never' : `${days} days`}`,
  );
}
