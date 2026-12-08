const EMPTY = new Set([
  'a',
  'about',
  'actually',
  'after',
  'again',
  'all',
  'am',
  'an',
  'and',
  'any',
  'are',
  'as',
  'at',
  'back',
  'be',
  'been',
  'before',
  'being',
  'but',
  'by',
  'can',
  'do',
  'does',
  'doing',
  'done',
  'down',
  'for',
  'from',
  'get',
  'gets',
  'getting',
  'go',
  'going',
  'got',
  'had',
  'has',
  'have',
  'her',
  'him',
  'his',
  'how',
  'i',
  'if',
  'in',
  'into',
  'is',
  'it',
  'its',
  'just',
  'keep',
  'keeps',
  'll',
  'make',
  'makes',
  'me',
  'mine',
  'more',
  'my',
  'need',
  'no',
  'not',
  'of',
  'off',
  'on',
  'one',
  'or',
  'our',
  'out',
  'over',
  'own',
  're',
  'really',
  's',
  'she',
  'so',
  'some',
  'still',
  'that',
  'the',
  'their',
  'them',
  'then',
  'there',
  'they',
  'thing',
  'things',
  'think',
  'this',
  'to',
  'try',
  'trying',
  'up',
  'us',
  've',
  'want',
  'wants',
  'was',
  'we',
  'well',
  'were',
  'what',
  'when',
  'where',
  'which',
  'who',
  'why',
  'will',
  'with',
  'would',
  'you',
  'your',
  'yet',
]);

function root(word: string): string {
  if (word.length > 5 && word.endsWith('ing')) return word.slice(0, -3);
  if (word.length > 4 && word.endsWith('ed')) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) {
    return word.slice(0, -1);
  }
  return word;
}

export function topicWords(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s'-]/g, ' ')
    .split(/\s+/)
    .map((word) => word.replace(/^['-]+|['-]+$/g, ''))

    .filter((word) => word.length > 2 && !EMPTY.has(word))

    .map(root)
    .filter((word) => word.length > 2 && !EMPTY.has(word));

  return new Set(words);
}

export function overlap(concernText: string, said: string): number {
  const topic = topicWords(concernText);
  if (topic.size === 0) return 0;

  const spoken = topicWords(said);
  let hits = 0;
  for (const word of topic) if (spoken.has(word)) hits += 1;

  return hits / topic.size;
}

const ENOUGH = 0.34;

export interface MentionableConcern {
  id: string;
  description: string;
}

export function mentioned(
  said: string,
  concerns: readonly MentionableConcern[],
): string[] {
  if (!said.trim()) return [];

  return concerns
    .filter((concern) => overlap(concern.description, said) >= ENOUGH)
    .map((concern) => concern.id);
}
