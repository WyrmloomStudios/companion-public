import OpenAI from 'openai';

export const RAISED_IT_TOOL: OpenAI.Chat.ChatCompletionTool = {
  type: 'function',
  function: {
    name: 'raised_it',
    description:
      'Call this ONLY if, in this message, you actually asked them about the ' +
      'agreement marked as a fair thing to ask about. It records that you ' +
      'brought it up, so you do not ask them the same thing again. ' +
      'Do not call it if you decided not to mention it, if you only thought ' +
      'about it, or if you asked them about something else. Nothing bad ' +
      'happens if you leave it alone -- it just stays as something you could ' +
      'still ask about another time.',
    parameters: { type: 'object', properties: {}, required: [] },
  },
};
