import { asInt, asRecord, asString } from '../common/untrusted';
import { LifeFact } from '../life/life';
import { renderCurrentLife } from '../life/life.propose';

export const LIFE_ARC_CHANCE = 0.15;

export const MOST_ACTIVE_ARCS = 3;

export const LIFE_ARC_GAP_DAYS = 28;

export const LATELY_DAYS = 120;

const DAY_MS = 24 * 60 * 60 * 1000;
const UNRESOLVED = ['BREWING', 'ACTIVE', 'RESOLVING'];

export function mayStartLifeArc(
  own: readonly { status: string; startedAt: Date }[],
  now: Date,
): boolean {
  if (own.some((a) => UNRESOLVED.includes(a.status))) return false;
  const since = now.getTime() - LIFE_ARC_GAP_DAYS * DAY_MS;
  return !own.some((a) => a.startedAt.getTime() > since);
}

export function latelyLines(
  facts: readonly LifeFact[],
  arcs: readonly { title: string; status: string; startedAt: Date }[],
  now: Date,
): string[] {
  const since = now.getTime() - LATELY_DAYS * DAY_MS;
  const ago = (d: Date) => {
    const days = Math.max(
      0,
      Math.round((now.getTime() - d.getTime()) / DAY_MS),
    );
    return days === 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
  };

  const ended = facts
    .filter(
      (f) =>
        f.endReason === 'ended' &&
        f.endedAt !== null &&
        f.endedAt.getTime() > since &&
        f.endedAt.getTime() <= now.getTime(),
    )
    .map((f) => ({
      at: f.endedAt!,
      line: `No longer: ${f.detail} (ended ${ago(f.endedAt!)})`,
    }));

  const lived = arcs
    .filter((a) => a.startedAt.getTime() > since)
    .map((a) => ({
      at: a.startedAt,
      line: `${a.title} (began ${ago(a.startedAt)}, ${a.status.toLowerCase()})`,
    }));

  return [...ended, ...lived]
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .map((x) => x.line);
}

export interface LifeArc {
  title: string;
  description: string;
  emotionalWeight: number;
}

export function rollsTonight(random: number, chance = LIFE_ARC_CHANCE) {
  return random < chance;
}

export function buildLifeArcPrompt(input: {
  name: string;
  identity: string | null;
  life: LifeFact[];
  arcs: readonly { title: string; status: string }[];

  lately?: readonly string[];
  today: string;
}): string {
  const lately = input.lately?.length
    ? input.lately.map((l) => `- ${l}`).join('\n')
    : '- nothing much';

  const arcs = input.arcs.length
    ? input.arcs.map((a) => `- ${a.title} (${a.status})`).join('\n')
    : '- none';

  return `You are deciding whether anything has started in the life of a person named ${input.name}${input.identity ? `, ${input.identity}` : ''}.

Today is ${input.today}.

THEIR LIFE RIGHT NOW:
${renderCurrentLife(input.life)}

LATELY:
${lately}

ALREADY UNDER WAY (do not repeat these):
${arcs}

Most of the time nothing new has started, and that is the right answer.
People's lives are mostly ordinary weeks.

What comes next grows out of their life as it is now, including what has
just happened -- it does not repeat it. The same thing rarely happens to
someone twice in a row.

When something has started, it comes from their own life above: work, money,
family, friends, home, health, something they do for fun. It can be good
or bad, slow or sudden, small or large. Ordinary changes count as much as
big ones: their hours or days at work moved, a new job on different days,
a class added or dropped, a standing plan that stopped. It must fit who they are and what
is true right now, and it must not be about the person they talk to.
Never involve a real person.

Describe what has started, not how it ends. Whether it goes anywhere is
decided later, one day at a time.

Return JSON only. Nothing started:
{ "started": false }

Something started:
{
  "started": true,
  "title": "a few words",
  "description": "2-3 sentences in the second person, addressed to them: what has started and why",
  "emotionalWeight": <1-10, above 7 only for something that upends their life>
}`;
}

export function toLifeArc(value: unknown): LifeArc | null {
  const record = asRecord(value);
  if (!record || record.started !== true) return null;

  const title = asString(record.title, 200);
  const description = asString(record.description, 2000);
  const emotionalWeight = asInt(record.emotionalWeight, 1, 10);
  if (!title || !description || emotionalWeight === null) return null;

  return { title, description, emotionalWeight };
}

export const LIFE_ARC_MAX_DAYS = 45;

export function daysSince(start: Date, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - start.getTime()) / DAY_MS));
}

export function isStaleLifeArc(
  arc: { origin: string; status: string; startedAt: Date },
  now: Date,
): boolean {
  return (
    arc.origin === 'life' &&
    UNRESOLVED.includes(arc.status) &&
    daysSince(arc.startedAt, now) > LIFE_ARC_MAX_DAYS
  );
}

export const BREWING_DAYS = 7;
export const ACTIVE_DAYS = 21;
export const RESOLVING_DAYS = 28;

export const MIN_STAGE_DAYS = 3;

export function allowedLifeStatuses(
  status: string,
  days: number,
  daysInStage = days,
): string[] {
  const done = ['RESOLVED', 'INTERRUPTED'];
  const overdue =
    (status === 'BREWING' && days >= BREWING_DAYS) ||
    (status === 'ACTIVE' && days >= ACTIVE_DAYS) ||
    (status === 'RESOLVING' && days >= RESOLVING_DAYS);

  if (!overdue && daysInStage < MIN_STAGE_DAYS && status !== 'RESOLVED') {
    return status === 'INTERRUPTED' ? [status] : [status, 'INTERRUPTED'];
  }

  switch (status) {
    case 'BREWING':
      return days < BREWING_DAYS
        ? ['BREWING', 'ACTIVE', ...done]
        : ['ACTIVE', ...done];
    case 'ACTIVE':
      return days < ACTIVE_DAYS
        ? ['ACTIVE', 'RESOLVING', ...done]
        : ['RESOLVING', ...done];
    case 'RESOLVING':
      return days < RESOLVING_DAYS ? ['RESOLVING', ...done] : done;
    default:
      return [status];
  }
}

export function lifeArcGuidance(
  days: number,
  allowed: readonly string[],
): string {
  const when =
    days === 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
  const meaning: Record<string, string> = {
    BREWING: 'BREWING: it has only just come up',
    ACTIVE: 'ACTIVE: it is properly under way',
    RESOLVING: 'RESOLVING: it is reaching its outcome',
    RESOLVED: 'RESOLVED: it has come to something',
    INTERRUPTED: 'INTERRUPTED: it fizzled out or came to nothing',
  };
  return `This arc is about their own life, not the relationship. It began ${when}.
Their life moves on its own, whether or not they have talked about it, so
decide what has happened by now, the way it would have in a real life of
that length. Decide it; do not wait for more information, because none is
coming. And do not hurry it: things take as long as they take for real --
an offer, days to weeks; a new routine, a few weeks.

"newStatus" must be one of these, and only these:
${allowed.map((a) => `- ${meaning[a] ?? a}`).join('\n')}`;
}
