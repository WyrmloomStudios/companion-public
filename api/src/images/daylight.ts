const LIGHT = [
  { from: 0, say: 'available nighttime light' },
  { from: 5, say: 'available early-morning light' },
  { from: 8, say: 'available morning light' },
  { from: 12, say: 'available midday light' },
  { from: 16, say: 'available late-afternoon light' },
  { from: 19, say: 'available evening light' },
  { from: 22, say: 'available nighttime light' },
];

export function lightAtHour(hour: number): string {
  if (!Number.isFinite(hour)) return '';
  const local = ((Math.floor(hour) % 24) + 24) % 24;
  return LIGHT.findLast((window) => local >= window.from)?.say ?? '';
}

export const UNPROMPTED_CAMERA =
  'a quick phone snapshot, held one-handed and slightly off level';

export const CHOSEN_CAMERA =
  'phone held up and a little above eye level, head and shoulders in frame';
