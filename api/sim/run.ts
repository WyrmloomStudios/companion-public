import { EmotionState } from '../src/emotion/emotion.engine';
import { COMPANION_OPINIONS } from '../src/companions/companion-opinions';
import { Companion } from '../src/companions/companions.service';
import {
  buildBehavioralBlock,
  buildEmotionalBlock,
} from '../src/emotion/emotion.narrate';
import { needsAppraisal } from '../src/emotion/emotion.signals';
import { temperamentFor } from '../src/emotion/temperament';
import { netDelta, replay } from './replay';
import {
  deriveCompanionFeeling,
  perceiveUserFeeling,
} from '../src/relationship/relationship.derive';
import { findPersonality, PERSONALITIES, Personality } from './personalities';
import { findScenario, SCENARIOS, Scenario } from './scenarios';

interface Options {
  scenario?: string;
  companion?: string;
  showPrompt: boolean;
  showTrace: boolean;
  showAppraisal: boolean;
}

function parseArgs(argv: string[]): Options {
  const get = (flag: string) =>
    argv.find((a) => a.startsWith(`--${flag}=`))?.split('=')[1];

  return {
    scenario: get('scenario'),
    companion: get('companion'),
    showPrompt: argv.includes('--prompt'),
    showTrace: argv.includes('--trace'),
    showAppraisal: argv.includes('--appraise'),
  };
}

const COLUMNS: Array<{ head: string; read: (s: EmotionState) => number }> = [
  { head: 'warm', read: (s) => s.warmth },
  { head: 'enrg', read: (s) => s.energy },
  { head: 'guard', read: (s) => s.guard },
  { head: 'play', read: (s) => s.playfulness },
  { head: 'frust', read: (s) => s.frustration },
  { head: 'vlnc', read: (s) => s.valence },
  { head: 'close', read: (s) => s.closeness },
];

function reportScenario(scenario: Scenario, personalities: Personality[]) {
  console.log('');
  console.log('━'.repeat(100));
  console.log(`SCENARIO  ${scenario.name}`);
  console.log(`premise   ${scenario.premise}`);
  console.log(`expect    ${scenario.expect}`);

  for (const personality of personalities) {
    const run = replay(scenario, personality);
    const { records } = run;
    const last = records[records.length - 1];

    console.log('');
    console.log(`  ${personality.name} — ${personality.note}`);
    const t = temperamentFor(personality.name, personality.config);
    console.log(
      `  temperament: affection ${t.affectionSensitivity} empathy ${t.empathy} conflict ${t.conflictActivation >= 0 ? '+' : ''}${t.conflictActivation} threat ${t.threatSensitivity} boredom ${t.boredomIntolerance} play ${t.playSensitivity} trust x${t.trustBuildRate}/x${t.trustErodeRate}`,
    );
    const gated = records.filter((r) => needsAppraisal(r.trace.signals)).length;
    console.log(
      `  llm appraisal would fire on ${gated}/${records.length} turns`,
    );
    console.log('');

    const header = [
      pad('#', 3),
      pad('gap', 6),
      ...COLUMNS.map((c) => pad(c.head, 6)),
      pad('trust', 6),
      pad('mood', 12),
      pad('drift', 11),
      'message',
    ].join(' ');
    console.log('  ' + header);
    console.log('  ' + '─'.repeat(header.length));

    records.forEach((record, i) => {
      const row = [
        pad(String(i + 1), 3),
        pad(formatGap(record.turn.gapMinutes), 6),
        ...COLUMNS.map((c) => pad(c.read(record.state).toFixed(1), 6)),
        pad(record.state.trustScore.toFixed(3), 6),
        pad(record.sentiment.dominant, 12),
        pad(
          `${record.sentiment.drift.direction}${record.sentiment.drift.magnitude ? ` ${record.sentiment.drift.magnitude}` : ''}`,
          11,
        ),
        truncate(record.turn.text, 34),
      ].join(' ');
      console.log('  ' + row);

      if (record.trace.pressurePushback > 0) {
        console.log(
          `      ↳ read as romantic pressure: pushback ${record.trace.pressurePushback.toFixed(1)}`,
        );
      }
      if (record.trace.driftApplied) {
        console.log(`      ↳ drift reaction: ${record.trace.driftApplied}`);
      }
      if (record.trace.companionHeaviness > 20) {
        console.log(
          `      ↳ heaviness ${record.trace.companionHeaviness.toFixed(0)}, deflection ${record.trace.deflection.toFixed(2)}`,
        );
      }
      if (options.showAppraisal) {
        const a = record.appraisal;
        const w = record.trace.attribution;
        console.log(
          `      ↳ appraisal: target=${a.target} ${a.register} bid=${a.bid} conf=${a.confidence} (${a.source})` +
            `  →  weights host=${w.hostility.toFixed(2)} aff=${w.affection.toFixed(2)} des=${w.desire.toFixed(2)}`,
        );
      }
    });

    console.log('');
    console.log('  net: ' + summariseDelta(run));

    console.log(
      `  she feels: ${deriveCompanionFeeling(last.state)}   she senses from them: ${perceiveUserFeeling(last.state)}`,
    );

    if (options.showTrace) {
      const reaction = last.trace.reaction;
      console.log(
        '  final reaction deltas: ' +
          Object.entries(reaction)
            .map(([key, value]) => `${key} ${signed(value, 2)}`)
            .join('  '),
      );
      console.log(`  closeness gate: ${last.trace.closenessGate.toFixed(3)}`);
    }

    if (options.showPrompt) {
      console.log('');
      console.log('  ── rendered prompt block ──');
      for (const line of buildEmotionalBlock(last.state).split('\n')) {
        console.log('  ' + line);
      }
    }

    console.log('');
    for (const line of buildBehavioralBlock(
      last.state,
      null,
      asCompanion(personality),
    ).split('\n')) {
      console.log('  ' + line);
    }
  }
}

