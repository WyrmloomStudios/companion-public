import { agoWords } from '../between/between';
import { Craft } from '../companions/companion-persona';
import { DAYS, PlanBlock } from '../director/daily-events';
import { stableChance } from '../common/stable';
import { withoutDisplaced } from '../schedule/schedule.time';
import { Pride } from './session';

export const SESSION_MIN = 60;
const SESSION_LONGEST = 90;

const EARLIEST = 9 * 60;

const LATEST = 23 * 60 + 30;

const EVENING = 17 * 60;

export function sessionToday(
  userId: string,
  companionId: string,
  date: string,
  craft: Pick<Craft, 'id' | 'perWeek'>,
): boolean {
  const share = Math.min(1, Math.max(0, craft.perWeek / 7));
  return (
    stableChance(`${userId}:${companionId}:${date}:${craft.id}:session`) < share
  );
}

const minutes = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};
const clock = (m: number): string =>
  `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

export function gapsIn(
  blocks: readonly PlanBlock[],
  weekday: string,
): [number, number][] {
  const kept = withoutDisplaced(
    blocks.map((b) => ({ ...b, isDynamic: b.isDynamic ?? false })),
  ).filter((b) => b.isRecurring);
  const before = DAYS[(DAYS.indexOf(weekday as never) + 6) % 7];
  const taken: [number, number][] = [];
  for (const b of kept) {
    const s = minutes(b.startTime);
    const e = minutes(b.endTime);
    if (b.dayOfWeek === weekday) taken.push(e > s ? [s, e] : [s, 24 * 60]);
    if (b.dayOfWeek === before && e <= s && e > 0) taken.push([0, e]);
  }
  taken.sort((a, b) => a[0] - b[0]);
  const gaps: [number, number][] = [];
  let at = 0;
  for (const [s, e] of taken) {
    if (s > at) gaps.push([at, s]);
    at = Math.max(at, e);
  }
  if (at < 24 * 60) gaps.push([at, 24 * 60]);
  return gaps;
}

export function sessionSlot(
  blocks: readonly PlanBlock[],
  weekday: string,
  key: string,
  taken: readonly number[] = [],
): { from: string; until: string } | null {
  const rooms = gapsIn(blocks, weekday)
    .map(([s, e]): [number, number] => [
      Math.max(s, EARLIEST),
      Math.min(e, LATEST),
    ])

    .flatMap((room) =>
      taken.reduce<[number, number][]>(
        (left, t) =>
          left.flatMap(([s, e]): [number, number][] =>
            t + 60 <= s || t - 60 >= e
              ? [[s, e]]
              : [
                  [s, Math.max(s, t - 60)],
                  [Math.min(e, t + 60), e],
                ],
          ),
        [room],
      ),
    )
    .filter(([s, e]) => e - s >= SESSION_MIN);
  if (!rooms.length) return null;
  const evening = rooms.filter(
    ([s, e]) => e > EVENING && e - Math.max(s, EVENING) >= SESSION_MIN,
  );
  const [s, e] = evening.length
    ? [Math.max(evening[0][0], EVENING), evening[0][1]]
    : rooms[rooms.length - 1];
  const length = Math.min(
    e - s,
    SESSION_MIN + Math.floor(stableChance(`${key}:length`) * 3) * 15,
    SESSION_LONGEST,
  );
  const slack = e - s - length;
  const start =
    s + Math.floor((stableChance(`${key}:start`) * slack) / 15) * 15;
  return { from: clock(start), until: clock(start + length) };
}

export function craftOf(makes: readonly Craft[] | undefined): Craft | null {
  return makes?.[0] ?? null;
}

export function makingDayLine(
  craft: Pick<Craft, 'label'>,
  slot: { from: string; until: string } | null,
): string {
  return slot
    ? `From ${slot.from} to ${slot.until} you work on ${craft.label}. That time is written separately: leave it out of the events, and do not say how it went.`
    : `You do not work on ${craft.label} today: leave it out of the events.`;
}

export function lengthSaid(from: string, until: string): string {
  const m = minutes(until) - minutes(from);
  if (m <= 60) return 'an hour';
  if (m <= 75) return 'an hour and a bit';
  return 'an hour and a half';
}

export function sessionEvent(
  craft: Pick<Craft, 'label'>,
  slot: { from: string; until: string },
): string {
  return `You spent ${lengthSaid(slot.from, slot.until)} on ${craft.label}.`;
}

export const SHOW_CLOSENESS = {
  proud: { closeness: 15, trust: 0.5 },
  shy: { closeness: 35, trust: 0.6 },
} as const;

export const REST_DAYS = 3;

export const FINISHED_DAYS = 10;

export type Stance =
  | 'starting'
  | 'not-close'
  | 'seen'
  | 'unhappy'
  | 'wants-to-show'
  | 'if-asked';

export function stanceFor(view: {
  visible: {
    pride: Pride;
    shownAt: Date | null;
    offeredAt: Date | null;
  } | null;
  shows: Craft['shows'];
  trust: number;

  closeness: number;
  heldBack: string | null;
}): { stance: Stance; tool: boolean; offer: boolean } {
  const { visible } = view;
  if (!visible) return { stance: 'starting', tool: false, offer: false };
  if (visible.shownAt) return { stance: 'seen', tool: false, offer: false };
  const needs = SHOW_CLOSENESS[view.shows];
  if (!(view.trust >= needs.trust && view.closeness >= needs.closeness))
    return { stance: 'not-close', tool: false, offer: false };
  if (visible.pride === 'unhappy')
    return { stance: 'unhappy', tool: false, offer: false };
  if (
    visible.pride === 'pleased' &&
    view.shows === 'proud' &&
    !visible.offeredAt &&
    !view.heldBack
  )
    return { stance: 'wants-to-show', tool: true, offer: true };
  return { stance: 'if-asked', tool: true, offer: false };
}

export interface MakingView {
  title: string;
  premise: string | null;
  finishedAt: Date | null;

  sessions: number;
  lastWorkedAt: Date | null;

  visible: {
    pride: Pride;
    take: string | null;
    shownAt: Date | null;
    offeredAt: Date | null;
  } | null;
}

const STANCE_LINES: Record<Stance, string> = {
  starting:
    'You have only just started it. You can say you are working on something; there is nothing to show yet.',
  'not-close':
    'You have not shown it to them, and you are not close enough yet to want to. You can say you are working on something.',
  seen: 'They have seen this draft. Talk about it if it comes up; do not show it again.',
  unhappy:
    'You are not happy with it and would rather not show it yet. If they ask to see it, say so.',
  'wants-to-show':
    'You are pleased with it and want them to see it. Show it to them in this reply with show_your_work.',
  'if-asked': 'If they ask to see it, show it with show_your_work.',
};

export function buildMakingBlock(
  view: MakingView | null,
  stance: Stance,
  now: Date,
  zone: string,
): string {
  if (!view) return '';
  const when = (at: Date | null) => (at ? agoWords(at, now, zone) : null);
  const what = `${view.title}${view.premise ? `: ${view.premise}` : ''}`;
  const sessions =
    view.sessions === 1 ? 'one session in' : `${view.sessions} sessions in`;
  const head = view.finishedAt
    ? `- ${what}. You finished it ${when(view.finishedAt)}.`
    : `- ${what}. ${view.sessions ? `${sessions}; you last worked on it ${when(view.lastWorkedAt)}` : 'You have just started it'}.`;
  const take = view.visible?.take
    ? `- What you think of it now: ${view.visible.take}`
    : '';
  const unsure =
    stance === 'if-asked' && view.visible?.pride === 'unsure'
      ? ' Say it is not finished.'
      : '';
  const tool =
    stance === 'wants-to-show' || stance === 'if-asked'
      ? ' Never write it out yourself: show_your_work sends it as you wrote it.'
      : '';
  return [
    "WHAT YOU'RE MAKING (yours, in your own time):",
    head,
    take,
    `- ${STANCE_LINES[stance]}${unsure}${tool}`,
  ]
    .filter(Boolean)
    .join('\n');
}

export const SESSION_WEIGHT = 3;
