jest.mock('../cdb', () => ({ __esModule: true, default: {} }));

const forced = { id: 'paloma-snaps', text: 'You snap.', withThem: 'Short.' };
jest.mock('../director/daily-events', () => ({
  ...jest.requireActual('../director/daily-events'),
  viceToday: () => forced,
  cueToday: () => true,
}));

import { PromptService } from '../prompt/prompt.service';
import { EmotionState } from '../emotion/emotion.service';
import { Grudge } from '../grudges/grudges';

const HOUR = 60 * 60 * 1000;

function service(
  rows: { held?: readonly Grudge[]; spent?: boolean; arguing?: boolean } = {},
) {
  const empty = () => Promise.resolve([]);
  const nothing = () => Promise.resolve(null);
  return new PromptService(
    {
      findById: async () => ({
        id: 'companion',
        name: 'Test',
        whoIs: 'You are Test.',
        gender: 'female',
        pronouns: 'she/her',
      }),
    } as never,
    {
      buildEmotionalBlock: () => '',
      buildBehavioralBlock: () => '',
    } as never,
    {
      getScheduleState: nothing,
      timezoneOf: nothing,
      homeTimezoneOf: nothing,
    } as never,
    { getLifeContext: async () => ({ arcs: [], dailyEvents: [] }) } as never,
    {} as never,
    { forPrompt: empty } as never,
    {
      forPrompt: () =>
        Promise.resolve({
          want: null,
          heeded: { settled: 0, saidYes: 0, cameThrough: 0, agreed: 0 },
        }),
      stanceFor: () => 'wait',
    } as never,
    { forPrompt: empty } as never,
    { forPrompt: empty, forPromptInGroup: empty } as never,
    { forPrompt: nothing } as never,
    { ensureSeeded: nothing } as never,
    {} as never,
    { forPrompt: empty } as never,
    { known: empty } as never,
    { load: empty } as never,
    { metBy: empty } as never,
    { at: nothing, next: nothing } as never,
    { ownNumber: nothing, contactsOf: empty } as never,
    { latelyFor: empty } as never,
    undefined,
    { forPair: empty } as never,
    {
      unsettled: () => Promise.resolve(rows.held ?? []),
      history: () => Promise.resolve({ incidents: [], complete: true }),
    } as never,
    {
      recent: empty,
      activeArgument: () =>
        Promise.resolve(rows.arguing ? { id: 'arg-1' } : null),
    } as never,
    { cueSpent: () => Promise.resolve(rows.spent ?? false) } as never,
  );
}

const assemble = (
  rows: Parameters<typeof service>[0] = {},
  over: {
    state?: Partial<EmotionState>;
    distress?: number;
    opening?: boolean;
    group?: boolean;
  } = {},
) =>
  service(rows).assemble(
    'user',
    {
      closeness: 40,
      frustration: 10,
      ...over.state,
    } as EmotionState,
    [],
    'companion',
    'UTC',
    null,
    'none',
    over.opening ?? false,
    false,
    undefined,
    { sinceTheySpokeMs: 5_000, distress: over.distress ?? 0 },
    over.group ? { privacy: 'realistic', block: 'THE ROOM' } : undefined,
  );

const grudge = (): Grudge => ({
  id: 'row-1',
  kind: 'let_down',
  cause: 'you said you would call',
  openedAt: new Date(Date.now() - 2 * HOUR),
  settledAt: null,
  shownAt: null,
});

describe('the flaw offered with them, in her prompt', () => {
  it('is in her prompt on an ordinary turn, and handed back to be spent', async () => {
    const out = await assemble();
    expect(out.prompt).toContain('TODAY, WITH THEM: Short.');
    expect(out.viceCue).toEqual({
      date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) as unknown,
      viceId: 'paloma-snaps',
    });
  });

  it.each([
    ['a grudge she is holding', { held: [grudge()] }, {}],
    ['a cue already spent today', { spent: true }, {}],
    ['an argument in play', { arguing: true }, {}],
    ['their distress', {}, { distress: 40 }],
    ['an opening', {}, { opening: true }],
    ['a room', {}, { group: true }],
    ['a hurt still open', {}, { state: { hurtAge: HOUR } }],
  ] as const)('is held back by %s', async (_label, rows, over) => {
    const out = await assemble(rows, over);
    expect(out.prompt).not.toContain('TODAY, WITH THEM:');
    expect(out.viceCue ?? null).toBeNull();
  });
});
