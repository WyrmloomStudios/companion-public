import OpenAI from 'openai';

export const SHOW_WORK_NAME = 'show_your_work';

export const SHOW_WORK_TOOL: OpenAI.Chat.ChatCompletionTool = {
  type: 'function',
  function: {
    name: SHOW_WORK_NAME,
    description:
      'Show them what you are making, as it stands: your latest draft goes to them ' +
      'as its own message, word for word as you wrote it, after what you say now. ' +
      'Only when you mean to show it; most replies do not.',
    parameters: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
};

export const SHOWING_IT =
  'It goes to them as its own message after what you say now, word for word. ' +
  'Do not write it out yourself: say what you would say handing it over, or nothing.';
export const NOTHING_TO_SHOW = 'There is nothing of yours to show right now.';
export const ALREADY_SHOWING = 'It is already going to them.';
