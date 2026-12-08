import { topicWords } from '../concerns/concern.mention';

export type RouteKind = 'known' | 'heard' | 'interest' | 'life' | 'lately';

export interface Route {
  kind: RouteKind;

  because: string;
}

export interface WhatSheHasAround {
  known?: readonly string[];

  heard?: readonly string[];

  interests?: readonly string[];

  life?: readonly string[];

  lately?: readonly string[];

  now?: string | null;
}

function shares(query: Set<string>, source: string): boolean {
  if (query.size === 0) return false;

  for (const word of topicWords(source)) {
    if (query.has(word)) return true;
  }

  return false;
}

export function howSheWouldKnow(
  question: string,
  around: WhatSheHasAround,
): Route | null {
  const asked = topicWords(question);
  if (asked.size === 0) return null;

  for (const subject of around.known ?? []) {
    if (shares(asked, subject)) return { kind: 'known', because: subject };
  }

  for (const line of around.heard ?? []) {
    if (shares(asked, line)) return { kind: 'heard', because: line };
  }

  for (const activity of around.lately ?? []) {
    if (shares(asked, activity)) return { kind: 'lately', because: activity };
  }

  for (const fact of around.life ?? []) {
    if (shares(asked, fact)) return { kind: 'life', because: fact };
  }

  for (const interest of around.interests ?? []) {
    if (shares(asked, interest)) {
      return { kind: 'interest', because: interest };
    }
  }

  return null;
}

export function didNotSeeIt(question: string): string {
  return [
    `You have no way of knowing about this. You did not see it, you were`,
    `not there, and nobody has told you.`,
    ``,
    `Say so plainly and move on -- and if you would be curious, ask them`,
    `about it. Do not guess, do not hedge as though you half-remember, and`,
    `do not apologise for not having looked it up.`,
    ``,
    `What was asked: ${question}`,
  ].join('\n');
}
