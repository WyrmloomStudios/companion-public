import { Band, describeAxis } from '../emotion/emotion.narrate';

export interface FaceState {
  valence: number;
  energy: number;
  guard: number;
  playfulness: number;
  frustration: number;
}

interface Tell {
  value: number;
  neutral: number;
  bands: Band[];
}

const MOST_TELLS = 2;

function tellsFor(state: FaceState): Tell[] {
  return [
    {
      value: state.frustration,
      neutral: 25,
      bands: [
        { from: 0, say: '' },
        { from: 55, say: 'a tightness along the jaw' },
        {
          from: 75,
          say: 'the jaw set hard, visibly out of patience',
        },
      ],
    },
    {
      value: state.valence,
      neutral: 50,
      bands: [
        {
          from: 0,
          say: 'unhappy and not hiding it well, the mouth set flat',
        },
        { from: 20, say: 'a little downcast, the eyes not quite in it' },

        { from: 38, say: '' },
        { from: 65, say: 'pleased, the eyes creasing with it' },
        {
          from: 83,
          say: 'openly delighted, grinning without managing to stop',
        },
      ],
    },
    {
      value: state.energy,
      neutral: 50,
      bands: [
        {
          from: 0,
          say: 'heavy-lidded and tired, the face slack with it',
        },
        { from: 22, say: 'tired around the eyes' },
        { from: 40, say: '' },
        { from: 65, say: 'awake and alert in the eyes' },
        {
          from: 82,
          say: 'lit up and restless, caught halfway through moving',
        },
      ],
    },
    {
      value: state.guard,
      neutral: 50,
      bands: [
        { from: 0, say: 'nothing at all held back in the face' },
        { from: 20, say: '' },
        { from: 68, say: 'a guarded look, not quite meeting the lens' },
        { from: 85, say: 'closed off, the eyes giving away nothing' },
      ],
    },
    {
      value: state.playfulness,
      neutral: 50,
      bands: [
        { from: 0, say: '' },
        { from: 68, say: 'amusement at the corners of the mouth' },
        { from: 85, say: 'visibly trying not to laugh' },
      ],
    },
  ];
}

export function expressionFor(state: FaceState | null | undefined): string {
  if (!state) return '';

  return tellsFor(state)
    .map((tell) => ({
      say: describeAxis(numberOr(tell.value, tell.neutral), tell.bands),

      weight: Math.abs(numberOr(tell.value, tell.neutral) - tell.neutral),
    }))
    .filter((tell) => tell.say.length > 0)
    .sort((a, b) => b.weight - a.weight)
    .slice(0, MOST_TELLS)
    .map((tell) => tell.say)
    .join(', ');
}

function numberOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}
