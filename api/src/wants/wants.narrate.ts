import { Heeded, WantRow } from './wants.repository';

export const STILL_FRESH_MS = 48 * 60 * 60 * 1000;

export const ASKED_RECENTLY_MS = 2 * 60 * 60 * 1000;

export type WantStance = 'wait' | 'raise' | 'asked';

export interface WantTemperament {
  dominance: number;
  assertiveness: number;
}

const ENOUGH_TO_SAY = 3;

export function buildWantsBlock(
  want: WantRow | null,
  stance: WantStance,
  temperament: WantTemperament,
  heeded: Heeded,
  now = new Date(),
): string {
  if (!want) return '';
  const lines: string[] = [];
  const bold = temperament.dominance >= 0.6;
  const shy = temperament.assertiveness < 0.4;

  if (want.status === 'forming') {
    lines.push(`- You want them to ${want.what}.`);
    lines.push(`- In your own words: "${want.because}"`);
    if (want.deadlineHint)
      lines.push(
        `- You had in mind: ${want.deadlineHint}. A thought until you say it; once you say it, it is what you asked for.`,
      );
    if (stance === 'asked')
      lines.push(
        '- You have asked, or started to. Do not ask again this turn; let them answer.',
      );
    else if (stance === 'raise')
      lines.push(
        '- The conversation has gone quiet, and this is on your mind. Ask now, as yourself.',
      );
    else
      lines.push(
        '- You have not asked yet. It keeps. If the moment is there, ask, in your own words; if not, not.',
      );
    if (bold)
      lines.push(
        '- You do not dress it up as a favour you are embarrassed about. You say what you want.',
      );
    if (shy)
      lines.push(
        '- You might circle it before you say it. That is fine; just do not pretend you want nothing.',
      );
  } else if (want.status === 'voiced') {
    lines.push(
      `- You asked them to ${want.what}. Where that stands is under what has been agreed or asked between you.`,
    );
  } else {
    const settledAt = want.settledAt?.getTime() ?? 0;
    if (now.getTime() - settledAt > STILL_FRESH_MS) return '';
    switch (want.status) {
      case 'satisfied':
        lines.push(
          want.settledWhy === 'partly'
            ? `- They partly did what you asked: ${want.what}. Some of it, not all.`
            : `- They did what you asked: ${want.what}. You asked, and they came through.`,
        );
        break;
      case 'refused':
        lines.push(`- They said no to ${want.what}. Theirs to say no to.`);
        if (bold) lines.push('- You do not ask twice.');
        else if (shy) lines.push('- You let it go, and it shows a little.');
        break;
      case 'missed':
        lines.push(
          `- You asked them to ${want.what}. They agreed, and it did not happen.`,
        );
        break;
      case 'let_go':
        if (want.settledWhy === 'never_asked')
          lines.push(
            `- You meant to ask them to ${want.what} and never did. It passed.`,
          );
        else if (want.settledWhy === 'withdrawn')
          lines.push(`- You asked them to ${want.what}, then took it back.`);
        else return '';
        break;
    }
  }

  lines.push(...heededLines(heeded));
  lines.push('- Do not recite this. It is a want, not an agenda.');

  return ['WHAT YOU WANT FROM THEM:', ...lines].join('\n');
}

export function heededLines(heeded: Heeded): string[] {
  const lines: string[] = [];
  if (heeded.settled >= ENOUGH_TO_SAY) {
    const yes = heeded.saidYes / heeded.settled;
    if (yes >= 0.6) lines.push('- When you ask, they usually say yes.');
    else if (yes <= 0.4) lines.push('- When you ask, they often say no.');
  }
  if (heeded.agreed >= ENOUGH_TO_SAY) {
    const through = heeded.cameThrough / heeded.agreed;
    if (through >= 0.6)
      lines.push('- When they agree to something, they usually come through.');
    else if (through <= 0.4)
      lines.push(
        '- When they agree to something, they often do not follow through.',
      );
  }
  return lines;
}
