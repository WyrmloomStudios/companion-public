jest.mock('../cdb', () => ({ __esModule: true, default: {} }));

import { PromptService } from '../prompt/prompt.service';
import { EmotionState } from '../emotion/emotion.service';
import { COMPANION_PERSONAS } from '../companions/companion-persona';
import { MakingView } from './making';

const view: MakingView & { projectId: string; sessionId: string } = {
  projectId: 'project-1',
  sessionId: 'session-1',
  title: 'The set list for the Dante show',
  premise: 'Nine songs for Thursday',
  finishedAt: null,
  sessions: 1,
  lastWorkedAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
  visible: {
    pride: 'pleased',
    take: 'You think it finally moves.',
    shownAt: null,
    offeredAt: null,
  },
};

const DAY = [
  { id: 'ev-store', activity: 'You sold three records.', emotionalWeight: 4 },
  {
    id: 'ev-session',
    activity: 'You spent an hour on the set list.',
    emotionalWeight: 3,
    craftId: 'margo-setlist',
  },
];

function service() {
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

        persona: {
          ...COMPANION_PERSONAS.Margo,
          makes: (COMPANION_PERSONAS.Margo.makes ?? []).map((c) => ({
            ...c,
            shows: 'proud' as const,
          })),
        },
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
    {
      getLifeContext: async () => ({ arcs: [], dailyEvents: DAY }),
    } as never,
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
      unsettled: empty,
      history: () => Promise.resolve({ incidents: [], complete: true }),
    } as never,
    { recent: empty, activeArgument: nothing } as never,
    { cueSpent: () => Promise.resolve(false) } as never,
    { view: () => Promise.resolve(view) } as never,
  );
}

const assemble = (
  over: { opening?: boolean; group?: boolean; distress?: number } = {},
) =>
  service().assemble(
    'user',
    {
      closeness: 40,
      frustration: 10,
      trustScore: 0.6,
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

describe('her work, in the assembled prompt', () => {
  it('is in a one-to-one, with the draft handed to the chat to show', async () => {
    const out = await assemble();
    expect(out.prompt).toContain("WHAT YOU'RE MAKING");
    expect(out.prompt).toContain('Show it to them in this reply');
    expect(out.making).toEqual({
      sessionId: 'session-1',
      tool: true,
      offer: true,
    });
    expect(out.prompt).toContain('You spent an hour on the set list.');
    expect(out.offeredEventIds).toEqual(['ev-store', 'ev-session']);
  });

  it('does not push it while they are struggling, only offers it if asked', async () => {
    const out = await assemble({ distress: 40 });
    expect(out.prompt).not.toContain('Show it to them in this reply');
    expect(out.prompt).toContain('If they ask to see it');
    expect(out.making).toEqual({
      sessionId: 'session-1',
      tool: true,
      offer: false,
    });
  });

  it('is not in an opening, where nothing could show it', async () => {
    const out = await assemble({ opening: true });
    expect(out.prompt).not.toContain("WHAT YOU'RE MAKING");
    expect(out.making ?? null).toBeNull();
  });

  it('is not in a room, nor is the time she spent on it', async () => {
    const out = await assemble({ group: true });
    expect(out.prompt).not.toContain("WHAT YOU'RE MAKING");
    expect(out.making ?? null).toBeNull();
    expect(out.prompt).not.toContain('on the set list');
    expect(out.prompt).toContain('You sold three records.');
    expect(out.offeredEventIds).toEqual(['ev-store']);
  });
});
