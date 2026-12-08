import { asOneOf, asRecord, asString } from '../common/untrusted';

export interface Appearance {
  age: number;

  build: string;

  height: string;

  skinTone: string;

  eyes: string;

  face: string;

  hair?: string;

  marks: string[];

  body?: BodyDetail[];
}

export type Fit = 'dressed' | 'fitted';

const FIT_ORDER: Record<Fit, number> = {
  dressed: 0,
  fitted: 1,
};

export interface BodyDetail {
  detail: string;

  from: Fit;
}

function hairIn(appearance: Appearance): string {
  const hair = appearance.hair?.trim();
  if (!hair) return '';

  const stripped = withoutLabel(hair, 'hair');

  return /\bhair\b/i.test(stripped) ? stripped : `${stripped} hair`;
}

function withoutLabel(value: string, label: string): string {
  const stripped = value
    .trim()
    .replace(new RegExp(`^${label}\\s*(?:is|are|:)\\s*`, 'i'), '');

  return stripped.length > 0 ? stripped : value.trim();
}

const MAX_FIELD = 240;
const MAX_MARK = 80;
const MOST_MARKS = 6;

function asClause(value: unknown, maxLength: number): string | null {
  const whole = asString(value, Number.MAX_SAFE_INTEGER);
  if (!whole || whole.length <= maxLength) return whole;

  const cut = whole.slice(0, maxLength + 1);
  const comma = cut.lastIndexOf(', ');
  const space = cut.lastIndexOf(' ');
  const at = comma >= maxLength / 2 ? comma : space > 0 ? space : maxLength;

  return whole.slice(0, at).replace(/[\s,;:]+$/, '');
}

const FITS: readonly Fit[] = ['dressed', 'fitted'];

const YOUNGEST = 18;
const OLDEST = 120;

export function toAppearance(value: unknown): Appearance | null {
  const record = asRecord(value);
  if (!record) return null;

  const age = record.age;
  if (
    typeof age !== 'number' ||
    !Number.isInteger(age) ||
    age < YOUNGEST ||
    age > OLDEST
  ) {
    return null;
  }

  const build = asClause(record.build, MAX_FIELD);
  const height = asClause(record.height, MAX_FIELD);
  const skinTone = asClause(record.skinTone, MAX_FIELD);
  const eyes = asClause(record.eyes, MAX_FIELD);
  const face = asClause(record.face, MAX_FIELD);

  if (!build || !height || !skinTone || !eyes || !face) return null;

  const hair = asClause(record.hair, MAX_FIELD);

  const body = Array.isArray(record.body)
    ? record.body
        .map((entry) => {
          const asObject = asRecord(entry);
          const detail = asClause(asObject?.detail, MAX_FIELD);
          const from = asOneOf(asObject?.from, FITS);

          return detail && from ? { detail, from } : null;
        })
        .filter((d): d is BodyDetail => d !== null)
        .slice(0, MOST_MARKS)
    : [];

  const marks = Array.isArray(record.marks)
    ? record.marks
        .map((m) => asClause(m, MAX_MARK))
        .filter((m): m is string => m !== null)
        .slice(0, MOST_MARKS)
    : [];

  return {
    age,
    build,
    height,
    skinTone,
    eyes,
    face,
    ...(hair ? { hair } : {}),
    marks,
    ...(body.length ? { body } : {}),
  };
}

export const APPEARANCE_KIND = 'appearance';

export function looksNow(
  facts: readonly { kind: string; detail: string }[],
): string[] {
  return facts
    .filter((f) => f.kind === APPEARANCE_KIND)
    .map((f) => f.detail)
    .filter((d) => d.trim().length > 0);
}

export type PromptStyle = 'prose' | 'tags';

const SUBJECT_NOUNS: Record<string, string> = {
  female: 'woman',
  woman: 'woman',
  male: 'man',
  man: 'man',
  'non-binary': 'person',
  nonbinary: 'person',
  enby: 'person',
};

export function subjectNounFor(gender?: string | null): string {
  return SUBJECT_NOUNS[(gender ?? '').trim().toLowerCase()] ?? 'person';
}

export function bodyAt(
  appearance: Appearance | null,
  fit: Fit = 'dressed',
): string[] {
  if (!appearance?.body?.length) return [];

  const showing = FIT_ORDER[fit];

  return appearance.body
    .filter((d) => FIT_ORDER[d.from] <= showing)
    .map((d) => d.detail);
}

export function bodyUnder(appearance: Appearance | null, fit: Fit): string[] {
  return bodyAt(appearance, fit).filter(
    (detail) => !bodyAt(appearance, 'dressed').includes(detail),
  );
}

