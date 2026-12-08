import { Fit } from '../companions/appearance';

const ALLOWED_AT: { atLeast: number; allows: Fit }[] = [
  { atLeast: 25, allows: 'fitted' },
  { atLeast: 0, allows: 'dressed' },
];

const RANK: Record<Fit, number> = {
  dressed: 0,
  fitted: 1,
};

export function allowedFit(closeness: number): Fit {
  const level = Number.isFinite(closeness) ? closeness : 0;

  return ALLOWED_AT.find((step) => level >= step.atLeast)?.allows ?? 'dressed';
}

export function fitFor(asked: Fit | null | undefined, closeness: number): Fit {
  const ceiling = allowedFit(closeness);
  if (!asked || !(asked in RANK)) return 'dressed';

  return RANK[asked] <= RANK[ceiling] ? asked : ceiling;
}

const COVERAGE: Record<Fit, string> = {
  dressed:
    'fully clothed in loose, relaxed-fit clothing of thick, heavyweight fabric',
  fitted: 'in fitted clothing',
};

export const LEG_COVER: Partial<Record<Fit, string>> = {
  dressed: 'full-length trousers',
  fitted: 'fitted full-length trousers',
};

const COVERS_LEGS = new RegExp(
  String.raw`\b(?:` +
    [
      String.raw`trousers|pants|jeans|leggings|joggers|sweatpants|sweats|trackies|chinos|slacks|cargos|culottes|capris|shorts|skorts?|kilts?|sarong|bottoms|tights|scrubs|overalls|dungarees`,
      String.raw`(?:mini|midi|maxi)?skirts?`,
      String.raw`(?:sun|shirt|sweater|slip|night|wrap|tea|maxi|midi|mini)?dress(?:es)?(?!\s+(?:shirts?|shoes|jackets?|coats?|socks|code))`,
      String.raw`(?:night|ball|evening|dressing\s+)?gowns?`,
      String.raw`(?:bath)?robes?`,
      String.raw`(?:pant|jump|track|boiler|cat)?suits?(?!\s+(?:jackets?|tops?|coats?|blazers?|hoodies?))`,
      String.raw`rompers?|playsuits?|onesies?|kaftans?|caftans?|pyjamas|pajamas|pjs`,
    ].join('|') +
    String.raw`)\b`,
  'i',
);

export function coversLegs(text?: string | null): boolean {
  return COVERS_LEGS.test(text ?? '');
}

function coverageWith(fit: Fit, body: readonly string[]): string {
  const coverage = COVERAGE[fit];
  if (body.length === 0) return coverage;

  return `${coverage} that shows ${body.join(', ')}`;
}

export function sceneFor(args: {
  subject?: 'self' | 'scene';

  what: string;

  framing?: string | null;

  setting?: string | null;

  wearing?: string | null;

  fit: Fit;

  body?: readonly string[];

  light?: string | null;

  camera?: string | null;

  background?: string | null;

  expression?: string | null;

  showing?: string | null;
}): string {
  const wearing = args.wearing?.trim();
  const setting = args.setting?.trim();

  const body = args.body ?? [];

  const clothes = wearing
    ? `${coverageWith(args.fit, body)}, wearing ${wearing}`
    : coverageWith(args.fit, body);

  const where = setting
    ? /^(?:in|at|on|by|outside|inside)\b/i.test(setting)
      ? setting
      : `in ${setting}`
    : '';

  const shot = [
    args.light?.trim(),
    args.camera?.trim(),
    args.background?.trim(),
  ].filter((p): p is string => !!p);

  const face = [args.expression?.trim(), args.showing?.trim()].filter(
    (p): p is string => !!p,
  );

  return [
    args.what.trim(),
    args.framing?.trim() ?? '',
    ...(args.subject === 'scene' ? [] : face),
    where,
    ...shot,
    ...(args.subject === 'scene' ? [] : [clothes]),
  ]
    .filter((p) => p.length > 0)
    .join(', ');
}

export interface ShotDetail {
  subject?: 'self' | 'scene';
  framing?: string | null;
  wearing?: string | null;
  expression?: string | null;
}

const PORTRAIT_ONLY = new Set(['wearing', 'expression']);

export function detailOmitted(shot: ShotDetail): string[] {
  return (['framing', 'wearing', 'expression'] as const).filter(
    (field) =>
      !(PORTRAIT_ONLY.has(field) && shot.subject === 'scene') &&
      !shot[field]?.trim(),
  );
}

const NOT_THIS: Record<Fit, string> = {
  dressed: 'sheer fabric, unbuttoned shirt, swimwear',
  fitted: 'sheer fabric, unbuttoned shirt',
};

export function negativeFor(fit: Fit, existing?: string | null): string {
  const guard = NOT_THIS[fit];
  const already = existing?.trim();

  return [already, guard].filter((p) => p && p.length > 0).join(', ');
}

export function urgencyFor(theyAsked: boolean): 'waiting' | 'whenever' {
  return theyAsked ? 'waiting' : 'whenever';
}

export function photoIsAttached(what: string): string {
  return [
    `The photo is taken and is attached to your next message. It is ${what}.`,
    ``,
    `Send it the way anybody sends a picture: a few words, or none.`,
    `Do not describe what is in it -- they can see it.`,
  ].join('\n');
}
