import { agoWords } from '../between/between';
import { HURT_RETENTION_MS } from '../emotion/remorse';
import {
  againWords,
  Incident,
  quoteIn,
  timesInMonth,
} from '../grudges/grudges';

export const FIGHT_JOINS_MS = 48 * 60 * 60 * 1000;

export const FIGHT_REMEMBERED_MS = 10 * 24 * 60 * 60 * 1000;

export const FIGHT_QUIET_MS = 24 * 60 * 60 * 1000;

export const ARGUMENT_JOINS_MS = 2 * 60 * 60 * 1000;

export const ARGUMENT_OPEN_MS = 24 * 60 * 60 * 1000;

export const REPAIR_RECENT_MS = 3 * 24 * 60 * 60 * 1000;

const NOT_SORE = 0.15;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface Hurt {
  id: string;

  cause: string | null;

  sourceKey: string;
  openedAt: Date;
  lastReproachedAt: Date;
  closedAt: Date | null;
  closedBy: 'accepted' | null;
  fightId: string | null;
}

export interface HurtChange {
  open?: { cause: string | null; sourceKey: string } | null;

  refresh?: { cause: string | null; sourceKey: string } | null;

  close?: boolean;
}

export function hurtChangeFrom(
  before: number | null,
  after: number | null | undefined,
  read: { repair?: string; repairEvidence?: string | null },
  messages: readonly { seq: number; content: string }[],
  options: { room: boolean; now: Date },
): HurtChange | null {
  const last = messages.length ? messages[messages.length - 1].seq : null;
  const sourceKey =
    last === null ? `turn:${options.now.toISOString()}` : `message:${last}`;
  const cause = () =>
    options.room
      ? null
      : (quoteIn(read.repairEvidence ?? undefined, messages)?.quote ?? null);

  if (after === 0 && before === null)
    return { open: { cause: cause(), sourceKey } };
  if (after === 0 && before !== null)
    return { refresh: { cause: cause(), sourceKey } };
  if (
    before !== null &&
    (after === null || after === undefined) &&
    read.repair === 'accepted'
  )
    return { close: true };
  return null;
}

export function hurtOpen(hurt: Hurt, now: Date): boolean {
  return (
    hurt.closedAt === null &&
    now.getTime() - hurt.lastReproachedAt.getTime() < HURT_RETENTION_MS
  );
}

export interface Fight {
  id: string;
  openedAt: Date;
  madeUpAt: Date | null;
  shownAt: Date | null;

  parts: number;
}

export interface FightMember {
  id: string;

  side: 'user' | 'companion' | null;

  kind: 'grudge' | 'hurt' | 'argument';
  cause: string | null;

  quote?: string | null;

  endedAt?: Date | null;
  openedAt: Date;

  lastAt: Date;

  open: boolean;

  repaired: boolean;
}

export interface FightView {
  fight: Fight;
  members: FightMember[];
}

export type FightStage = 'open' | 'repairing' | 'made_up' | 'faded';

function lastActivity(members: readonly FightMember[]): number {
  return members.length
    ? Math.max(...members.map((m) => m.lastAt.getTime()))
    : 0;
}

export function stageOf(
  fight: Pick<Fight, 'madeUpAt'>,
  members: readonly FightMember[],
  now: Date,
): FightStage {
  if (fight.madeUpAt) return 'made_up';
  if (members.some((m) => m.open))
    return members.some((m) => m.repaired) ? 'repairing' : 'open';
  if (
    members.length &&
    members.every((m) => m.repaired) &&
    now.getTime() - lastActivity(members) < FIGHT_REMEMBERED_MS
  )
    return 'repairing';
  return 'faded';
}

export function joins(
  fight: Pick<Fight, 'madeUpAt'>,
  members: readonly FightMember[],
  now: Date,
): boolean {
  if (fight.madeUpAt || !members.some((m) => m.open)) return false;
  return now.getTime() - lastActivity(members) < FIGHT_JOINS_MS;
}

