import { beforeTheScene } from './scene';

export function beforeAnyScene<
  T extends { who: string | null; content: string },
>(lines: readonly T[]): T[] {
  const kept = beforeTheScene(
    lines.map((l) => ({ ...l, role: l.who === 'You' ? 'assistant' : 'user' })),
  );
  return lines.slice(0, kept.length);
}

export function groupClaimsTranscript(
  lines: readonly { who: string | null; content: string }[],
): string {
  return lines
    .map((l) => (l.who === null ? `(${l.content})` : `${l.who}: ${l.content}`))
    .join('\n');
}

export function groupClaimsOpening(cast: {
  me: string;
  others: readonly string[];
  userName: string;
}): string {
  const everyoneElse = cast.others.length
    ? `${cast.userName} (the USER) and ${cast.others.join(', ')}`
    : `${cast.userName} (the USER)`;

  return (
    'You are reading a group chat and noting what the ASSISTANT said about themselves. ' +
    `The ASSISTANT is ${cast.me}, whose lines are marked "You:". Everyone else -- ${everyoneElse} -- ` +
    'is somebody else: nothing they say is a claim by the assistant, however it is phrased, ' +
    'and what the assistant says about them is about them, not about the assistant.'
  );
}
