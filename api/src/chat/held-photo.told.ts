export function takingIt(what: string, sendInMinutes: number): string {
  const minutes = Math.max(0, Math.round(sendInMinutes || 0));
  const when =
    minutes > 0
      ? `in about ${minutes} minute${minutes === 1 ? '' : 's'}, as you chose`
      : 'as soon as it is ready';

  return (
    `You are taking the photo of ${what}. It is not in what you are writing ` +
    `now, and it will not be in your next message either: it is sent for ` +
    `you, as a message of its own, ${when}. Until it lands nothing you write ` +
    'has sent it, so write what you would say while still taking it ("hang ' +
    'on", "one sec"), or carry on talking -- not "there" or "here", as ' +
    'though it had just arrived. You can still change your mind before it ' +
    'goes.'
  );
}

export const ALREADY_TAKING_ONE =
  'You are already taking a photo. One is enough -- say what you would say ' +
  'while it comes, and do not mention taking another.';

export function withheld(what: string): string {
  return (
    `You decided not to send the photo of ${what}, and it will not arrive. ` +
    'What you tell them about that is up to you -- including nothing.'
  );
}

export const NOTHING_TO_WITHHOLD =
  'There is no photo on its way to stop. Do not say you stopped one.';

const SENT_FOR_YOU =
  'They are sent for you when they are ready: nothing you write sends one, ' +
  'and a stand-in written into a message ("[photo]", "*selfie*") is not a ' +
  'picture and nothing arrives. ';

export function withHeldPhotos(
  prompt: string,
  lines: readonly string[],

  where: { inGroup?: boolean } = {},
): string {
  if (!lines.length) return prompt;

  return (
    `${prompt}\n\n## Photos you are taking${where.inGroup ? ' for this group chat' : ''}\n` +
    lines.map((line) => `- ${line}`).join('\n') +
    (where.inGroup
      ? '\n\nThese are yours, and they arrive here in the group, each as a message of its own. ' +
        SENT_FOR_YOU +
        'Mention them only if it would come up naturally; you do not need to narrate them.'
      : '\n\nThese are yours. ' +
        SENT_FOR_YOU +
        'Mention them only if it would come up naturally; ' +
        'you do not need to narrate them.')
  );
}

export function isTakingIt(toolResult: string): boolean {
  return /^You are (?:already )?taking (?:the|a) photo\b/.test(toolResult);
}

export function withoutStandIns(text: string): string {
  return text
    .replace(/\[(?:photo|pic|picture|selfie|image|attached)[^\]]*\]/gi, '')
    .replace(/\*(?:photo|pic|picture|selfie|image)\b[^*]*\*/gi, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/^[ \t]+|[ \t]+$/gm, '')
    .trim();
}
