export const COMPANION_NUMBERS: Readonly<Record<string, string>> = {
  Sap: '+1 (720) 555-0142',
  Andrea: '+1 (323) 555-0178',
  Ember: '+1 (718) 555-0119',
  Blue: '+1 (910) 555-0134',
  Darek: '+1 (512) 555-0163',
  Dawn: '+1 (480) 555-0127',
  Akiko: '+81 90-0000-0186',
  Nour: '+20 10 0000 0152',
  Brielle: '+1 (480) 555-0171',
  Mika: '+1 (619) 555-0158',
  Dani: '+1 (404) 555-0195',
  Solène: '+1 (305) 555-0104',
  Paloma: '+1 (323) 555-0137',
  Hannah: '+1 (612) 555-0183',
  Margo: '+1 (503) 555-0149',
  Imogen: '+44 20 7946 0958',
};

const PHONE_LIKE = /\+?\d[\d\s().\-\u2010-\u2015]{5,}\d/g;

export function digitsOf(text: string): string {
  return text.replace(/\D/g, '');
}

export function numbersIn(text: string): string[] {
  return [...text.normalize('NFKC').matchAll(PHONE_LIKE)]
    .map((m) => digitsOf(m[0]))
    .filter((d) => d.length >= 7);
}

export function sameNumber(a: string, b: string): boolean {
  const x = digitsOf(a);
  const y = digitsOf(b);
  if (x.length >= 10 && y.length >= 10) return x.slice(-10) === y.slice(-10);
  return x.length > 0 && x === y;
}

export function numbersMentioned<T extends { phoneNumber: string | null }>(
  text: string,
  companions: readonly T[],
): T[] {
  const runs = numbersIn(text);
  if (!runs.length) return [];
  return companions.filter((c) => {
    if (!c.phoneNumber) return false;
    const digits = digitsOf(c.phoneNumber);
    if (digits.length < 10) return runs.includes(digits);
    const core = digits.slice(-10);
    return runs.some((run) => run.includes(core));
  });
}

export type HowLearned = 'given' | 'swapped' | 'group';

export interface Contact {
  name: string;
  number: string;
  how: HowLearned;
  learnedAt: Date;
}

function ago(at: Date, now: Date): string {
  const days = Math.floor((now.getTime() - at.getTime()) / 86_400_000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.round(days / 7)} weeks ago`;
  return `${Math.round(days / 30)} months ago`;
}

export function buildNumbersBlock(
  own: string | null,
  contacts: readonly Contact[],
  now: Date,
): string {
  if (!own) return '';
  const lines = [`YOUR NUMBER: ${own}.`];
  if (contacts.length) {
    lines.push('NUMBERS YOU HAVE:');
    for (const c of [...contacts].sort(
      (x, y) => y.learnedAt.getTime() - x.learnedAt.getTime(),
    )) {
      const how =
        c.how === 'given'
          ? `the person you are talking to gave it to you ${ago(c.learnedAt, now)}`
          : c.how === 'group'
            ? `you have it from a group chat you are both in, ${ago(c.learnedAt, now)}`
            : `you swapped numbers when you met, ${ago(c.learnedAt, now)}`;
      lines.push(`- ${c.name}: ${c.number} -- ${how}.`);
    }
  }
  return lines.join('\n');
}
