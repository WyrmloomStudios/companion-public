export const FEEDBACK_KINDS = [
  'face_hidden',
  'framing',
  'looks_fake',
  'body',
  'clothing',
  'likes_it',
  'other',
] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];

const MOST_SAID = 500;

export function buildFeedbackPrompt(description: string, said: string): string {
  return [
    'Someone was sent a photograph, described as:',
    JSON.stringify(description),
    'Soon after, they wrote:',
    JSON.stringify(said),
    'Is what they wrote about that photograph? Reply with one JSON object and nothing else:',
    `{"about_photo": true or false, "kind": one of ${FEEDBACK_KINDS.map((k) => `"${k}"`).join(', ')}, "words": the part of what they wrote that is about the photograph}`,
    'face_hidden: they cannot see the face, or it is cut off, cropped out, covered or turned away.',
    'framing: the angle, how close or far it is, what is in or out of the frame, the light or the focus.',
    'looks_fake: it looks generated, edited or unreal, or something in it is wrong, such as the hands.',
    'body: something about the body or how it looks.',
    'clothing: what is being worn.',
    'likes_it: they like the photograph or how the person looks in it.',
    'other: anything else about the photograph.',
    'about_photo is true only when what they wrote clearly refers to the photograph or to how the person looks in it. A reply that could be about anything, such as "lol same" or "haha", is false.',
  ].join('\n');
}

export function feedbackFrom(
  raw: string,
): { kind: FeedbackKind; said: string } | null {
  const objects = raw.match(/\{[^{}]*\}/g);
  if (!objects) return null;

  for (const text of objects.reverse()) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      continue;
    }
    if (!parsed || typeof parsed !== 'object') continue;
    const record = parsed as Record<string, unknown>;
    if (record.about_photo !== true && record.about_photo !== 'true') {
      if (record.about_photo === false || record.about_photo === 'false') {
        return null;
      }
      continue;
    }
    const kind = record.kind;
    const words = record.words;
    if (
      typeof kind !== 'string' ||
      !(FEEDBACK_KINDS as readonly string[]).includes(kind) ||
      typeof words !== 'string' ||
      !words.trim()
    ) {
      continue;
    }
    return {
      kind: kind as FeedbackKind,
      said: words.trim().slice(0, MOST_SAID),
    };
  }
  return null;
}
