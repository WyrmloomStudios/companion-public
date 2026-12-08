export interface Said {
  role: string;
  content: string;
}

export interface Staleness {
  stale: boolean;

  why: string;
}

const WINDOW_TURNS = 6;

const POLAR_OPENERS = new Set([
  'am',
  'are',
  'can',
  'could',
  'did',
  'do',
  'does',
  'had',
  'has',
  'have',
  'is',
  'may',
  'might',
  'must',
  'shall',
  'should',
  'was',
  'were',
  'will',
  'would',
  'wanna',
  'want',
  'you',
]);

const ANSWERS = new Set([
  'absolutely',
  'always',
  'definitely',
  'exactly',
  'mhm',
  'mm',
  'nah',
  'never',
  'no',
  'nope',
  'not',
  'ok',
  'okay',
  'please',
  'sure',
  'yeah',
  'yep',
  'yes',
  'yup',
]);

const ANSWER_WORDS = 3;

const SHORT_WORDS = 8;

const NEW_ENOUGH = 1 / 3;

const EMPTY = new Set([
  'a',
  'about',
  'all',
  'am',
  'an',
  'and',
  'any',
  'are',
  'as',
  'at',
  'be',
  'been',
  'but',
  'by',
  'can',
  'did',
  'do',
  'dont',
  'for',
  'from',
  'get',
  'got',
  'had',
  'has',
  'have',
  'he',
  'her',
  'him',
  'his',
  'how',
  'i',
  'if',
  'im',
  'in',
  'is',
  'it',
  'its',
  'just',
  'know',
  'like',
  'me',
  'my',
  'no',
  'not',
  'of',
  'oh',
  'ok',
  'okay',
  'on',
  'one',
  'or',
  'our',
  'out',
  'she',
  'so',
  'that',
  'thats',
  'the',
  'their',
  'them',
  'then',
  'there',
  'they',
  'this',
  'to',
  'too',
  'up',
  'us',
  'was',
  'we',
  'well',
  'were',
  'what',
  'when',
  'who',
  'will',
  'with',
  'yeah',
  'yep',
  'yes',
  'you',
  'your',
  'youre',

  'actually',
  'anyway',
  'cool',
  'fine',
  'guess',
  'hah',
  'haha',
  'honestly',
  'lmao',
  'lol',
  'maybe',
  'mean',
  'nice',
  'probably',
  'really',
  'right',
  'same',
  'sure',
  'think',
  'though',
  'true',
]);

export function readStaleness(said: readonly Said[]): Staleness {
  const spoken = turnsOf(said);

  if (spoken.length < WINDOW_TURNS) {
    return { stale: false, why: 'not enough has been said yet' };
  }

  const window = spoken.slice(-WINDOW_TURNS);

  const theirs = window.filter((turn) => !turn.hers);

  if (theirs.some((turn) => turn.text.includes('?'))) {
    return { stale: false, why: 'they asked something' };
  }

  const longest = Math.max(...theirs.map((turn) => wordCount(turn.text)));
  if (longest > SHORT_WORDS) {
    return { stale: false, why: 'they are still saying something' };
  }

  const last = window[window.length - 1];
  const before = window[window.length - 2];
  if (!last.hers && before?.hers && answers(before.text, last.text)) {
    return { stale: false, why: 'they answered what was asked' };
  }

  const half = Math.floor(theirs.length / 2);
  const earlier = subjects(theirs.slice(0, half));
  const later = subjects(theirs.slice(half));

  if (!later.length) {
    return { stale: true, why: 'short, no questions, nothing being said' };
  }

  const fresh = later.filter((word) => !earlier.includes(word)).length;
  if (fresh / later.length > NEW_ENOUGH) {
    return { stale: false, why: 'something new came up' };
  }

  return { stale: true, why: 'short, no questions, going round in circles' };
}

export { SHORT_WORDS };

function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s']/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

export function subjectsOf(text: string): string[] {
  return words(text).filter((word) => word.length > 2 && !EMPTY.has(word));
}

export function wordCount(text: string): number {
  return words(text).length;
}

function subjects(spoken: readonly Turn[]): string[] {
  return spoken.flatMap((turn) => subjectsOf(turn.text));
}

export interface Turn {
  hers: boolean;
  text: string;
}

export function turnsOf(said: readonly Said[]): Turn[] {
  const out: Turn[] = [];
  for (const one of said) {
    const hers = one.role !== 'user';
    const last = out[out.length - 1];
    if (last && last.hers === hers) last.text += ` ${one.content}`;
    else out.push({ hers, text: one.content });
  }
  return out;
}

export function answers(asked: string, reply: string): boolean {
  const question = lastQuestion(asked);
  if (!question) return false;

  const opener = words(question)[0];
  if (!opener || !POLAR_OPENERS.has(opener)) return false;

  const back = words(reply);
  if (!back.length || back.length > ANSWER_WORDS) return false;
  return back.every((word) => ANSWERS.has(word));
}

function lastQuestion(text: string): string | null {
  const ends = text.lastIndexOf('?');

  if (ends < 0) return text;

  const upto = text.slice(0, ends);
  const starts = Math.max(
    upto.lastIndexOf('.'),
    upto.lastIndexOf('!'),
    upto.lastIndexOf('?'),
    upto.lastIndexOf('\n'),
  );
  return upto.slice(starts + 1);
}
