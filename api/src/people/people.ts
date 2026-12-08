import { asRecord, asString } from '../common/untrusted';

export const PEOPLE_SHOWN = 10;

const MAX_NAME = 40;
const MAX_RELATION = 40;
const MAX_ABOUT = 200;

export interface PersonMention {
  name: string;
  relation: string | null;
  about: string | null;
}

export interface KnownPerson extends PersonMention {
  lastSeenAt: Date;
}

const NOT_A_NAME = new Set([
  'you',
  'i',
  'me',
  'we',
  'they',
  'them',
  'he',
  'she',
  'him',
  'her',
  'someone',
  'somebody',
  'everyone',
  'nobody',
  'friend',
  'friends',
  'coworker',
  'boss',
  'manager',
  'mom',
  'dad',
  'mum',
  'mother',
  'father',
  'brother',
  'sister',
  'brothers',
  'sisters',
  'parents',
  'family',
  'user',
]);

export function nameKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}' -]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function toPersonMention(value: unknown): PersonMention | null {
  const record = asRecord(value);
  if (!record) return null;

  const name = asString(record.name, MAX_NAME)?.replace(/\s+/g, ' ');
  if (!name) return null;
  const words = name.split(' ');
  if (words.length > 3 || !/^\p{Lu}/u.test(name)) return null;
  if (NOT_A_NAME.has(nameKey(name))) return null;

  return {
    name,
    relation: asString(record.relation ?? record.who, MAX_RELATION) || null,
    about: asString(record.about, MAX_ABOUT) || null,
  };
}

export function describePerson(person: PersonMention): string {
  const who = person.relation ? ` (${person.relation})` : '';
  const about = person.about ? ` -- ${person.about}` : '';
  return `${person.name}${who}${about}`;
}

export function peopleLines(people: readonly KnownPerson[]): string[] {
  return [...people]
    .sort((a, b) => b.lastSeenAt.getTime() - a.lastSeenAt.getTime())
    .slice(0, PEOPLE_SHOWN)
    .map((p) => `- ${describePerson(p)}`);
}