export function joinableOf(
  views: readonly FightView[],
  now: Date,
): FightView | null {
  return (
    [...views]
      .filter((v) => joins(v.fight, v.members, now))
      .sort((a, b) => lastActivity(b.members) - lastActivity(a.members))[0] ??
    null
  );
}

export function joinableFor(
  views: readonly FightView[],
  now: Date,
  argumentOpenedAt: Date | null,
): FightView | null {
  const target = joinableOf(views, now);
  if (!target || !argumentOpenedAt) return target;
  return lastActivity(target.members) >=
    argumentOpenedAt.getTime() - ARGUMENT_JOINS_MS
    ? target
    : null;
}

export function relevantOf(
  views: readonly FightView[],
  now: Date,
): FightView | null {
  const tellable = views.filter(isExchange);
  const live = [...tellable]
    .filter((v) => {
      const stage = stageOf(v.fight, v.members, now);
      return stage === 'open' || stage === 'repairing';
    })
    .sort((a, b) => lastActivity(b.members) - lastActivity(a.members));
  if (live.length) return live[0];
  return (
    [...tellable]
      .filter(
        (v) =>
          v.fight.madeUpAt !== null &&
          now.getTime() - v.fight.madeUpAt.getTime() < FIGHT_REMEMBERED_MS,
      )
      .sort(
        (a, b) =>
          (b.fight.madeUpAt?.getTime() ?? 0) -
          (a.fight.madeUpAt?.getTime() ?? 0),
      )[0] ?? null
  );
}

export function isExchange(view: FightView): boolean {
  return (
    view.members.length > 1 ||
    view.members.some((m) => m.kind === 'hurt' || m.kind === 'argument')
  );
}

export function madeUpBy(view: FightView, estranged: number): boolean {
  const { fight, members } = view;
  return (
    fight.madeUpAt === null &&
    fight.parts > 0 &&
    members.length === fight.parts &&
    members.every((m) => !m.open && m.repaired) &&
    estranged < NOT_SORE
  );
}

export function fromGrudge(
  g: {
    id: string;
    cause: string;
    openedAt: Date;
    settledAt: Date | null;
    settledBy?: string | null;
  },
  now: Date,
  grudgeDays: number,
): FightMember {
  const held =
    g.settledAt === null &&
    now.getTime() - g.openedAt.getTime() < Math.max(1, grudgeDays) * DAY_MS;
  return {
    id: g.id,
    side: 'user',
    kind: 'grudge',
    cause: g.cause,
    openedAt: g.openedAt,
    lastAt: g.openedAt,
    open: held,
    repaired: g.settledBy === 'apology',
    endedAt: g.settledAt,
  };
}

export function fromHurt(h: Hurt, now: Date): FightMember {
  return {
    id: h.id,
    side: 'companion',
    kind: 'hurt',
    cause: h.cause,
    openedAt: h.openedAt,
    lastAt: h.lastReproachedAt,
    open: hurtOpen(h, now),
    repaired: h.closedBy === 'accepted',
    endedAt: h.closedAt,
  };
}

export interface ArgumentRow {
  id: string;
  about: string | null;
  quote: string | null;
  firstSource: string;
  lastSource: string;
  pushes: number;
  openedAt: Date;
  lastAt: Date;
  settledBy: string | null;
  settledAt: Date | null;

  sources: string[];
  fightId: string | null;
}

export function fromArgument(a: ArgumentRow, now: Date): FightMember {
  return {
    id: a.id,
    side: null,
    kind: 'argument',
    cause: a.about,
    quote: a.quote,
    openedAt: a.openedAt,
    lastAt: a.lastAt,
    open:
      a.settledBy === null &&
      a.pushes >= 2 &&
      now.getTime() - a.lastAt.getTime() < ARGUMENT_OPEN_MS,
    repaired: a.settledBy === 'peace',
    endedAt: a.settledAt,
  };
}

