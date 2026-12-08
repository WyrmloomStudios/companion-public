import { stripLongDashes } from './punctuation';

export interface TextingStyle {
  clumsiness: number;

  informality: number;

  deliberateness: number;
}

export const NEAT: TextingStyle = {
  clumsiness: 0.15,
  informality: 0.3,
  deliberateness: 0.5,
};

interface Shorthand {
  tier: number;
  pattern: RegExp;
  replacement: string;
}

const SHORTHAND: readonly Shorthand[] = [
  { tier: 0.3, pattern: /\bi am\b/g, replacement: 'im' },
  { tier: 0.3, pattern: /\bI am\b/g, replacement: 'Im' },

  {
    tier: 0.3,
    pattern: /\bi have (?=been|got|seen|had|done|heard|told)/gi,
    replacement: 'ive ',
  },
  { tier: 0.55, pattern: /\bi have to\b/gi, replacement: 'i gotta' },
  { tier: 0.3, pattern: /\bi will\b/gi, replacement: 'ill' },
  { tier: 0.3, pattern: /\byou are\b/gi, replacement: 'youre' },
  { tier: 0.3, pattern: /\bit is\b/gi, replacement: 'its' },
  { tier: 0.3, pattern: /\bthat is\b/gi, replacement: 'thats' },
  { tier: 0.3, pattern: /\bcannot\b/gi, replacement: 'cant' },
  {
    tier: 0.3,
    pattern: /\bi (?:do not|don['']?t) know\b/gi,
    replacement: 'idk',
  },
  { tier: 0.3, pattern: /\bto be honest\b/gi, replacement: 'tbh' },
  { tier: 0.3, pattern: /\bright now\b/gi, replacement: 'rn' },
  { tier: 0.3, pattern: /\bgoing to\b/gi, replacement: 'gonna' },
  { tier: 0.3, pattern: /\bwant to\b/gi, replacement: 'wanna' },
  { tier: 0.3, pattern: /\bkind of\b/gi, replacement: 'kinda' },
  { tier: 0.3, pattern: /\bsort of\b/gi, replacement: 'sorta' },
  { tier: 0.3, pattern: /\bout of\b/gi, replacement: 'outta' },
  { tier: 0.3, pattern: /\boh my god\b/gi, replacement: 'omg' },
  { tier: 0.3, pattern: /\bby the way\b/gi, replacement: 'btw' },

  { tier: 0.55, pattern: /\bprobably\b/gi, replacement: 'prob' },
  { tier: 0.55, pattern: /\bbecause\b/gi, replacement: 'bc' },
  { tier: 0.55, pattern: /\bi am not sure\b/gi, replacement: 'not sure' },
  { tier: 0.55, pattern: /\bnot going to\b/gi, replacement: 'not gonna' },
  { tier: 0.55, pattern: /\byes\b/gi, replacement: 'yeah' },
  { tier: 0.55, pattern: /\bno\b(?=[.,!?]|$)/gi, replacement: 'nah' },
  { tier: 0.55, pattern: /\bwhatever\b/gi, replacement: 'whatever' },

  { tier: 0.8, pattern: /\bwhat are you doing\b/gi, replacement: 'wyd' },
  { tier: 0.8, pattern: /\bhow about you\b/gi, replacement: 'hbu' },
  { tier: 0.8, pattern: /\bfor real\b/gi, replacement: 'fr' },
  { tier: 0.8, pattern: /\bnot gonna lie\b/gi, replacement: 'ngl' },
  { tier: 0.8, pattern: /\byou\b/gi, replacement: 'u' },
  { tier: 0.8, pattern: /\byour\b/gi, replacement: 'ur' },
  { tier: 0.8, pattern: /\bare\b(?=\s)/gi, replacement: 'r' },
];

const AGREEMENT = /^(ok|okay|alright|sure)([.!]*)$/i;

function applyShorthand(
  text: string,
  informality: number,
  random: Random,
): string {
  const standalone = AGREEMENT.exec(text.trim());
  if (standalone && informality > 0.55 && random() < informality) {
    return random() < 0.5 ? 'kk' : 'k';
  }

  let out = text;
  for (const { tier, pattern, replacement } of SHORTHAND) {
    if (informality < tier) continue;

    const reach = Math.min(0.9, (informality - tier) * 2 + 0.45);
    out = out.replace(pattern, (match) =>
      random() < reach ? replacement : match,
    );
  }

  return out;
}

export const TEXTING_STYLES: Record<string, TextingStyle> = {
  Sap: { clumsiness: 0.8, informality: 0.9, deliberateness: 0.15 },

  Ember: { clumsiness: 0.25, informality: 0.45, deliberateness: 0.55 },

  Andrea: { clumsiness: 0.3, informality: 0.7, deliberateness: 0.85 },

  Maze: { clumsiness: 0.7, informality: 0.85, deliberateness: 0.3 },

  Darek: { clumsiness: 0.35, informality: 0.75, deliberateness: 0.5 },

  Paloma: { clumsiness: 0.5, informality: 0.85, deliberateness: 0.25 },

  Hannah: { clumsiness: 0.35, informality: 0.35, deliberateness: 0.6 },

  Margo: { clumsiness: 0.1, informality: 0.9, deliberateness: 0.75 },

  Imogen: { clumsiness: 0.15, informality: 0.2, deliberateness: 0.85 },
};

