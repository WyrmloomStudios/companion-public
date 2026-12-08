import type OpenAI from 'openai';

export const STEP_AWAY_MAX_SECONDS = 120;

export const FACT_LOOKUP_TOOL: OpenAI.Chat.ChatCompletionTool = {
  type: 'function',
  function: {
    name: 'look_up_fact',
    description:
      'Look up a fact or piece of knowledge you are uncertain about — definitions, historical facts, ' +
      'how something works, general information. ' +
      'Do NOT use this for current events, recent news, sports scores, or anything time-sensitive.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'The factual question to look up',
        },
      },
      required: ['query'],
    },
  },
};

export const LORE_LOOKUP_TOOL: OpenAI.Chat.ChatCompletionTool = {
  type: 'function',
  function: {
    name: 'look_up_lore',
    description:
      'Look up detailed information about something in the world — factions, characters, creatures, history, the Breath of the World, etc. Use this when you need specific knowledge about Pillous that you do not already know from your own experience.',
    parameters: {
      type: 'object',
      properties: {
        topic: {
          type: 'string',
          description:
            'The topic to look up. Examples: akros, morfas, galadren, bastion, praetors, vyxara, gorath, vaelorn, breath, mel_matz_case, tomas_vell',
        },
      },
      required: ['topic'],
    },
  },
};

export const STEP_AWAY_TOOL: OpenAI.Chat.ChatCompletionTool = {
  type: 'function',
  function: {
    name: 'step_away',
    description:
      'Use this when it makes sense for you to briefly step away before responding — ' +
      'switching your laundry, grabbing food, checking something, a friend texting you, taking care of kids, etc. ' +
      'This is the ONLY way you are ever unavailable, it is capped at two minutes, and it should be rare — ' +
      'most of the time you answer while doing whatever you are doing. ' +
      'Never use it to imply you were gone for hours. ' +
      "Always say what you're doing in your pre-message first; the tool only controls how long you're gone.",
    parameters: {
      type: 'object',
      properties: {
        activity: {
          type: 'string',
          description:
            'What you are doing (e.g. "switching my laundry", "grabbing a snack")',
        },
        seconds: {
          type: 'number',
          description:
            "How long to be away in seconds — use your judgment based on what you're doing. " +
            `Must be between 5 and ${STEP_AWAY_MAX_SECONDS}; longer values are clamped.`,
        },
      },
      required: ['activity', 'seconds'],
    },
  },
};
