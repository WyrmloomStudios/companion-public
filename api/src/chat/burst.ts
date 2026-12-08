import { Random, TextingStyle, TypingState } from './texting';

export interface BurstMessage {
  text: string;

  typingMs: number;
}

const TYPING_BASE_MS = 400;
const TYPING_PER_ROOT_CHAR_MS = 220;

const BETWEEN_MESSAGES_MS = 250;

export const MAX_TYPING_MS = 3200;

export const MAX_BURST_MS = 4800;

const MIN_SPLIT_LENGTH = 60;

const MIN_MESSAGE_LENGTH = 12;

const MAX_SPLIT_CHANCE = 0.85;

const SPLIT_CURVE = 2;

function splitChance(appetite: number): number {
  return (
    MAX_SPLIT_CHANCE * (1 - Math.exp(-SPLIT_CURVE * Math.max(0, appetite)))
  );
}

const STANDS_ALONE =
  /^(lol|lmao|lmfao|haha+|yeah|yea|nah|idk|ok|okay|kk|k|oh|omg|wait|hm+|fr|same|true|ugh|wow|damn|shit|right|exactly|honestly|anyway)[.!?]*$/i;

const ABBREVIATION =
  /(?:^|\s)(?:dr|mr|mrs|ms|prof|sr|jr|st|lt|sgt|capt|rev|vs|etc|approx|ave|rd|mt|no|dept|inc|ltd|e\.g|i\.e)\.$/i;

const INITIAL = /(?:^|\s)[A-Z]\.$/;

function segments(text: string): Segment[] {
  const pieces = text.split(/((?<=[.!?])\s+|\n+)/);
  const parts: Segment[] = [];
  let afterBreak = false;

  for (const piece of pieces) {
    if (!piece.trim()) {
      if (piece.includes('\n')) afterBreak = true;
      continue;
    }
    parts.push({ text: piece.trim(), afterBreak });
    afterBreak = false;
  }

  const out: Segment[] = [];

  for (const part of parts) {
    const previous = out[out.length - 1];

    if (
      previous &&
      !part.afterBreak &&
      (ABBREVIATION.test(previous.text) || INITIAL.test(previous.text))
    ) {
      previous.text = joined(previous.text, part);
    } else {
      out.push(part);
    }
  }

  return out;
}

interface Segment {
  text: string;
  afterBreak: boolean;
}

const joined = (before: string, next: Segment): string =>
  `${before}${next.afterBreak ? '\n' : ' '}${next.text}`;

function whole(parts: Segment[]): Segment {
  const [first, ...rest] = parts;
  return {
    text: rest.reduce((text, part) => joined(text, part), first.text),
    afterBreak: first.afterBreak,
  };
}

const standsAlone = (message: Segment): boolean =>
  message.text.length >= MIN_MESSAGE_LENGTH ||
  STANDS_ALONE.test(message.text.trim());

function atBreaks(parts: Segment[]): Segment[][] {
  const runs: Segment[][] = [];
  for (const part of parts) {
    if (!runs.length || part.afterBreak) runs.push([part]);
    else runs[runs.length - 1].push(part);
  }
  return runs;
}

function messageCount(
  text: string,
  available: number,
  style: TextingStyle,
  state: TypingState,
  random: Random,
): number {
  if (available <= 1 || text.length < MIN_SPLIT_LENGTH) return 1;

  const appetite =
    style.informality * (1 - state.seriousness * style.deliberateness * 0.8) +
    (state.energy / 100) * 0.25 -
    state.drowsiness * 0.35;

  if (random() >= splitChance(appetite)) return 1;

  const wantsThree =
    available >= 3 && appetite > 0.7 && random() < appetite - 0.4;
  return wantsThree ? 3 : 2;
}

function group(parts: Segment[], count: number): Segment[] {
  const wanted = Math.min(count, parts.length);
  if (wanted <= 1) return [whole(parts)];

  const lines = atBreaks(parts).map(whole);

  if (lines.length === wanted && lines.every(standsAlone)) return lines;

  const messages: Segment[] = [];
  let taken = 0;

  for (let i = 0; i < wanted; i += 1) {
    const size = Math.ceil((parts.length - taken) / (wanted - i));
    messages.push(whole(parts.slice(taken, taken + size)));
    taken += size;
  }

  return messages;
}

function absorbOrphans(messages: Segment[]): Segment[] {
  const kept: Segment[] = [];

  for (const message of messages) {
    const isOrphan =
      message.text.length < MIN_MESSAGE_LENGTH &&
      !STANDS_ALONE.test(message.text.trim());

    if (isOrphan && kept.length > 0) {
      const last = kept[kept.length - 1];
      last.text = joined(last.text, message);
    } else {
      kept.push(message);
    }
  }

  const first = kept[0];

  if (
    kept.length > 1 &&
    first.text.length < MIN_MESSAGE_LENGTH &&
    !STANDS_ALONE.test(first.text.trim())
  ) {
    kept[1] = {
      text: joined(first.text, kept[1]),
      afterBreak: first.afterBreak,
    };
    kept.shift();
  }

  return kept;
}

export function typingTime(text: string, state: TypingState): number {
  const pace =
    (1.3 - (state.energy / 100) * 0.55) * (1 + state.drowsiness * 0.5);

  const ms =
    TYPING_BASE_MS +
    Math.sqrt(text.length) * TYPING_PER_ROOT_CHAR_MS * pace +
    BETWEEN_MESSAGES_MS;

  return Math.round(Math.min(MAX_TYPING_MS, ms));
}

export function splitIntoBurst(
  text: string,
  style: TextingStyle,
  state: TypingState,
  random: Random,
): BurstMessage[] {
  const trimmed = text.trim();
  if (!trimmed) return [];

  const parts = segments(trimmed);
  const count = messageCount(trimmed, parts.length, style, state, random);
  const messages = absorbOrphans(group(parts, count));

  let spent = 0;

  return messages.map((message, index) => {
    if (index === 0) return { text: message.text, typingMs: 0 };

    const remaining = Math.max(0, MAX_BURST_MS - spent);
    const typingMs = Math.min(typingTime(message.text, state), remaining);
    spent += typingMs;

    return { text: message.text, typingMs };
  });
}