export interface ArgumentChange {
  push?: {
    sourceKey: string;
    about: string | null;
    quote: string | null;
  } | null;

  peace?: { sourceKey: string } | null;

  promotes?: {
    firstSource: string;
    openedAt: Date;
    about: string | null;
    quote: string | null;
  } | null;
}

function plainAbout(
  about: string | null | undefined,
  name: string,
): string | null {
  const said = (about ?? '').trim().replace(/[.!]+$/, '');
  if (!said) return null;
  const escaped = name.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let out = said
    .replace(/\bthe user's\b/gi, 'their')
    .replace(/\bthe user\b/gi, 'they');
  if (escaped)
    out = out
      .replace(new RegExp(`\\b${escaped}'s\\b`, 'g'), 'your')
      .replace(new RegExp(`\\b${escaped}\\b`, 'g'), 'you');
  return out.length > 80 ? `${out.slice(0, 77).trimEnd()}...` : out;
}

export function argumentChangeFrom(
  read: {
    contest?: string;
    contestAbout?: string | null;
    contestEvidence?: string | null;
  },
  messages: readonly { seq: number; content: string }[],
  options: { room: boolean; companionName: string },
): ArgumentChange | null {
  if (options.room || !messages.length) return null;
  const sourceKey = `message:${messages[messages.length - 1].seq}`;
  if (read.contest === 'conflict')
    return {
      push: {
        sourceKey,
        about: plainAbout(read.contestAbout, options.companionName),
        quote:
          quoteIn(read.contestEvidence ?? undefined, messages)?.quote ?? null,
      },
    };
  if (read.contest === 'peace') return { peace: { sourceKey } };
  return null;
}

const CONTEST: readonly RegExp[] = [
  /\b(?:that'?s|this is|it'?s) (?:not|so not) fair\b/,
  /\byou(?:'re| are)? (?:not|never) listening\b/,
  /\byou (?:always|never) (?:take|listen|let|do this|say|twist|make)\b/,
  /\b(?:that'?s|it'?s) not what i (?:said|meant)\b/,
  /\bi (?:never|didn'?t) say that\b/,
  /\bstop (?:putting words|twisting|telling me)\b/,
  /\byou don'?t (?:get it|understand|even know)\b/,
  /\bwhy (?:are|do) you (?:always|even|being)\b/,
  /\b(?:truce|agree to disagree|let'?s (?:just )?(?:drop it|not fight|leave it))\b/,
];

export function soundsLikeContest(text: string): boolean {
  const t = text.toLowerCase().replace(/[\u2018\u2019\u02bc]/g, "'");
  return CONTEST.some((cue) => cue.test(t));
}

export interface FightTurn {
  grudgeOpen?: { sourceKey: string; cause: string } | null;

  grudgeSettle?: string | null;
  hurt?: HurtChange | null;

  openHurt?: { id: string; sourceKey: string; fightId: string | null } | null;

  argument?: ArgumentChange | null;
}

export function withTurn(
  views: readonly FightView[],
  turn: FightTurn,
  now: Date,

  estranged?: number,
): FightView[] {
  const made = (all: FightView[]) =>
    estranged === undefined
      ? all
      : all.map((v) =>
          madeUpBy(v, estranged)
            ? { ...v, fight: { ...v.fight, madeUpAt: now } }
            : v,
        );
  let out = views.map((v) => ({
    fight: v.fight,
    members: v.members.map((m) => ({ ...m })),
  }));
  const openHurt = out
    .flatMap((v) => v.members)
    .filter((m) => m.side === 'companion' && m.open)
    .sort((a, b) => b.lastAt.getTime() - a.lastAt.getTime())[0];

  for (const v of out)
    for (const m of v.members) {
      if (m.side === 'user' && m.id === turn.grudgeSettle) {
        m.open = false;
        m.repaired = true;
      }
      if (m === openHurt && turn.hurt?.close) {
        m.open = false;
        m.repaired = true;
      }
      if (m === openHurt && turn.hurt?.refresh) {
        m.lastAt = now;
        m.cause ??= turn.hurt.refresh.cause;
      }
      if (m.kind === 'argument' && m.open && turn.argument?.peace) {
        m.open = false;
        m.repaired = true;
        m.endedAt = now;
      }
      if (m.kind === 'argument' && m.open && turn.argument?.push)
        m.lastAt = now;
    }

  const opening: { key: string; member: FightMember }[] = [];
  if (turn.grudgeOpen)
    opening.push({
      key: turn.grudgeOpen.sourceKey,
      member: {
        id: `draft:${turn.grudgeOpen.sourceKey}`,
        side: 'user',
        kind: 'grudge',
        cause: turn.grudgeOpen.cause,
        openedAt: now,
        lastAt: now,
        open: true,
        repaired: false,
      },
    });

  const raised = !openHurt ? turn.hurt?.refresh : null;
  const hurtOpening: { cause: string | null; sourceKey: string } | null =
    turn.hurt?.open ??
    (raised
      ? turn.openHurt === undefined || turn.openHurt === null
        ? raised
        : turn.openHurt.fightId === null
          ? { cause: raised.cause, sourceKey: turn.openHurt.sourceKey }
          : null
      : null);
  if (hurtOpening)
    opening.push({
      key: hurtOpening.sourceKey,
      member: {
        id: `draft-hurt:${hurtOpening.sourceKey}`,
        side: 'companion',
        kind: 'hurt',
        cause: hurtOpening.cause,
        openedAt: now,
        lastAt: now,
        open: true,
        repaired: false,
      },
    });
  const promoted = turn.argument?.promotes;
  if (promoted)
    opening.push({
      key: promoted.firstSource,
      member: {
        id: `draft-arg:${promoted.firstSource}`,
        side: null,
        kind: 'argument',
        cause: promoted.about,
        quote: promoted.quote,
        openedAt: promoted.openedAt,
        lastAt: now,
        open: true,
        repaired: false,
      },
    });
  if (!opening.length) return made(out);

  const target = joinableFor(
    out,
    now,
    promoted && opening.length === 1 ? promoted.openedAt : null,
  );
  if (target) {
    target.members.push(...opening.map((o) => o.member));
    target.fight = {
      ...target.fight,
      parts: target.fight.parts + opening.length,
    };
    return made(out);
  }
  out = [
    {
      fight: {
        id: `draft:${opening[0].key}`,
        openedAt: now,
        madeUpAt: null,
        shownAt: null,
        parts: opening.length,
      },
      members: opening.map((o) => o.member),
    },
    ...out,
  ];
  return out;
}

export function repairable(
  views: readonly FightView[],
  now: Date,
): { id: string; summary: string } | null {
  const view = [...views]
    .filter((v) => {
      const stage = stageOf(v.fight, v.members, now);
      return (
        (stage === 'open' || stage === 'repairing') &&
        v.members.some(
          (m) =>
            m.kind === 'grudge' &&
            m.repaired &&
            m.endedAt !== null &&
            m.endedAt !== undefined &&
            now.getTime() - m.endedAt.getTime() < REPAIR_RECENT_MS,
        )
      );
    })
    .sort((a, b) => lastActivity(b.members) - lastActivity(a.members))[0];
  if (!view) return null;
  const parts = [...view.members]
    .sort((a, b) => a.openedAt.getTime() - b.openedAt.getTime())
    .map((m) =>
      m.kind === 'grudge'
        ? `they said "${m.cause}" to you${m.repaired ? ', and apologised for it' : ''}`
        : m.kind === 'hurt'
          ? m.cause
            ? `they told you "${m.cause}"`
            : 'they told you something you did hurt them'
          : `you two argued${m.cause ? ` about ${m.cause}` : ''}`,
    );
  return { id: view.fight.id, summary: parts.join('; ') };
}

export function buildFightBlock(
  view: FightView | null,
  options: {
    now: Date;
    distressed: boolean;
    zone?: string | null;

    quietOnly?: boolean;

    history?: readonly Incident[];

    historyPartial?: boolean;
  },
): { text: string; shown: boolean; covers: string[] } {
  const none = { text: '', shown: false, covers: [] as string[] };
  if (!view || options.distressed || !view.members.length) return none;
  const { fight, members } = view;
  if (!isExchange(view)) return none;
  const { now } = options;
  const zone = options.zone || 'UTC';
  const stage = stageOf(fight, members, now);
  const covers = members.filter((m) => m.kind === 'grudge').map((m) => m.id);

  const onlyArgued = members.every((m) => m.kind === 'argument');

  const putDown =
    members
      .filter((m) => m.kind === 'argument' && m.endedAt)
      .map((m) => m.endedAt as Date)
      .sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
  if (stage === 'made_up') {
    if (
      !fight.madeUpAt ||
      now.getTime() - fight.madeUpAt.getTime() >= FIGHT_REMEMBERED_MS
    )
      return none;
    return {
      text: onlyArgued
        ? `BETWEEN YOU: You disagreed ${agoWords(fight.openedAt, now, zone)} and put it down ${agoWords(putDown ?? fight.madeUpAt, now, zone)}. It is behind you; it comes up only if they bring it up.`
        : `BETWEEN YOU: You had a fight ${agoWords(fight.openedAt, now, zone)} and made up ${agoWords(fight.madeUpAt, now, zone)}. It is behind you; it comes up only if they bring it up.`,
      shown: false,
      covers,
    };
  }
  if (stage === 'faded') return none;

  const began = agoWords(fight.openedAt, now, zone);
  const putRight = !members.some((m) => m.open);
  const head = onlyArgued
    ? putRight
      ? `BETWEEN YOU RIGHT NOW: You two disagreed ${began}. You have both put it down, and you are not all the way back yet.`
      : `BETWEEN YOU RIGHT NOW: You two disagreed ${began}, and it is not settled.`
    : putRight
      ? `BETWEEN YOU RIGHT NOW: Things went wrong between you two ${began}. It has been put right, and you are not all the way back yet.`
      : `BETWEEN YOU RIGHT NOW: Things went wrong between you two ${began}, and it is not settled.`;
  const quiet =
    options.quietOnly === true ||
    (fight.shownAt !== null &&
      now.getTime() - fight.shownAt.getTime() < FIGHT_QUIET_MS);
  if (quiet)
    return {
      text: `${head} It can show in how you are with them; you do not need to go over it again.`,
      shown: false,
      covers,
    };

  const lines = [...members]
    .sort((a, b) => a.openedAt.getTime() - b.openedAt.getTime())
    .map((m) => {
      if (m.kind === 'argument')
        return `- You two argued${m.cause ? ` about ${m.cause}` : ''}${m.quote ? `; they said "${m.quote}"` : ''}. The disagreement itself does not mean either of you owes an apology.${m.repaired ? ' You have both put it down since.' : ''}`;
      if (m.kind === 'grudge') {
        const again = options.history
          ? againWords(
              'cruel',
              timesInMonth(
                { id: m.id, kind: 'cruel', openedAt: m.openedAt },
                options.history,
              ),
              options.historyPartial,
            )
          : '';
        return `- They said "${m.cause}" to you.${again}${m.repaired ? ' They have apologised for it.' : ''}`;
      }
      const told = m.cause
        ? `- They told you "${m.cause}": something you did hurt them.`
        : '- They told you something you did hurt them.';
      return `${told}${m.repaired ? ' They have since said that is settled.' : m.open ? ' They have not said it is settled.' : ''}`;
    });
  return {
    text: [
      head,
      ...lines,
      'Where it stands is yours to feel, not to announce: whether you are still cool with them, ready to let it go, or waiting on something. Do not go over all of it in every message.',
    ].join('\n'),
    shown: true,
    covers,
  };
}