function asCompanion(personality: Personality): Companion {
  const row: Record<string, unknown> = {
    name: personality.name,
    interests: [],
    opinions: COMPANION_OPINIONS[personality.name] ?? null,
  };

  for (const [axis, value] of Object.entries(personality.config.baseline)) {
    row[`default${axis[0].toUpperCase()}${axis.slice(1)}Baseline`] = value;
  }
  for (const [axis, value] of Object.entries(personality.config.decayRate)) {
    row[`${axis}DecayRate`] = value;
  }

  return row as unknown as Companion;
}

function summariseDelta(run: ReturnType<typeof replay>): string {
  const delta = netDelta(run);
  const parts = COLUMNS.map(
    (c) => `${c.head} ${signed(c.read(deltaState(delta)))}`,
  );
  parts.push(`trust ${signed(delta.trustScore, 3)}`);
  return parts.join('   ');
}

function deltaState(delta: Record<string, number>): EmotionState {
  return delta as unknown as EmotionState;
}

function signed(value: number, digits = 1): string {
  const fixed = value.toFixed(digits);
  return value >= 0 ? `+${fixed}` : fixed;
}

function pad(value: string, width: number): string {
  return value.length >= width ? value.slice(0, width) : value.padEnd(width);
}

function truncate(value: string, width: number): string {
  return value.length > width ? value.slice(0, width - 1) + '…' : value;
}

function formatGap(minutes: number | undefined): string {
  if (minutes === undefined) return '-';
  if (minutes === 0) return '0m';
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)}h`;
  return `${Math.round(minutes / (60 * 24))}d`;
}

const options = parseArgs(process.argv.slice(2));

const scenarios = options.scenario
  ? [
      requireFound(
        findScenario(options.scenario),
        `scenario "${options.scenario}"`,
      ),
    ]
  : SCENARIOS;

const personalities = options.companion
  ? [
      requireFound(
        findPersonality(options.companion),
        `companion "${options.companion}"`,
      ),
    ]
  : PERSONALITIES;

function requireFound<T>(value: T | undefined, what: string): T {
  if (!value) {
    console.error(`Unknown ${what}.`);
    console.error(`  scenarios:  ${SCENARIOS.map((s) => s.name).join(', ')}`);
    console.error(
      `  companions: ${PERSONALITIES.map((p) => p.name).join(', ')}`,
    );
    process.exit(1);
  }
  return value;
}

console.log('');
console.log(
  `Emotion harness — ${scenarios.length} scenario(s) × ${personalities.length} personality(ies)`,
);
console.log(
  'Axes are the companion\'s own state after each turn. "net" is the change across the conversation.',
);

for (const scenario of scenarios) {
  reportScenario(scenario, personalities);
}

console.log('');
