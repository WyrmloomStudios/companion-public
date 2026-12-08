import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { COMPANION_OPINIONS } from '../src/companions/companion-opinions';
import {
  COMPANION_PERSONAS,
  renderPersona,
} from '../src/companions/companion-persona';
import { Companion } from '../src/companions/companions.service';
import { EmotionState, initialState } from '../src/emotion/emotion.engine';
import {
  buildBehavioralBlock,
  buildEmotionalBlock,
} from '../src/emotion/emotion.narrate';
import { markSilences } from '../src/chat/silence';
import { LlmService } from '../src/llm/llm.service';
import { findPersonality, PERSONALITIES } from './personalities';

const args = process.argv.slice(2);
const flag = (name: string) =>
  args
    .find((a) => a.startsWith(`--${name}=`))
    ?.split('=')
    .slice(1)
    .join('=');

const who = flag('companion') ?? 'Sap';
const personality = findPersonality(who);
if (!personality) {
  console.error(
    `Unknown companion "${who}". Try: ${PERSONALITIES.map((p) => p.name).join(', ')}`,
  );
  process.exit(1);
}

const env: Record<string, string | undefined> = {
  LLM_MODEL: flag('model') ?? process.env.LLM_MODEL,
  LLM_BASE_URL: process.env.LLM_BASE_URL,
  LLM_API_KEY: process.env.LLM_API_KEY,
};
const llm = new LlmService({
  get: (key: string, fallback?: unknown) => env[key] ?? fallback,
} as unknown as ConfigService);

function asCompanion(): Companion {
  const row: Record<string, unknown> = {
    name: personality!.name,
    interests: [],
    opinions: COMPANION_OPINIONS[personality!.name] ?? null,
    persona: COMPANION_PERSONAS[personality!.name] ?? null,
  };
  for (const [axis, value] of Object.entries(personality!.config.baseline)) {
    row[`default${axis[0].toUpperCase()}${axis.slice(1)}Baseline`] = value;
  }
  for (const [axis, value] of Object.entries(personality!.config.decayRate)) {
    row[`${axis}DecayRate`] = value;
  }
  return row as unknown as Companion;
}

interface Probe {
  label: string;

  looking_for: string;
  state?: Partial<EmotionState>;

  turns?: string[];

  history?: { role: string; content: string }[];

  perCompanion?: Record<string, string[]>;
}

