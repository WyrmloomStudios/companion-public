import 'dotenv/config';
import { ConfigService } from '@nestjs/config';

import { LlmService } from '../src/llm/llm.service';
import {
  FeedbackKind,
  buildFeedbackPrompt,
  feedbackFrom,
} from '../src/images/photo-feedback';

const LABELLED: [string, string, FeedbackKind | null][] = [
  ['a selfie', 'lol i cant see ur face', 'face_hidden'],
  ['a mirror pic in my new outfit', "where's your face 😂", 'face_hidden'],
  ['a selfie', 'why is your face cut off', 'face_hidden'],
  ['a mirror pic', 'the phone is covering your whole face lol', 'face_hidden'],
  ['a selfie', 'show me your face next time', 'face_hidden'],
  ['a selfie', 'that angle is wild lol', 'framing'],
  ['a selfie', 'why is it so blurry', 'framing'],
  ['a selfie', 'too close lol i can only see your nose', 'framing'],
  ['a selfie at the gym', "it's so dark i can barely see you", 'framing'],
  ['a selfie', 'this looks so ai lol', 'looks_fake'],
  ['a selfie', 'your hands look kinda weird', 'looks_fake'],
  ['a mirror pic', 'is that photoshopped?', 'looks_fake'],
  ['a selfie', 'your fingers are melting 😂', 'looks_fake'],
  ['a mirror pic in my new outfit', 'your legs look so long', 'body'],
  ['a selfie after the gym', 'wow your arms are so toned', 'body'],
  ['a mirror pic in my new outfit', 'love that hoodie', 'clothing'],
  ['a mirror pic', 'those jeans look really good on you', 'clothing'],
  ['a selfie', 'omg you look so good', 'likes_it'],
  ['a selfie', '😍😍', 'likes_it'],
  ['a selfie', 'cute pic', 'likes_it'],
  ['a selfie', "you're gorgeous", 'likes_it'],
  ['a mirror pic', '🔥', 'likes_it'],
  ['a selfie', 'lol same', null],
  ['a selfie', 'how was work today?', null],
  ['a selfie', "i'm so tired today", null],
  ['a selfie', 'haha that is so funny', null],
  ['a selfie', 'did you eat yet', null],
  ['a selfie', 'ok see you later', null],
  ['a selfie', 'my boss is being so annoying', null],
  ['a selfie', 'cute! anyway what are you doing tonight', 'likes_it'],
];

async function main() {
  const llm = new LlmService({
    get: (key: string, fallback?: unknown) => process.env[key] ?? fallback,
  } as unknown as ConfigService);

  let right = 0;
  let falseRecord = 0;
  let missed = 0;
  let confused = 0;

  for (const [description, said, truth] of LABELLED) {
    let raw = '';
    try {
      raw = await llm.chat(buildFeedbackPrompt(description, said), [], {
        max_tokens: 160,
        temperature: 0,
        profile: 'appraisal',
        structured: true,
      });
    } catch (err) {
      raw = `ERROR ${err instanceof Error ? err.message : String(err)}`;
    }
    const found = feedbackFrom(raw);
    const got = found?.kind ?? null;
    let verdict: string;
    if (got === truth) {
      right++;
      verdict = 'ok';
    } else if (truth === null) {
      falseRecord++;
      verdict = `RECORDED as ${got}`;
    } else if (got === null) {
      missed++;
      verdict = 'MISSED';
    } else {
      confused++;
      verdict = `read as ${got}`;
    }
    console.log(
      `${verdict.padEnd(22)} ${JSON.stringify(said)} -> ${truth ?? 'not about it'}`,
    );
  }

  console.log('');
  console.log(
    `${LABELLED.length} remarks: ${right} right, ${confused} read as another kind, ` +
      `${missed} about the picture and missed, ${falseRecord} not about it and recorded`,
  );
  process.exit(0);
}

void main();
