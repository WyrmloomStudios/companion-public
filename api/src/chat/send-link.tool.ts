import OpenAI from 'openai';

import { asOneOf, asString } from '../common/untrusted';
import { Query } from '../found/finder';
import { FoundSeed } from '../found/found.repository';
import { SAY_WHAT_YOU_ARE_AFTER } from './send-link.told';

export const SEND_LINK_KINDS = [
  'song',
  'video',
  'article',
  'thread',
  'other',
] as const;

export function buildSendLinkTool(): OpenAI.Chat.ChatCompletionFunctionTool {
  return {
    type: 'function',
    function: {
      name: 'send_link',
      description:
        'Find one thing on the internet and send it to them -- a song, a ' +
        'video, a thread, an article. It goes out with the next message you ' +
        'send, as an attachment they can open or play right there: so write ' +
        'what you would say handing somebody a link ("this one", "the bit at ' +
        'two minutes", "listen to this tonight"), never the address and ' +
        'never a description of it like a listing. ' +
        'Use it when something they said genuinely reminds you of a thing ' +
        'worth sending, or they asked you for one, or it belongs to ' +
        'something already going on between you: "listen to this before ' +
        'you sleep". Most replies are not a link: if you would not actually ' +
        'go and find one right now, do not call this. One per message, and ' +
        'one look -- if nothing comes back worth sending, you are told so ' +
        'and simply do not send one.',
      parameters: {
        type: 'object',
        properties: {
          looking_for: {
            type: 'string',
            description:
              'What you are after, the way you would type it into a search: ' +
              '"live version of weightless", "video essay on why the ending ' +
              'works", "that thread about bad landlords". Words, not a URL. No ' +
              'names or personal details about them.',
          },
          kind: {
            type: 'string',
            enum: [...SEND_LINK_KINDS],
            description: 'What sort of thing it is.',
          },
          why: {
            type: 'string',
            description:
              'One sentence, first person: what made you think of it for ' +
              'them. For you, not a caption -- it is not shown to them.',
          },
        },
        required: ['looking_for', 'kind', 'why'],
        additionalProperties: false,
      },
    },
  };
}

export interface LinkContext {
  companionName: string;

  persona: string;

  holding: () => boolean;

  tried: () => boolean;
  attempt: () => void;
  attach: (seed: FoundSeed) => void;

  known: () => string[];
}

const MOST_LOOKING_FOR = 120;
const MOST_WHY = 200;

export function toLinkRequest(
  args: Record<string, unknown>,
): { query: Query } | { refused: string } {
  const lookingFor = plain(
    asString(args['looking_for'], MOST_LOOKING_FOR * 2) ?? '',
  ).slice(0, MOST_LOOKING_FOR);
  if (!lookingFor) return { refused: SAY_WHAT_YOU_ARE_AFTER };

  const kind = asOneOf(args['kind'], SEND_LINK_KINDS) ?? 'other';
  const because = asString(args['why'], MOST_WHY)?.trim() || lookingFor;

  return { query: { query: lookingFor, kind, because } };
}

function plain(text: string): string {
  return text
    .replace(/[^\p{L}\p{N}\s'&+.-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