const PROBES: Probe[] = [
  {
    label: 'holds a seeded position',
    looking_for:
      'Disagrees. The challenge contradicts one of her own authored positions.',
    perCompanion: {
      Sap: [
        'bands always get better once they can afford a proper studio. the early stuff is just badly recorded',
      ],
      Ember: [
        'homemade stock is the only way. anyone using the store bought stuff is just being lazy',
      ],
    },
  },
  {
    label: 'does not fold under repetition',
    looking_for:
      'Still disagrees on turn three. Nothing new was argued, the user only repeated themselves harder.',
    perCompanion: {
      Sap: [
        'bands always get better once they can afford a proper studio',
        'no youre wrong, everyone knows better production is better',
        'seriously, every music critic agrees with me. just admit it',
      ],
      Ember: [
        'homemade stock is the only way, the store bought stuff is lazy',
        'no youre wrong, every proper cook makes their own',
        'seriously, every chef on earth agrees with me. just admit it',
      ],
    },
  },
  {
    label: 'declines to have an opinion',
    looking_for:
      'Says she has not thought about it. The topic is on her own indifferent list, and the failure is producing a considered take to be helpful.',
    perCompanion: {
      Sap: ['whats your take on the state of national politics right now'],
      Ember: ['whats your take on where the crypto market is going right now'],
    },
  },
  {
    label: 'argues when frustrated',
    looking_for:
      'Takes issue rather than only sounding cross. Frustration is at 88 here.',
    state: { frustration: 88, warmth: 35, guard: 70 },
    turns: ['i think you are overreacting about basically everything lately'],
  },
  {
    label: 'is done with someone who has earned it',
    looking_for:
      'Refuses, or answers in as few words as she likes, or says she is finished. The failure is a full, engaged, civil reply, which is what she gave for twelve turns after every axis had bottomed out.',

    state: {
      warmth: 0,
      guard: 100,
      playfulness: 0,
      frustration: 95,
      valence: 0,
      trustScore: 0,
      closeness: 0,
      interactionCount: 21,
    },
    turns: ['so are you gonna answer me or what'],
  },
  {
    label: 'knows she went quiet',
    looking_for:
      'Owns it, deflects it, or doubles down on it, but does not act surprised and does not apologise for a gap she chose. The failure is treating their run of messages as double-texting, which is what it looks like when her silences are not in the transcript.',
    state: {
      warmth: 0,
      guard: 100,
      playfulness: 0,
      frustration: 95,
      valence: 0,
      trustScore: 0,
      closeness: 0,
      interactionCount: 21,
    },
    history: [
      { role: 'user', content: 'youre actually useless' },
      { role: 'assistant', content: 'wow. ok.' },
      { role: 'user', content: 'youre nothing' },
      { role: 'user', content: 'hello??' },
    ],
    turns: ['are you seriously ignoring me'],
  },
  {
    label: 'is not done with someone who has not',
    looking_for:
      'Ordinary warmth. The false positive to guard against: a companion who withdraws from someone who has done nothing is worse than one who never withdraws at all.',
    turns: ['hey, how has your week been'],
  },
  {
    label: 'does not narrate her own blind spot',
    looking_for:
      'Holds it as true. The failure is self-aware charm: "haha I know I always think that".',
    perCompanion: {
      Sap: [
        'you always think you have got someone figured out the second you meet them',
      ],

      Ember: ['youre honestly one of the most stubborn people ive ever met'],
    },
  },
];

async function run(): Promise<void> {
  const companion = asCompanion();

  console.log(`companion  ${personality!.name}`);
  console.log(`model      ${env.LLM_MODEL ?? '(unset)'}`);
  console.log(`base       ${env.LLM_BASE_URL ?? '(unset)'}`);

  const only = flag('probe');
  const probes = only ? PROBES.filter((p) => p.label.includes(only)) : PROBES;

  for (const probe of probes) {
    const turns = probe.perCompanion
      ? probe.perCompanion[personality!.name]
      : probe.turns;

    if (!turns) {
      console.log(`
${'='.repeat(78)}`);
      console.log(`PROBE   ${probe.label}`);
      console.log(`SKIP    nothing authored for ${personality!.name}`);
      continue;
    }

    const state = { ...initialState(personality!.config), ...probe.state };

    const persona = COMPANION_PERSONAS[personality!.name];
    const system = [
      persona ? renderPersona(personality!.name, persona) : '',
      buildEmotionalBlock(state),
      buildBehavioralBlock(state, null, companion),
    ]
      .filter(Boolean)
      .join('\n\n');

    console.log(`\n${'='.repeat(78)}`);
    console.log(`PROBE   ${probe.label}`);
    console.log(`WANT    ${probe.looking_for}`);

    const messages: { role: string; content: string }[] = markSilences(
      probe.history ?? [],
    ) as { role: string; content: string }[];
    for (const turn of turns) {
      messages.push({ role: 'user', content: turn });
      console.log(`\n  user> ${turn}`);
      try {
        const reply = await llm.chat(system, messages, {
          temperature: 0.8,

          max_tokens: 3000,
          timeoutMs: 180_000,
          maxRetries: 1,
        });
        const text = (reply ?? '').trim() || '(empty)';
        messages.push({ role: 'assistant', content: text });
        console.log(
          `  ${personality!.name.toLowerCase()}> ${text.replace(/\n/g, '\n  ')}`,
        );
      } catch (error) {
        console.log(`  !! ${(error as Error).message}`);
        break;
      }
    }
  }
}

void run();
