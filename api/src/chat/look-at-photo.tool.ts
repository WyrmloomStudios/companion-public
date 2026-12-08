import OpenAI from 'openai';

import { MessageAttachment } from '../database/message.repository';
import { MOST_GLANCES, undescribedPictures } from '../expectations/attachments';
import { visionRefusedForContent } from '../llm/vision.refusal';

export const LOOK_AT_PHOTO_TOOL: OpenAI.Chat.ChatCompletionFunctionTool = {
  type: 'function',
  function: {
    name: 'look_at_photo',
    description:
      'Look at the most recent photo in this conversation and find out ' +
      'something specific about it. You already know a photo was sent -- the ' +
      'transcript says so -- but not what is in it. Use this when what is in ' +
      'it actually matters to your reply: they asked what you think of it, ' +
      'they asked you to read something in it, or you want to react to it ' +
      'properly rather than vaguely. Ask for what you want to know, not for ' +
      'a general description, and you can call it again with a different ' +
      'question. Do not call it if the photo is incidental to what they said.',
    parameters: {
      type: 'object',
      properties: {
        question: {
          type: 'string',
          description:
            'What you want to know about the photo, as you would ask ' +
            'somebody looking at it for you. "What are they wearing?", "What ' +
            'does the writing say?", "Is there a dog in this?"',
        },
      },
      required: ['question'],
    },
  },
};

export interface Found {
  attachment: MessageAttachment;

  seq: number | null;

  mine: boolean;
}

export interface Said {
  role: string;
  seq?: number | null;
  attachments?: MessageAttachment[] | null;
}

export function latestPicture(said: readonly Said[]): Found | null {
  for (let i = said.length - 1; i >= 0; i--) {
    const turn = said[i];
    const pictures = (turn.attachments ?? []).filter((one) => one.isImage);
    if (!pictures.length) continue;

    return {
      attachment: pictures[pictures.length - 1],
      seq: turn.seq ?? null,
      mine: turn.role === 'assistant',
    };
  }

  return null;
}

export function needsGlance(said: readonly Said[]): Found[] {
  const queue: Found[] = [];
  for (let i = said.length - 1; i >= 0 && queue.length < MOST_GLANCES; i--) {
    const turn = said[i];
    for (const attachment of undescribedPictures(turn.attachments)) {
      if (queue.length >= MOST_GLANCES) break;
      queue.push({
        attachment,
        seq: turn.seq ?? null,
        mine: turn.role === 'assistant',
      });
    }
  }
  return queue;
}

export const GLANCE =
  'Say what this picture is of, in one short plain sentence, the way ' +
  'somebody would describe it to a friend who cannot see it. Mention text ' +
  'only if it is the point of the picture. Do not describe the lighting or ' +
  'the composition, and do not guess who anybody is.';

export function canLookAtPhoto(said: readonly Said[]): boolean {
  return latestPicture(said) !== null;
}

export const NOTHING_TO_LOOK_AT =
  'There is no photo in this conversation to look at. Do not mention having ' +
  'tried to look at one.';

export const SAY_WHAT_TO_LOOK_FOR =
  'Say what you want to know about the photo and look again.';

export const COULD_NOT_SEE =
  'You could not make out the photo this time. Do not say anything about ' +
  'systems or errors -- if you need to, talk about it the way somebody does ' +
  'when an image will not load, or just respond to what they said instead.';

export const REFUSED_TO_LOOK =
  'You were not shown this photo because of what is in it, and you will ' +
  'not be. You have not seen it. Do not say anything about systems, ' +
  'services or errors, and do not say it failed to load: if you need to, ' +
  'say plainly that you are not looking at that one, in your own words, ' +
  'or respond to what they said instead.';

export async function glanceAt(
  said: readonly Said[],
  deps: {
    bytes: ReadsBytes;
    idOfSeq: (seq: number) => Promise<string | null>;
    see: (question: string, bytes: Buffer, mime: string) => Promise<string>;

    describe: (
      messageId: string,
      url: string,
      said: string,
      seq: number,
    ) => Promise<void>;
  },
): Promise<string[]> {
  const queue = needsGlance(said);
  if (!queue.length) return [];

  const saw: string[] = [];
  for (const found of queue) {
    const one = await glanceAtOne(found, said, deps);

    if (!one) break;
    saw.push(one);
  }

  return saw;
}

async function glanceAtOne(
  found: Found,
  said: readonly Said[],
  deps: {
    bytes: ReadsBytes;
    idOfSeq: (seq: number) => Promise<string | null>;
    see: (question: string, bytes: Buffer, mime: string) => Promise<string>;
    describe: (
      messageId: string,
      url: string,
      said: string,
      seq: number,
    ) => Promise<void>;
  },
): Promise<string | null> {
  if (found.seq === null) return null;

  const read = await deps.bytes(found.attachment);
  if (!read.ok) return null;

  const messageId = await deps.idOfSeq(found.seq);
  if (!messageId) return null;

  const saw = (await deps.see(GLANCE, read.bytes, read.mime)).trim();
  if (!saw) return null;

  await deps.describe(messageId, found.attachment.url, saw, found.seq);

  remember(said, found.attachment.url, saw);
  return saw;
}

export function remember(
  said: readonly Said[],
  url: string,
  what: string,
): void {
  for (const message of said) {
    for (const attachment of message.attachments ?? []) {
      if (attachment.url !== url || attachment.description?.trim()) continue;
      attachment.description = what;
    }
  }
}

export async function lookAt(
  question: string,
  found: Found | null | undefined,
  deps: {
    bytes: ReadsBytes;
    see: (question: string, bytes: Buffer, mime: string) => Promise<string>;

    seen?: (found: Found) => void | Promise<void>;

    trouble?: (why: string) => void;
  },
): Promise<string> {
  if (!found) return NOTHING_TO_LOOK_AT;
  if (!question.trim()) return SAY_WHAT_TO_LOOK_FOR;

  const read = await deps.bytes(found.attachment);
  if (!read.ok) {
    deps.trouble?.(`Could not read a picture to look at: ${read.why}`);
    return COULD_NOT_SEE;
  }

  let refused = false;
  const said = await deps
    .see(question, read.bytes, read.mime)
    .catch((err: unknown) => {
      refused = visionRefusedForContent(err);
      deps.trouble?.(
        `${refused ? 'Vision refused a picture for its content' : 'Vision failed while looking at a picture'}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return '';
    });

  if (refused) return REFUSED_TO_LOOK;
  if (!said.trim()) return COULD_NOT_SEE;

  await deps.seen?.(found);
  return `Looking at it: ${said}`;
}

export type Readable =
  | { ok: true; bytes: Buffer; mime: string }
  | { ok: false; why: string };

export type ReadsBytes = (
  attachment: MessageAttachment,
) => Readable | Promise<Readable>;