export function appearanceFor(
  appearance: Appearance | null,
  current: readonly string[] = [],
  style: PromptStyle = 'tags',
  gender?: string | null,
  fit: Fit = 'dressed',
): string {
  if (!appearance) return '';

  const body = bodyAt(appearance, fit);

  if (style === 'prose') return asProse(appearance, current, gender, body);

  const skin = withoutLabel(appearance.skinTone, 'skin');
  const eyes = withoutLabel(appearance.eyes, 'eyes');

  const parts = [
    `${appearance.age} years old`,
    withoutLabel(appearance.height, 'height'),
    withoutLabel(appearance.build, 'build'),

    /\bskin\b/i.test(skin) ? skin : `${skin} skin`,
    /\beyes?\b/i.test(eyes) ? eyes : `${eyes} eyes`,
    withoutLabel(appearance.face, 'face'),

    hairIn(appearance),
    ...appearance.marks,

    ...body,
    ...current,
  ];

  return parts.filter((p) => p.trim().length > 0).join(', ');
}

function asProse(
  appearance: Appearance,
  current: readonly string[],
  gender?: string | null,
  body: readonly string[] = [],
): string {
  const { age, height, build, skinTone, eyes, face } = appearance;

  const skin = withoutLabel(skinTone, 'skin');
  const eye = withoutLabel(eyes, 'eyes');

  const sentences = [
    `A ${age} year old ${subjectNounFor(gender)}, ${withoutLabel(
      height,
      'height',
    )}, ${withoutLabel(build, 'build')}.`,

    `Skin is ${skin}.`,
    `${capitalise(/\beyes?\b/i.test(eye) ? eye : `${eye} eyes`)}, ${withoutLabel(
      face,
      'face',
    )}.`,
  ];

  const hair = hairIn(appearance);
  if (hair) sentences.push(`${capitalise(hair)}.`);

  if (appearance.marks.length) {
    sentences.push(`With ${joinNaturally(appearance.marks)}.`);
  }

  if (body.length) sentences.push(`${capitalise(joinNaturally(body))}.`);
  if (current.length) sentences.push(`${capitalise(joinNaturally(current))}.`);

  return sentences.join(' ');
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function joinNaturally(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? '';

  if (items.some((item) => / and /i.test(item))) return items.join(', ');

  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

export function referenceShotFor(
  appearance: Appearance | null,
  current: readonly string[] = [],
  style: PromptStyle = 'tags',
  gender?: string | null,
): string {
  const who = appearanceFor(appearance, current, style, gender);
  if (!who) return '';

  if (style === 'prose') {
    return [
      who,
      'Head and shoulders, facing the camera directly, neutral expression,',
      'eyes open and mouth closed. Even diffuse lighting with no shadows',
      'across the face, against a plain mid-grey background. A photograph,',
      'sharply focused, with no stylisation.',
    ].join(' ');
  }

  return [
    who,
    'head and shoulders, facing the camera directly',
    'neutral expression, eyes open, mouth closed',
    'even diffuse lighting, no shadows across the face',
    'plain mid-grey background',
    'photographic, sharp focus, no stylisation',
  ].join(', ');
}

export interface Lora {
  file: string;
  token?: string;
  weight: number;

  version?: string;

  sha256?: string;
}

const LIGHTEST = 0.05;
const HEAVIEST = 1;
const DEFAULT_WEIGHT = 0.8;

export function adapterFileProblem(file: string): string | null {
  if (file !== file.trim()) return 'has spaces at one end';
  if (!/\.(safetensors|ckpt|pt|pth|bin)$/i.test(file)) {
    return 'has no model file extension, such as .safetensors';
  }
  return null;
}

export function toLora(value: unknown): Lora | null {
  const record = asRecord(value);
  if (!record) return null;

  const file = asString(record.file, 200);
  if (!file) return null;

  const token = asString(record.token, 80) ?? undefined;

  const raw = record.weight;
  const weight =
    typeof raw === 'number' && Number.isFinite(raw)
      ? Math.min(HEAVIEST, Math.max(LIGHTEST, raw))
      : DEFAULT_WEIGHT;

  const version = asString(record.version, 60) ?? undefined;
  const sha256 = asString(record.sha256, 64) ?? undefined;

  return {
    file,
    weight,
    ...(token ? { token } : {}),
    ...(version ? { version } : {}),
    ...(sha256 ? { sha256 } : {}),
  };
}

export function adapterStamp(lora: Lora | null): string {
  if (!lora) return 'none';

  const version = lora.version ? `@${lora.version}` : '';
  const hash = lora.sha256 ? `#${lora.sha256.slice(0, 8)}` : '';

  return `${lora.file}${version}${hash}`;
}

export function imagePromptFor(args: {
  appearance: Appearance | null;
  lora?: Lora | null;
  current?: readonly string[];
  scene?: string;
  style?: PromptStyle;
  gender?: string | null;

  fit?: Fit;
}): { prompt: string; lora: Lora | null } {
  const {
    appearance,
    lora = null,
    current = [],
    scene = '',
    style = 'prose',
    gender,
    fit = 'dressed',
  } = args;

  const body = bodyAt(appearance, fit);

  const who = lora
    ? [lora.token, ...body, ...current]
        .filter((p): p is string => !!p?.trim())
        .join(', ')
    : appearanceFor(appearance, current, style, gender, fit);

  const proseJoin = style === 'prose' && !lora;

  const tail = proseJoin && scene ? capitalise(scene.trim()) : scene.trim();
  const parts = [who, tail].filter((p) => p.length > 0);

  return { prompt: parts.join(proseJoin ? ' ' : ', '), lora };
}
