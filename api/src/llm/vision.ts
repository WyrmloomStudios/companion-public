export type Picture =
  | { bytes: Buffer | Uint8Array; mime?: string }
  | { url: string };

export type Part =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

const ASSUMED_MIME = 'image/jpeg';

export const MOST_PICTURES = 4;

export function asDataUrl(
  bytes: Buffer | Uint8Array,
  mime: string = ASSUMED_MIME,
): string {
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  return `data:${mime};base64,${buffer.toString('base64')}`;
}

export function ask(prompt: string, pictures: readonly Picture[]): Part[] {
  const text = prompt.trim();
  if (!text) throw new Error('a picture needs a question to go with it');
  if (!pictures.length) throw new Error('nothing to look at');
  if (pictures.length > MOST_PICTURES) {
    throw new Error(
      `${pictures.length} pictures is more than the ${MOST_PICTURES} this will send`,
    );
  }

  return [
    { type: 'text', text },
    ...pictures.map(
      (picture): Part => ({
        type: 'image_url',
        image_url: {
          url:
            'url' in picture
              ? picture.url
              : asDataUrl(picture.bytes, picture.mime),
        },
      }),
    ),
  ];
}

export function saidAboutIt(choice: {
  message?: {
    content?: string | null;
    reasoning?: string | null;
    reasoning_content?: string | null;
  };

  finish_reason?: string | null;
}): string {
  if (choice.finish_reason === 'length') return '';

  return plainAnswer(choice.message?.content ?? '');
}

const THINK_OPEN = '<think>';
const THINK_CLOSE = '</think>';

const BOX_MARKERS = /<\|(?:begin|end)_of_box\|>/g;

export function plainAnswer(content: string): string {
  let text = content;
  for (;;) {
    const closed = text.indexOf(THINK_CLOSE);
    const opened = text.indexOf(THINK_OPEN);
    if (closed === -1) {
      if (opened !== -1) text = text.slice(0, opened);
      break;
    }
    const from = opened !== -1 && opened < closed ? opened : 0;
    text = text.slice(0, from) + text.slice(closed + THINK_CLOSE.length);
  }
  return text.replace(BOX_MARKERS, '').trim();
}

export function ranOut(choice: { finish_reason?: string | null }): boolean {
  return choice.finish_reason === 'length';
}