export function textingStyleFor(name: string | null | undefined): TextingStyle {
  return (name ? TEXTING_STYLES[name] : undefined) ?? NEAT;
}

export interface TypingState {
  energy: number;

  intensity: number;

  drowsiness: number;

  seriousness: number;
}

export function effectiveInformality(
  style: TextingStyle,
  state: TypingState,
): number {
  const loosened = style.informality * (1 + state.drowsiness);
  const tightening = state.seriousness * style.deliberateness * 0.75;

  return Math.max(0, Math.min(1, loosened * (1 - tightening)));
}

export type Random = () => number;

const MAX_TYPO_RATE = 0.17;

export function typoRate(style: TextingStyle, state: TypingState): number {
  const rate =
    style.clumsiness *
    0.14 *
    (0.6 + (state.energy / 100) * 0.8) *
    (0.7 + (state.intensity / 100) * 0.6) *
    (1 + state.drowsiness * 2.5);

  return Math.min(MAX_TYPO_RATE, rate);
}

function isProtected(word: string): boolean {
  return (
    word.length < 4 ||
    /\d/.test(word) ||
    /^https?:/i.test(word) ||
    word.includes('@') ||
    word.includes('/') ||
    word === word.toUpperCase()
  );
}

function caseIsMeaningful(token: string): boolean {
  return (
    isAcronym(token) ||
    /^https?:/i.test(token) ||
    token.includes('@') ||
    token.includes('/') ||
    (/[A-Z]/.test(token.slice(1)) && /[\d_]/.test(token))
  );
}

const NEIGHBOURS: Record<string, string> = {
  a: 'qwsz',
  b: 'vghn',
  c: 'xdfv',
  d: 'serfcx',
  e: 'wsdr',
  f: 'drtgvc',
  g: 'ftyhbv',
  h: 'gyujnb',
  i: 'ujko',
  j: 'huikmn',
  k: 'jiolm',
  l: 'kop',
  m: 'njk',
  n: 'bhjm',
  o: 'iklp',
  p: 'ol',
  q: 'wa',
  r: 'edft',
  s: 'awedxz',
  t: 'rfgy',
  u: 'yhji',
  v: 'cfgb',
  w: 'qase',
  x: 'zsdc',
  y: 'tghu',
  z: 'asx',
};

function mistype(word: string, random: Random): string {
  const at = 1 + Math.floor(random() * (word.length - 1));
  const kind = random();
  const letter = word[at].toLowerCase();

  if (kind < 0.4) {
    const nearby = NEIGHBOURS[letter];
    if (!nearby) return word;
    const replacement = nearby[Math.floor(random() * nearby.length)];
    return word.slice(0, at) + replacement + word.slice(at + 1);
  }

  if (kind < 0.7 && at < word.length - 1) {
    return word.slice(0, at) + word[at + 1] + word[at] + word.slice(at + 2);
  }

  if (kind < 0.85) return word.slice(0, at) + word[at] + word.slice(at);

  return word.slice(0, at) + word.slice(at + 1);
}

function isAcronym(word: string): boolean {
  const bare = word.replace(/[^A-Za-z]/g, '');
  return bare.length > 1 && bare === bare.toUpperCase();
}

function dropApostrophe(word: string): string {
  return word.replace(/[''](?=[a-z])/gi, '');
}

export function applyTexting(
  text: string,
  style: TextingStyle,
  state: TypingState,
  random: Random,
): string {
  if (!text.trim()) return text;

  const clean = stripLongDashes(text);

  const rate = typoRate(style, state);
  const looseness = effectiveInformality(style, state);

  const spoken = applyShorthand(clean, looseness, random);

  const typed = spoken
    .split(/(\s+)/)
    .map((token) => {
      if (!token.trim()) return token;

      const match = /^(.*?)([.,!?;:]*)$/.exec(token);
      const word = match?.[1] ?? token;
      const tail = match?.[2] ?? '';

      if (isProtected(word)) return token;

      let out = word;
      if (random() < looseness * 0.5) out = dropApostrophe(out);
      if (random() < rate) out = mistype(out, random);

      return out + tail;
    })
    .join('');

  return applyCasualForm(deAiify(typed), looseness, random);
}

function deAiify(text: string): string {
  return text
    .replace(/\s+[—–]\s+/g, ', ')
    .replace(/[—–]/g, '-')

    .replace(/…/g, '...');
}

function applyCasualForm(
  text: string,
  looseness: number,
  random: Random,
): string {
  let out = text;

  if (looseness > 0.8 && random() < looseness) {
    return out
      .split(/(\s+)/)
      .map((token) => (caseIsMeaningful(token) ? token : token.toLowerCase()))
      .join('')
      .replace(/[.]$/, '');
  }

  const firstWord = /^\S+/.exec(out)?.[0] ?? '';

  if (!caseIsMeaningful(firstWord) && random() < looseness * 0.8) {
    out = out.charAt(0).toLowerCase() + out.slice(1);
  }

  if (random() < Math.min(0.97, looseness * 1.2)) {
    out = out.replace(/\.$/, '');
  }

  return out;
}

export function seededRandom(seed: string): Random {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  return () => {
    hash += 0x6d2b79f5;
    let t = hash;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
