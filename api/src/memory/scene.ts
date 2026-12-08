export interface Line {
  role: string;
  content: string;
}

const PROPOSES =
  /\b(?:let'?s|lets|shall we|can we|could we|wanna|want to|how about|we should|ok(?:ay)?,? you)\b/i;

const CASTS_YOU = [
  /\byou(?:'?ll)?\s+(?:can\s+|could\s+|should\s+)?be\s+(?:the|a|an|my)\s+\w+/i,

  /\byou(?:'?re)?\s+(?:play|playing|are playing)\s+(?:as\s+)?(?:the|a|an|my)\s+\w+/i,

  /\bpretend\s+(?:you|we)\s*(?:'?re|are)?\s*(?:the|a|an|my)\s+\w+/i,
  /\bpretend\s+to\s+be\s+(?:the|a|an|my)\s+\w+/i,

  /\bimagine\s+(?:we|you)\s*(?:'?re|are)?\s*(?:the\s+|a\s+|an\s+)?\w+/i,
];

const NAMES_THE_GAME =
  /\b(?:role[\s-]?play(?:ing)?|rp|in character|out of character|break character)\b/i;

const REFUSES = /\b(?:not|never|n'?t|rather not|no)\b[^.!?]{0,24}$/i;

const THE_X_THING = /\b(?:do|doing)\s+the\s+\w+(?:\s+\w+)?\s+thing\b/i;

const ACT_IT_OUT = /\bact(?:ing)?\s+(?:it|this|that)\s+out\b/i;

const IDIOMS = /\byou\s+be\s+the\s+(?:judge|bigger|one)\b/i;

function proposesAScene(text: string): boolean {
  if (IDIOMS.test(text)) return false;

  if (CASTS_YOU.some((pattern) => pattern.test(text))) return true;

  const named = NAMES_THE_GAME.exec(text);
  if (named && !REFUSES.test(text.slice(0, named.index))) return true;

  if (!PROPOSES.test(text)) return false;

  return THE_X_THING.test(text) || ACT_IT_OUT.test(text);
}

const NARRATION = /\*([^*\n]+)\*/g;

const BOLD = /\*\*[^\n]*?\*\*/g;

const ENOUGH_WORDS = 3;

function narratesAction(text: string): boolean {
  for (const [, inside] of text.replace(BOLD, ' ').matchAll(NARRATION)) {
    if (inside.trim().split(/\s+/).length >= ENOUGH_WORDS) return true;
  }

  return false;
}

const ENOUGH_NARRATION = 2;

export function sceneStartsAt(lines: readonly Line[]): number | null {
  let firstNarrated: number | null = null;
  let narrated = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const text = lines[i]?.content ?? '';

    if (proposesAScene(text)) return firstNarrated ?? i;

    if (narratesAction(text)) {
      if (firstNarrated === null) firstNarrated = i;
      narrated += 1;
      if (narrated >= ENOUGH_NARRATION) return firstNarrated;
    }
  }

  return null;
}

export function beforeTheScene<T extends Line>(lines: readonly T[]): T[] {
  const at = sceneStartsAt(lines);
  return at === null ? [...lines] : lines.slice(0, at);
}
