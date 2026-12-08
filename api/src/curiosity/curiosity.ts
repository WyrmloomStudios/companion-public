import { asRecord, asString } from '../common/untrusted';

export interface Wondering {
  question: string;

  because: string;
}

const MAX_QUESTION = 120;
const MAX_BECAUSE = 160;

const ABOUT_THEM = /\b(?:you|your|yours|their|his|their|my)\b/i;

const ABOUT_A_PERSON =
  /\b(?:who is|who's|address of|phone number|where does .+ live|net worth|linkedin|facebook|instagram profile)\b/i;

export function toWondering(value: unknown): Wondering | null {
  const record = asRecord(value);
  if (!record) return null;

  const question = asString(record.question, MAX_QUESTION);
  const because = asString(record.because, MAX_BECAUSE);

  if (!question || !because) return null;

  if (ABOUT_THEM.test(question)) return null;
  if (ABOUT_A_PERSON.test(question)) return null;

  return { question, because };
}

export type WonderingStance = 'wait' | 'raise' | 'asked';

export function renderWondering(
  wondering: Wondering | null,

  stance: WonderingStance = 'wait',
): string {
  if (!wondering) return '';

  if (stance === 'asked') {
    return [
      'SOMETHING YOU ASKED THEM AND THEY HAVE NOT ANSWERED:',
      `- ${wondering.question}`,
      '',
      'You have already asked them this, so do not ask again. You still',
      'have not looked it up, so you do not have the answer: no dates, no',
      'names, no "I think it is", and do not work it out from your own',
      'background. Let it drop rather than filling the quiet by answering',
      'it yourself.',
    ].join('\n');
  }

  return [
    'SOMETHING YOU HAVE BEEN MEANING TO LOOK INTO:',
    `- ${wondering.question}`,
    `  why: ${wondering.because}`,
    '',
    ...(stance === 'raise'
      ? [
          'This conversation has run out of steam, so asking them about this',
          'yourself is a fair thing to do if you feel like it. Not as an',
          'announced change of subject -- just the thing you have been meaning',
          'to ask about.',
          '',
          'Ask it, and leave it asked. You have not looked it up, so you do',
          'not have the answer: no dates, no names, no "I think it is". If',
          'they do not pick it up, let it drop rather than filling the quiet',
          'by answering it yourself.',
        ]
      : [
          'You have not looked it up yet. Do not bring this up for its own sake,',
          'and do not talk as though you already know the answer. If it comes up',
          'naturally, it is fine to say you have been meaning to find out.',
        ]),
  ].join('\n');
}

export function stillCares(
  wondering: Wondering,
  reasons: readonly string[],
): boolean {
  if (!wondering.because.startsWith(FROM_LIFE)) return true;

  const cause = wondering.because.slice(FROM_LIFE.length).trim();
  return reasons.some((line) => line.trim() === cause);
}

export const FROM_LIFE = 'because of this:';
