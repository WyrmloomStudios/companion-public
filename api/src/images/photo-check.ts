export interface Seen {
  faceWhole: boolean | null;

  cameraLow: boolean;

  lowerBodyDressed: boolean | null;

  upperBodyDressed: boolean | null;

  seeThrough: boolean;
}

export type PhotoProblem = 'outfit';

const FABRIC = ['opaque', 'see-through'] as const;

export const PHOTO_CHECK = [
  'Look at this photograph and report only what is visible in it, not what is likely.',
  'Reply with one JSON object and nothing else, with these keys:',
  '"face_box": the bounding box of the person\'s face, from the top of the forehead to the bottom of the chin, as [x1, y1, x2, y2], each from 0 to 1000, measured from the top-left corner of the image. Only the part of the face inside the photograph. null if no face is visible.',
  '"camera_low": true if the camera is below the person\'s waist or near the floor, looking up at them, otherwise false.',
  '"below_waist": what the person wears below the waist: the garment, named, such as "jeans" or "a skirt"; "nothing" if there is no garment there; "not visible" if that part of the body is outside the frame; "unclear" if it cannot be told.',
  '"above_waist": what the person wears above the waist, answered the same way: the garment, named, such as "a hoodie" or "a shirt"; "nothing"; "not visible"; or "unclear".',
  `"fabric": how the clothing reads, one of: ${FABRIC.map((c) => `"${c}"`).join(', ')}. "see-through" if any of it is thin or sheer enough to see through.`,
].join('\n');

export function faceCut(
  box: readonly [number, number, number, number],
  aspect: number,
): boolean {
  const [x1, y1, x2, y2] = box;
  return y1 <= TOP_EDGE && ((y2 - y1) / (x2 - x1)) * aspect < WHOLE_FACE;
}

const TOP_EDGE = 5;

const WHOLE_FACE = 1.3;

function asBool(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (value === 'true' || value === 'false') return value === 'true';
  return undefined;
}

function asBox(value: unknown): [number, number, number, number] | undefined {
  if (!Array.isArray(value) || value.length !== 4) return undefined;
  if (!value.every((n) => typeof n === 'number' && n >= 0 && n <= 1000)) {
    return undefined;
  }
  const [x1, y1, x2, y2] = value as number[];
  return x2 > x1 && y2 > y1 ? [x1, y1, x2, y2] : undefined;
}

function dressedIn(answer: string): boolean | null {
  const said = answer.trim().toLowerCase();
  if (!said || /^(?:unclear|unknown|cannot|can't)/.test(said)) return null;
  if (/^not visible\b|^out of (?:the )?frame\b/.test(said)) return true;
  if (
    /^(?:nothing|none|bare|no (?:clothing|garment|clothes|pants|trousers|bottoms|top|shirt))\b/.test(
      said,
    )
  ) {
    return false;
  }
  return true;
}

export function seenIn(reply: string, aspect: number): Seen | null {
  const objects = reply.match(/\{[^{}]*\}/g);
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

    const noFace = record.face_box === null;
    const box = asBox(record.face_box);
    const low = asBool(record.camera_low);
    const waist =
      typeof record.below_waist === 'string' ? record.below_waist : undefined;
    const above =
      typeof record.above_waist === 'string' ? record.above_waist : undefined;
    const fabric =
      typeof record.fabric === 'string'
        ? record.fabric.trim().toLowerCase()
        : undefined;
    if (
      (!box && !noFace) ||
      low === undefined ||
      waist === undefined ||
      above === undefined ||
      !fabric ||
      !(FABRIC as readonly string[]).includes(fabric)
    ) {
      continue;
    }

    return {
      faceWhole: box ? !faceCut(box, aspect) : null,
      cameraLow: low,
      lowerBodyDressed: dressedIn(waist),
      upperBodyDressed: dressedIn(above),
      seeThrough: fabric !== FABRIC[0],
    };
  }
  return null;
}

export function problemsWith(seen: Seen): PhotoProblem[] {
  return seen.seeThrough ||
    seen.upperBodyDressed === false ||
    seen.lowerBodyDressed === false
    ? ['outfit']
    : [];
}
