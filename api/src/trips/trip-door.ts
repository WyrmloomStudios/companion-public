import { TRIP_CHANCE, TRIP_GAP_DAYS } from './trips';

const DAY_MS = 24 * 60 * 60 * 1000;

export function knocksTonight(random: number, chance = TRIP_CHANCE): boolean {
  return random < chance;
}

export function mayPlan(input: {
  away: boolean;
  planned: boolean;
  lastHome: Date | null;
  now: Date;
}): boolean {
  if (input.away || input.planned) return false;
  if (!input.lastHome) return true;
  return (
    input.now.getTime() - input.lastHome.getTime() >= TRIP_GAP_DAYS * DAY_MS
  );
}

export function buildTripDoorPrompt(input: {
  name: string;
  identity: string;
  from: string | null;
  homeZone: string;
  today: string;
  life: readonly string[];
}): string {
  const life = input.life.length
    ? input.life.map((l) => `- ${l}`).join('\n')
    : '- (nothing listed)';
  return `You decide whether anything is coming up in ${input.name}'s life that takes them away from home for a few days. Usually nothing is: most weeks people stay where they live.

${input.name.toUpperCase()}
${input.name}, ${input.identity.replace(/\.$/, '')}.${input.from ? `\nFrom: ${input.from.replace(/\.$/, '')}.` : ''}
Home is in the ${input.homeZone} time zone. Today there is ${input.today}.
What is true in their life (written to them, as "you"):
${life}

If something is coming up, it grows out of their own life above: family or friends who live somewhere else, a wedding or a funeral, a trip their work would send them on, a holiday they would actually take and could afford, a place they have long meant to go. It must fit who they are and what is true right now. It is not about the person they talk to, and never a real person.

Answer with JSON only.

Nothing coming up: {"going": false}

Something is:
{
  "going": true,
  "place": "City, Country",
  "timezone": "the IANA time zone of that place, e.g. Europe/Lisbon",
  "why": "a few words said to them, e.g. 'your cousin's wedding' or 'a work conference'",
  "leaves_in_days": a whole number from 2 to 21,
  "nights": a whole number from 1 to 14
}`;
}
