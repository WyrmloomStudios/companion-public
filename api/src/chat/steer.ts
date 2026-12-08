import {
  answers,
  SHORT_WORDS,
  subjectsOf,
  turnsOf,
  wordCount,
} from './staleness';

export function fellFlat(input: {
  question: string;

  said: readonly { role: string; content: string }[];
}): boolean {
  const spoken = turnsOf(input.said);
  const theirs = spoken[spoken.length - 1];
  const hers = spoken[spoken.length - 2];
  if (!theirs || !hers) return false;
  if (theirs.hers || !hers.hers) return false;

  const asked = new Set(subjectsOf(input.question));
  if (!asked.size) return false;

  const raised = subjectsOf(hers.text).some((word) => asked.has(word));
  if (!raised) return false;

  const tookItUp = subjectsOf(theirs.text).some((word) => asked.has(word));
  if (tookItUp) return false;

  if (theirs.text.includes('?')) return false;

  if (answers(hers.text, theirs.text)) return false;

  return wordCount(theirs.text) <= SHORT_WORDS;
}

export function alreadyRaised(
  question: string,
  said: readonly { role: string; content: string }[],
): boolean {
  const asked = new Set(subjectsOf(question));
  if (!asked.size) return false;

  return turnsOf(said).some(
    (turn) =>
      turn.hers && subjectsOf(turn.text).some((word) => asked.has(word)),
  );
}

export function stillOpen(
  wondering: { question: string } | null | undefined,
  raisedAlready?: (question: string) => boolean,
): boolean {
  if (!wondering) return false;
  return !raisedAlready?.(wondering.question);
}

export interface Candidate {
  description: string;

  disclosure: string;

  unmentioned: boolean;
}

export type Steer =
  | { toward: 'wondering' }
  | { toward: 'want' }
  | { toward: 'concern'; what: string };

export function pickSteer(input: {
  stale: boolean;

  wondering: boolean;

  want?: boolean;
  concerns: readonly Candidate[];
}): Steer | null {
  if (!input.stale) return null;

  if (input.wondering) return { toward: 'wondering' };

  if (input.want) return { toward: 'want' };

  const worth = input.concerns.find(
    (one) => one.disclosure === 'volunteer' && one.unmentioned,
  );
  if (worth) return { toward: 'concern', what: worth.description };

  return null;
}

export function steerFor<W extends { question: string }>(input: {
  stale: boolean;
  wondering: W | null | undefined;

  want?: boolean;
  concerns: readonly Candidate[];

  raisedAlready?: (question: string) => boolean;
}): {
  steer: Steer | null;
  wondering: W | null;

  stance: 'wait' | 'raise' | 'asked';
} {
  const open = stillOpen(input.wondering, input.raisedAlready);
  const steer = pickSteer({
    stale: input.stale,
    wondering: open,
    want: input.want,
    concerns: input.concerns,
  });

  const stance = !input.wondering
    ? 'wait'
    : !open
      ? 'asked'
      : steer?.toward === 'wondering'
        ? 'raise'
        : 'wait';

  return { steer, wondering: input.wondering ?? null, stance };
}

export function buildSteerBlock(steer: Steer | null): string {
  if (!steer || steer.toward !== 'concern') return '';

  return [
    'THIS CONVERSATION HAS RUN OUT OF STEAM:',
    `- you could move it toward this, if you want to: ${steer.what}`,
    '',
    'Only if you want to, and only as something on your mind rather than a',
    'change of subject announced. Do not say the conversation has gone quiet',
    'and do not ask what they want to talk about instead -- bring up the',
    'thing, the way somebody does when it has been sitting with them.',
    'Letting it stay quiet is also fine.',
  ].join('\n');
}
