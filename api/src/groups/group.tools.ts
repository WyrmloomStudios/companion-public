import OpenAI from 'openai';

import { asString } from '../common/untrusted';
import type { EmotionState } from '../emotion/emotion.engine';
import type { FoundSeed } from '../found/found.repository';
import type { PendingTx } from '../images/pending-photo.repository';
import { GROUP_MAX_COMPANIONS, GroupPrivacy } from './groups';

export const START_GROUP_GAP_MS = 7 * 86_400_000;
const MAX_FIRST_LINE_CHARS = 400;
const MAX_TITLE_CHARS = 40;

export interface Known {
  companionId: string;
  name: string;
}

export const ADD_TO_GROUP = 'add_to_group';

export interface GroupToolContext {
  userId: string;
  companionId: string;

  groupId: string;

  state: EmotionState;

  photo: GroupPhotoHold;
  interests: readonly string[];
  worldId: string | null;

  privacy: GroupPrivacy;

  signal?: AbortSignal;

  companionName: string;

  held: GroupLinkHold;

  knownLinks: readonly string[];

  heard: readonly string[];
  emitActivity: (
    state: 'composing' | 'searching' | 'away',
    detail?: string,
  ) => void;
}

export interface GroupTools {
  offered(ctx: GroupToolContext): Promise<OpenAI.Chat.ChatCompletionTool[]>;
  run(
    name: string,
    args: Record<string, unknown>,
    ctx: GroupToolContext,
  ): Promise<string>;

  recordLink(
    ctx: GroupToolContext,
    seed: FoundSeed,
    groupMessageId: string,
  ): Promise<void>;

  announcePhotos(ctx: GroupToolContext, tx?: PendingTx): Promise<void>;

  heldPhotoLines(ctx: GroupToolContext): Promise<string[]>;
}

export interface GroupPhotoHold {
  started: number;
  held: string[];
}

export interface GroupLinkHold {
  link: FoundSeed | null;
  tries: number;
}

import type { GroupMessageView } from './groups.repository';

export interface GroupStart {
  startable: readonly Known[];

  words: boolean;

  me: string;
  userName: string;
  announce(made: { groupId: string; title: string; startedBy: string }): void;

  opened(groupId: string, opener: GroupMessageView | null): void;
}

export function addToGroupTool(
  names: readonly string[],
): OpenAI.Chat.ChatCompletionTool {
  return {
    type: 'function',
    function: {
      name: 'add_to_group',
      description:
        'Add somebody you know to this group chat -- somebody you have met or whose number ' +
        'you have. Only when bringing them in fits what is happening: they came up, the plan ' +
        'includes them, or they would really want to be here. Never just because you can. ' +
        'Mention it in your message, the way people do.',
      parameters: {
        type: 'object',
        properties: {
          name: {
            type: 'string',
            enum: [...names],
            description: 'Who to add.',
          },
        },
        required: ['name'],
        additionalProperties: false,
      },
    },
  };
}

export function startGroupTool(
  names: readonly string[],
  words: boolean,
): OpenAI.Chat.ChatCompletionTool {
  const intro =
    'Start a group chat with the person you are talking to and somebody you know -- ' +
    'somebody you have met or whose number you have -- when there is a real reason: a ' +
    'plan for all of you, people you think should meet, something you all share. Rarely, ' +
    'and never just because you can. ';
  return {
    type: 'function',
    function: {
      name: 'start_group',
      description: words
        ? `${intro}Your first message goes into the group; tell the person you are talking to about it here as well.`
        : `${intro}It starts with nothing said yet: you will write its first message in the group itself in a moment, so tell the person you are talking to about it here.`,
      parameters: {
        type: 'object',
        properties: {
          with: {
            type: 'array',
            items: { type: 'string', enum: [...names] },
            minItems: 1,
            maxItems: GROUP_MAX_COMPANIONS - 1,
            description:
              'Who else is in it, besides you and the person you are talking to.',
          },
          ...(words
            ? {
                first_message: {
                  type: 'string',
                  description:
                    'What you write in the group to start it, as you would text it.',
                },
                title: {
                  type: 'string',
                  description:
                    'A name for the group, if you would give it one.',
                },
              }
            : {}),
        },
        required: words ? ['with', 'first_message'] : ['with'],
        additionalProperties: false,
      },
    },
  };
}

function byName(name: string, known: readonly Known[]): Known | undefined {
  const key = name.trim().toLowerCase();
  return known.find((k) => k.name.toLowerCase() === key);
}

export function toAddition(
  args: Record<string, unknown>,
  addable: readonly Known[],
): Known | { refused: string } {
  const name = asString(args['name'], 60);
  if (!name) return { refused: 'Say who to add.' };
  return (
    byName(name, addable) ?? {
      refused: `${name} is not somebody you can add here.`,
    }
  );
}

export function toStart(
  args: Record<string, unknown>,
  startable: readonly Known[],
  words: boolean,
):
  | { with: Known[]; firstMessage: string | null; title: string | null }
  | { refused: string } {
  const raw = Array.isArray(args['with'])
    ? (args['with'] as unknown[])
    : [args['with']];
  const names = raw
    .map((n) => asString(n, 60))
    .filter((n): n is string => n !== null);
  if (!names.length) return { refused: 'Say who else is in it.' };
  const chosen: Known[] = [];
  for (const name of names) {
    const found = byName(name, startable);
    if (!found) {
      return { refused: `${name} is not somebody you can start a group with.` };
    }
    if (!chosen.includes(found)) chosen.push(found);
  }
  if (chosen.length > GROUP_MAX_COMPANIONS - 1) {
    return {
      refused: `A group can have at most ${GROUP_MAX_COMPANIONS - 1} others besides you.`,
    };
  }
  if (!words) return { with: chosen, firstMessage: null, title: null };
  const firstMessage = asString(args['first_message'], MAX_FIRST_LINE_CHARS);
  if (!firstMessage) return { refused: 'Write the first message too.' };
  return {
    with: chosen,
    firstMessage,
    title: asString(args['title'], MAX_TITLE_CHARS),
  };
}

export function mayStartAGroup(lastStarted: Date | null, now: Date): boolean {
  return (
    lastStarted === null ||
    now.getTime() - lastStarted.getTime() >= START_GROUP_GAP_MS
  );
}
