import { topicWords } from '../concerns/concern.mention';
import { asRecord, extractJson } from '../common/untrusted';

export interface Secret {
  key: string;

  about: readonly string[];

  trust: number;

  text: string;
}

export function secretToTell(
  secrets: readonly Secret[],
  told: ReadonlySet<string>,
  trust: number,
  said: string,
): Secret | null {
  const words = topicWords(said);
  if (!words.size) return null;
  for (const secret of secrets) {
    if (told.has(secret.key) || trust < secret.trust) continue;
    const about = new Set(secret.about.flatMap((a) => [...topicWords(a)]));
    if ([...about].some((word) => words.has(word))) return secret;
  }
  return null;
}

export function buildSecretBlock(secret: Secret | null): string {
  if (!secret) return '';
  return `SOMETHING YOU HAVE NOT TOLD THEM:\n${secret.text}\nIt is close to what you are talking about now. It is yours to tell or to keep.`;
}

export function buildToldPrompt(secret: Secret, said: string): string {
  return `Somebody had a secret they had not told the person they are texting:

SECRET: ${secret.text}

What they just said to that person:
"""
${said.trim()}
"""

Did they reveal the substance of the secret -- what it actually is -- not only the subject it is about? Talking around the subject, hinting that there is something, or telling a different story about the same subject is not revealing it.

Return JSON only: {"told": true} or {"told": false}`;
}

export function toldFrom(raw: string): boolean {
  return asRecord(extractJson(raw, 'object'))?.told === true;
}
