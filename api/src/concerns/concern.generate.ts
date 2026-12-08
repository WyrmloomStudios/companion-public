import { asOneOf, asRecord } from '../common/untrusted';
import { ConcernSeed } from './concern.seeds';

const KINDS = ['personal', 'relational', 'commitment'] as const;
const DISCLOSURES = ['volunteer', 'when_relevant', 'only_if_asked'] as const;

const DEFAULT_WEIGHT = 5;

const MAX_DESCRIPTION = 300;

function exactString(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max) return null;
  return trimmed;
}

function exactWeight(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_WEIGHT;
  }
  if (value < 1 || value > 10) return DEFAULT_WEIGHT;
  return Math.round(value);
}

function namesThemselves(text: string, companionName?: string): boolean {
  if (!companionName) return false;
  const escaped = companionName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\b${escaped}\\b`, 'i').test(text);
}

const SPEAKS_AS_SELF = /\b(I|I'm|I've|my|mine|we|we're|our)\b/;

const OPENS_IN_THIRD_PERSON = /^(she|her|he|him|his|they|their|them)\b/i;

const OWN_THING =
  /\b(her|his|their) (own|goal|plan|job|degree|transfer|career|project|health|thesis|course)\b/i;

export function inOwnVoice(text: string, companionName?: string): boolean {
  const trimmed = text.trim();

  if (namesThemselves(trimmed, companionName)) return false;

  if (OPENS_IN_THIRD_PERSON.test(trimmed)) return false;

  if (!SPEAKS_AS_SELF.test(trimmed) && OWN_THING.test(trimmed)) {
    return false;
  }

  return true;
}

export function toGeneratedConcern(
  value: unknown,
  companionName?: string,
): ConcernSeed | null {
  const record = asRecord(value);
  if (!record) return null;

  const description = exactString(record.description, MAX_DESCRIPTION);
  if (!description) return null;

  if (!inOwnVoice(description, companionName)) return null;

  const voiced = (raw: unknown): string | undefined => {
    const text = exactString(raw, MAX_DESCRIPTION);
    return text && inOwnVoice(text, companionName) ? text : undefined;
  };

  return {
    kind: asOneOf(record.kind, KINDS) ?? 'personal',
    description,
    weight: exactWeight(record.weight),
    disclosure: asOneOf(record.disclosure, DISCLOSURES) ?? 'when_relevant',
    desiredOutcome: voiced(record.desiredOutcome),
    nextAction: voiced(record.nextAction),
    obstacle: voiced(record.obstacle),
    stakes: voiced(record.stakes),
  };
}

export interface ConcernPromptInput {
  companionName: string;

  persona: string;

  existing: string[];

  recentEvents: string[];
}

export function buildConcernPrompt(input: ConcernPromptInput): string {
  const existing = input.existing.length
    ? input.existing.map((c) => `- ${c}`).join('\n')
    : '- (nothing yet)';

  const events = input.recentEvents.length
    ? input.recentEvents.map((e) => `- ${e}`).join('\n')
    : '- (nothing recorded)';

  return `You are writing one new open loop in ${input.companionName}'s life — something they are trying to do that is not finished and could still go either way.

WHO THEY ARE:
${input.persona}

WHAT THEY ARE ALREADY TRYING TO DO (propose something different):
${existing}

WHAT HAS HAPPENED TO THEM RECENTLY (the new concern should plausibly arise from their life, not arrive from nowhere):
${events}

RULES:
- Write in FIRST PERSON, as ${input.companionName}. "getting my transfer signed off", never "getting their transfer signed off". This is the most important rule and a proposal that breaks it is discarded.
- Ordinary scale. A person's real open loops are things like a conversation they are avoiding, a course half-finished, a relative who will not see a doctor. Not life-changing, not trivial.
- It should be unfinished and able to go badly. A concern that cannot fail is not a concern.
- Do not resolve it, and do not make it tidy.
- \`disclosure\` is about whether they would RAISE it, not how much it matters. Most ordinary things somebody is chasing are "volunteer" -- they would mention it unprompted to someone they talk to. Use "when_relevant" when it would come up only if the conversation went near it, and "only_if_asked" when it is private, embarrassing, or somebody else's business to tell. Weight and disclosure are independent: a heavy thing can be freely talked about and a small thing can be private.

Reply with JSON only:
{
  "kind": "personal" | "relational" | "commitment",
  "description": "what I'm trying to do, in my own words",
  "weight": 1-10 (how much a setback here would actually cost me),
  "disclosure": "volunteer" (I would bring this up myself) | "when_relevant" (only if the conversation goes near it) | "only_if_asked" (I would not raise this),
  "desiredOutcome": "what finished looks like, or null",
  "nextAction": "what I intend to do next, or null",
  "obstacle": "what is in the way, or null",
  "stakes": "why it matters to me, or null"
}`;
}
