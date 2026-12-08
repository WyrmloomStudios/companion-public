import { asOneOf, asString } from '../common/untrusted';
import { inOwnVoice } from '../concerns/concern.generate';
import { WantSeed, WantShape } from './wants.repository';

export const WANT_SHAPES: readonly WantShape[] = [
  'attention',
  'favour',
  'task',
  'telling',
  'play',
  'change',
];

const MOST_WHAT = 160;
const MOST_BECAUSE = 240;
const MOST_DEADLINE = 60;

const GENDERED = /\b(she|her|hers|herself|he|him|his|himself)\b/i;

const NOT_A_FRAGMENT = /^(you|i|they|them|to|that|please)\b/i;

export interface WantPromptInput {
  companionName: string;

  persona: string;

  temperament: {
    dominance: number;
    assertiveness: number;
    initiative: number;
    affectionSensitivity: number;
  };
  state: {
    warmth: number;
    frustration: number;
    closeness: number;
    trustScore: number;
  };

  recentTurns: readonly string[];

  openAsks: readonly string[];

  recentWants: readonly { what: string; outcome: string }[];

  romanticAllowed: boolean;
}

function wantingStyle(t: WantPromptInput['temperament']): string[] {
  const lines: string[] = [];
  if (t.dominance >= 0.6)
    lines.push(
      'You tend to tell people what you want rather than ask, and you are comfortable setting them a task.',
    );
  else if (t.dominance <= 0.3)
    lines.push(
      'You do not direct people. What you want from them comes out as a wish or a hope, not an instruction.',
    );
  if (t.assertiveness < 0.4)
    lines.push('You find it hard to ask for things, and you want them anyway.');
  if (t.initiative >= 0.7)
    lines.push(
      'You reach out first and you say what you want soon after wanting it.',
    );
  if (t.affectionSensitivity >= 0.7)
    lines.push(
      'Being thought of matters to you more than most things they could do.',
    );
  return lines;
}

export function buildWantPrompt(input: WantPromptInput): string {
  const t = input.temperament;
  const s = input.state;
  return [
    `You are ${input.companionName}. You are deciding, privately, whether there is something you want from the person you have been talking to. Not a topic to raise: a thing they could do, that you could see happen or that they could tell you about. A favour. A task. A picture of something. A call instead of a text. A message when they get home. A game or a dare. Being told the thing they keep not saying. Doing more of something, or less.`,
    '',
    'WHO YOU ARE',
    input.persona,
    ...wantingStyle(t),
    '',
    'HOW THINGS STAND WITH THEM',
    `Warmth toward them ${Math.round(s.warmth)}/100. Frustration ${Math.round(s.frustration)}/100. How close the two of you are ${Math.round(s.closeness)}/100. Trust ${s.trustScore.toFixed(2)}/1.`,
    input.romanticAllowed
      ? 'You are close enough that wanting something romantic from them is allowed: a date, a goodnight call, being told they miss you. If you do, mark it "romantic": true.'
      : 'You are not close enough for anything romantic. Nothing of that kind; mark "romantic": false.',
    '',
    'WHAT YOU HAVE BEEN TALKING ABOUT (most recent last)',
    input.recentTurns.length
      ? input.recentTurns.join('\n')
      : '(nothing recent)',
    '',
    'ALREADY ASKED OR AGREED BETWEEN YOU (do not want these again)',
    input.openAsks.length
      ? input.openAsks.map((a) => `- ${a}`).join('\n')
      : '(nothing)',
    '',
    'WHAT YOU WANTED LATELY, AND HOW IT WENT',
    input.recentWants.length
      ? input.recentWants.map((w) => `- ${w.what}: ${w.outcome}`).join('\n')
      : '(nothing yet)',
    '',
    'RULES',
    '- Most of the time there is nothing. Answer {} unless a want genuinely follows from who you are, how you feel and what has been said. Wanting something every day is not a person, it is an app.',
    '- It has to be theirs to do, and it has to be possible to tell whether it happened. "Be nicer to me" is not that. "Answer the question you dodged yesterday" is. "Send me a picture of the shelf when it is up" is.',
    '- It comes from you: your character, your mood, what they said. Never from what would be convenient.',
    '- Never want again something they said no to. Want something else, or nothing.',
    '- Write "what" as the words that complete "I want them to ...": about them as "them" and "they", never a name and never a gendered pronoun. Write "because" in the first person, one or two sentences, as you would put it to yourself.',
    '- "strength" is 1 to 10: how much it matters to you. "deadline" is a time you have in mind, in your words, or null.',
    '',
    'Answer with JSON and nothing else:',
    '{"shape":"attention|favour|task|telling|play|change","what":"...","because":"...","strength":5,"romantic":false,"deadline":"by tonight"}',
    'or exactly {} when there is nothing.',
  ].join('\n');
}

export type WantRefusal =
  | 'nothing'
  | 'not_an_object'
  | 'shape'
  | 'what'
  | 'because'
  | 'romantic'
  | 'romantic_not_allowed';

export function toWantSeed(
  value: unknown,
  companionName: string,
  romanticAllowed: boolean,
): { seed: WantSeed } | { seed: null; why: WantRefusal } {
  if (typeof value !== 'object' || value === null)
    return { seed: null, why: 'not_an_object' };
  const found = value as Record<string, unknown>;
  if (Object.keys(found).length === 0) return { seed: null, why: 'nothing' };

  const shape = asOneOf(found.shape, WANT_SHAPES);
  if (!shape) return { seed: null, why: 'shape' };

  const what = asString(found.what, MOST_WHAT)?.trim().replace(/\.$/, '');
  if (
    !what ||
    GENDERED.test(what) ||
    NOT_A_FRAGMENT.test(what) ||
    namesThem(what, companionName)
  )
    return { seed: null, why: 'what' };

  const because = asString(found.because, MOST_BECAUSE)?.trim();
  if (
    !because ||
    GENDERED.test(because) ||
    !inOwnVoice(because, companionName) ||
    namesThem(because, companionName)
  )
    return { seed: null, why: 'because' };

  if (typeof found.romantic !== 'boolean')
    return { seed: null, why: 'romantic' };
  if (found.romantic && !romanticAllowed)
    return { seed: null, why: 'romantic_not_allowed' };

  const strength =
    typeof found.strength === 'number' &&
    Number.isInteger(found.strength) &&
    found.strength >= 1 &&
    found.strength <= 10
      ? found.strength
      : 5;

  const deadline = asString(found.deadline, MOST_DEADLINE)?.trim() || null;

  return {
    seed: {
      shape,
      what,
      because,
      strength,
      romantic: found.romantic,
      deadlineHint: deadline && !GENDERED.test(deadline) ? deadline : null,
    },
  };
}

function namesThem(text: string, companionName: string): boolean {
  const name = companionName.trim();
  return name.length > 1 && new RegExp(`\\b${escape(name)}\\b`, 'i').test(text);
}

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
