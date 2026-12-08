import { asRecord, extractJson } from '../common/untrusted';
import { groupNewsLine } from './group-news';
import { withAttachmentNotes } from '../chat/attachments';
import type { MessageAttachment } from '../database/message.repository';

export const GROUP_MAX_COMPANIONS = 3;

export const GROUP_MIN_COMPANIONS = 2;

export const REPLIES_PER_TURN = 2;

export const GROUP_TAIL = 40;

export const PASS = 'PASS';

export type GroupPrivacy = 'realistic' | 'private';

export interface Member {
  companionId: string;
  name: string;
  joinedAt: Date;

  joinedSeq: number;
}

export interface Line {
  seq: number;
  kind: 'text' | 'system';

  companionId: string | null;
  content: string;

  attachments?: MessageAttachment[] | null;
  createdAt: Date;
}

export type ChatTurn = { role: 'user' | 'assistant'; content: string };

export function namesTitle(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}`;
}

export function historyFor(
  lines: readonly Line[],
  me: Member,
  names: ReadonlyMap<string, string>,
  userName: string,
): ChatTurn[] {
  const out: ChatTurn[] = [];
  for (const line of lines) {
    if (line.seq <= me.joinedSeq) continue;
    if (line.kind === 'system') {
      out.push({ role: 'user', content: `(${line.content})` });
    } else if (line.companionId === me.companionId) {
      out.push(
        withAttachmentNotes(
          {
            role: 'assistant',
            content: line.content,
            attachments: line.attachments,
          },
          'companion',
        ) as ChatTurn,
      );
    } else if (line.companionId === null) {
      out.push({ role: 'user', content: `${userName}: ${line.content}` });
    } else {
      const who = names.get(line.companionId) ?? 'Someone';

      out.push(
        withAttachmentNotes(
          {
            role: 'user',
            content: `${who}: ${line.content}`,
            attachments: line.attachments,
          },
          'transcript',
        ) as ChatTurn,
      );
    }
  }
  return out;
}

export function lineText(line: Pick<Line, 'content' | 'attachments'>): string {
  const notes = withAttachmentNotes(
    { role: 'user', content: '', attachments: line.attachments ?? undefined },
    'transcript',
  ).content;
  if (!notes) return line.content;
  return line.content ? `${line.content} ${notes}` : notes;
}

export function heardIn(lines: readonly Line[], me: Member): string[] {
  return lines
    .filter(
      (l) =>
        l.kind === 'text' &&
        l.seq > me.joinedSeq &&
        l.companionId !== me.companionId,
    )
    .map((l) => l.content)
    .filter((content) => content.trim().length > 0);
}

export function appraisalTurns(lines: readonly Line[], me: Member): ChatTurn[] {
  return lines
    .filter(
      (l) =>
        l.kind === 'text' &&
        l.seq > me.joinedSeq &&
        (l.companionId === null || l.companionId === me.companionId),
    )
    .map((l) => ({
      role: l.companionId === null ? ('user' as const) : ('assistant' as const),
      content: lineText(l),
    }));
}

function nameAt(text: string, name: string, flags = 'u'): number {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(
    `(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`,
    flags,
  ).exec(text);
  return match ? match.index : -1;
}

export function namedLoosely(
  text: string,
  members: readonly Member[],
): Member[] {
  return members.filter((m) => nameAt(text, m.name, 'iu') >= 0);
}

export function namedIn(text: string, members: readonly Member[]): Member[] {
  return members
    .map((m) => ({ m, at: nameAt(text, m.name) }))
    .filter((x) => x.at >= 0)
    .sort((a, b) => a.at - b.at)
    .map((x) => x.m);
}

export function addressedTo(
  text: string,
  me: Member,
  previous: Line | null,
): boolean {
  return (
    namedIn(text, [me]).length > 0 || previous?.companionId === me.companionId
  );
}

export function speakersByRule(input: {
  text: string;
  available: readonly Member[];

  previous: Line | null;
}): Member[] | null {
  const { available } = input;
  if (!available.length) return [];
  const named = namedIn(input.text, available);
  if (named.length) return named.slice(0, REPLIES_PER_TURN);
  if (available.length === 1) return [available[0]];

  if (namedLoosely(input.text, available).length) return null;
  const previous = input.previous?.companionId;
  if (previous) {
    const her = available.find((m) => m.companionId === previous);
    if (her) return [her];
  }
  return null;
}

export function wantsAnAnswer(text: string): boolean {
  return /\?|^\s*(hi|hey|hello|yo|sup|morning|evening|hiya|heya)\b/i.test(text);
}

export function quietest(
  available: readonly Member[],
  lines: readonly Line[],
): Member | null {
  if (!available.length) return null;
  const lastSpoke = (m: Member) => {
    for (let i = lines.length - 1; i >= 0; i--) {
      if (lines[i].companionId === m.companionId) return lines[i].seq;
    }
    return -1;
  };
  return [...available].sort((a, b) => lastSpoke(a) - lastSpoke(b))[0];
}

export function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function buildDirectorPrompt(input: {
  members: readonly { name: string; about: string; recent: number }[];
  transcript: readonly string[];
  userName: string;

  from?: string | null;
}): string {
  const who = input.members
    .map(
      (m) =>
        `- ${m.name}: ${m.about.replace(/\.$/, '')}. Lines in the last ten: ${m.recent}.`,
    )
    .join('\n');
  const author = input.from ?? input.userName;
  return `A group chat between ${input.userName} and some friends. Decide who answers ${author}'s latest message, the way a real group chat goes: usually one person, sometimes two, sometimes nobody. Whoever it was addressed to, whoever it concerns, whoever has something to say. Do not let one person answer everything.

WHO IS HERE (and able to answer right now):
${who}

THE END OF THE CONVERSATION:
${input.transcript.join('\n')}

Answer with JSON only: {"answer": ["Name", ...]} -- at most ${REPLIES_PER_TURN}, in the order they would reply, or [] if nobody would.`;
}

export function toDirected(
  raw: string,
  available: readonly Member[],
): Member[] | null {
  const record = asRecord(extractJson(raw, 'object'));
  if (!record || !Array.isArray(record.answer)) return null;
  const byName = new Map(available.map((m) => [m.name.toLowerCase(), m]));
  const out: Member[] = [];
  for (const value of record.answer) {
    if (typeof value !== 'string') continue;
    const m = byName.get(value.trim().toLowerCase());
    if (m && !out.includes(m)) out.push(m);
  }
  return out.slice(0, REPLIES_PER_TURN);
}

export function cleanReply(
  text: string,
  me: string,
  others: readonly string[],
): string {
  const trimmed = text.trim();
  if (trimmed === PASS || trimmed === `${PASS}.`) return '';
  const label = (name: string) =>
    new RegExp(
      `^\\s*${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:\\s*`,
      'i',
    );
  const kept: string[] = [];
  for (const line of trimmed.split('\n')) {
    if (others.some((o) => label(o).test(line))) break;
    kept.push(line.replace(label(me), ''));
  }
  return kept.join('\n').trim();
}

export function wroteTheRoom(raw: string, kept: string): boolean {
  const t = raw.trim();
  return t.length > 0 && kept.length === 0 && t !== PASS && t !== `${PASS}.`;
}

export const ONLY_YOURS =
  'Answer with your own message only: no names in front of it, and no lines for anyone else.';

export interface Acquaintance {
  name: string;

  knowsAs: string | null;

  feeling: string | null;
}

export function buildGroupBlock(input: {
  me: string;
  userName: string;
  others: readonly Acquaintance[];
  privacy: GroupPrivacy;

  second: boolean;

  reactingTo?: string | null;

  newToUser?: { addedBy: string | null } | null;

  opening?: 'made' | { news: string } | null;
}): string {
  const lines = input.others.map((o) =>
    o.knowsAs
      ? `- ${o.name}: ${o.knowsAs.replace(/\.$/, '')}${o.feeling ? `; ${o.feeling}` : ''}.`
      : `- ${o.name}: you have never met. This is how you meet them.`,
  );
  const privacy = input.newToUser
    ? `You have never talked with ${input.userName} before: ${input.newToUser.addedBy ?? 'somebody'} added you, and this is how you meet them.`
    : input.privacy === 'private'
      ? `What ${input.userName} has told you in your own conversations stays there: you know them, and none of it comes up here unless ${input.userName} brings it up in this chat.`
      : `What ${input.userName} has told you in your own conversations is yours to use as you would among friends -- it can come up, the way things do.`;
  return `GROUP CHAT: you are in a group chat with ${input.userName} and:
${lines.join('\n')}

Messages from others are labelled with who sent them. You are ${input.me} and speak only as yourself: never write a line for anyone else, never label your own. Keep it as short as a group chat runs; you do not have to answer everything, and you can talk to the others as well as to ${input.userName}.
${privacy}${
    input.opening === 'made'
      ? '\nNothing has been said here yet: you made this group, and this is your first message in it. Open it the way you would open a group you just made -- say why you brought these people together, or just say hi -- in your own words.'
      : input.opening
        ? `\n${groupNewsLine(input.opening.news)}`
        : ''
  }${
    input.reactingTo
      ? `\n${input.reactingTo} just said something to the group. If it was to you, or you have something to say to them, say it -- the way you would to a friend who just spoke -- and if not, reply with only ${PASS}.`
      : input.second
        ? `\nSomebody has already answered: read what they said. If you have something to say to them, or to add, say it, as you would to a friend who just spoke; if not, reply with only ${PASS}.`
        : ''
  }`;
}

export const GROUP_EPISODE_CHARS = 1500;

export function groupEpisode(input: {
  title: string;
  userName: string;

  others: readonly string[];

  when: string;
  lines: readonly { who: string | null; content: string }[];
}): string {
  const who = [input.userName, ...input.others].join(', ');
  const head = `In the group chat "${input.title}" with ${who}, ${input.when}:`;
  const said = input.lines.map((l) =>
    l.who === null ? `(${l.content})` : `${l.who}: ${l.content}`,
  );
  let out = head;
  for (const line of said) {
    if (out.length + line.length + 1 > GROUP_EPISODE_CHARS) {
      out += '\n...';
      break;
    }
    out += `\n${line}`;
  }
  return out;
}

export function buildLatelyInGroups(
  groups: readonly {
    title: string;
    lines: readonly { who: string; content: string }[];
  }[],
): string {
  const parts = groups
    .filter((g) => g.lines.length)
    .map(
      (g) =>
        `In "${g.title}":\n${g.lines.map((l) => `- ${l.who}: ${l.content}`).join('\n')}`,
    );
  if (!parts.length) return '';
  return `LATELY IN YOUR GROUP CHATS WITH THEM (you were there; it can come up, but this conversation is just the two of you):
${parts.join('\n\n')}`;
}

export function userLabelFor(
  userName: string,
  memberNames: readonly string[],
): string {
  const taken = new Set([
    'you',
    ...memberNames.map((n) => n.trim().toLowerCase()),
  ]);
  return taken.has(userName.trim().toLowerCase())
    ? `${userName} (them)`
    : userName;
}
