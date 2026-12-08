import { PromptInput, expectationsPrompt } from './expectations.prompt';

function whole(input: PromptInput): string {
  const request = expectationsPrompt(input);
  return `${request.system}\n${request.user}`;
}

const base: PromptInput = {
  message: 'Make dinner tonight at 7:30 and send me a picture',
  speaker: 'companion',
  companionName: 'Andrea',
  context: ['Andrea: how was work', 'them: long'],
  localNow: {
    user: 'Tuesday 16 June 2026, 15:00',
    companion: 'Tuesday 16 June 2026, 21:00',
  },
  open: [],
};

describe('the prompt', () => {
  it('carries the message being read', () => {
    expect(whole(base)).toContain(base.message);
  });

  it('says who wrote it, by name rather than by pronoun', () => {
    expect(whole(base)).toContain('The message, from Andrea');
    expect(whole({ ...base, speaker: 'user' })).toContain(
      'The message, from the person',
    );
  });

  it('carries both local clocks', () => {
    const prompt = whole(base);
    expect(prompt).toContain('15:00');
    expect(prompt).toContain('21:00');
  });

  it('carries the recent turns', () => {
    expect(whole(base)).toContain('Andrea: how was work');
  });

  it('says so when there are no recent turns', () => {
    expect(whole({ ...base, context: [] })).toContain('(nothing before this)');
  });
});

describe('the open agreements it is allowed to name', () => {
  const open = [
    {
      id: '11111111-1111-1111-1111-111111111111',
      version: 2,
      responsibleActor: 'user' as const,
      action: 'cook dinner and send a picture',
      summary: 'Asked last night; not yet agreed to.',
      conditions: [
        {
          id: 'dinner',
          what: 'dinner is cooked',

          kind: 'reported' as const,
          state: 'unknown' as const,
        },
        {
          id: 'photo',
          what: 'a picture of it arrives',
          kind: 'observable' as const,
          state: 'met' as const,
        },
      ],
    },
  ];

  it('lists each id exactly', () => {
    const prompt = whole({ ...base, open });
    expect(prompt).toContain(open[0].id);
    expect(prompt).toContain('cook dinner and send a picture');
    expect(prompt).toContain('Asked last night; not yet agreed to.');
  });

  it('warns that an id not on the list is discarded', () => {
    expect(whole({ ...base, open })).toContain('thrown away');
  });

  it('says only create is available when nothing is open', () => {
    const prompt = whole(base);
    expect(prompt).toContain('None.');
    expect(prompt).toContain('`create`');
  });

  it('does not mention the version, which is never read from the reply', () => {
    expect(whole({ ...base, open })).not.toContain('version');
  });
});

describe('what it asks for that nothing can enforce', () => {
  it('asks it to abstain on a conditional undertaking', () => {
    const prompt = whole(base);
    expect(prompt).toContain('conditional');
    expect(prompt).toContain('buy the ingredients');
  });

  it('asks it to abstain on a mixed undertaking', () => {
    expect(whole(base)).toContain('not sending a photo');
  });

  it('asks it to quote verbatim, and says why', () => {
    const prompt = whole(base);
    expect(prompt).toContain('verbatim');
    expect(prompt).toContain('thrown away');
  });

  it('tells it not to spread one time across conditions', () => {
    expect(whole(base)).toContain('says nothing about when the picture is due');
  });

  it('tells it that silence is never agreement', () => {
    expect(whole(base)).toContain('Saying nothing is never agreement');
  });
});

describe('the request it builds', () => {
  it('has a user turn, and the message is in it', () => {
    const request = expectationsPrompt(base);

    expect(request.user.trim()).not.toBe('');
    expect(request.user).toContain(base.message);
  });

  it('puts the instructions in the system prompt', () => {
    const request = expectationsPrompt(base);

    expect(request.system).toContain('create');
    expect(request.system).toContain('Saying nothing is never agreement');
    expect(request.system).toContain('"operations"');
  });

  it('keeps the system prompt identical whatever the message', () => {
    const one = expectationsPrompt(base);
    const other = expectationsPrompt({
      ...base,
      message: 'something else entirely',
      speaker: 'user',
      companionName: 'Sap',
      context: [],
      localNow: { user: 'later', companion: 'later' },
      open: [
        {
          id: 'x',
          version: 9,
          responsibleActor: 'user' as const,
          action: 'something',
          summary: 'Asked for.',
          conditions: [],
        },
      ],
    });

    expect(other.system).toBe(one.system);
    expect(other.user).not.toBe(one.user);
  });

  it('keeps the clocks and the agreements out of the system prompt', () => {
    const request = expectationsPrompt({
      ...base,
      open: [
        {
          id: '11111111-1111-1111-1111-111111111111',
          version: 2,
          responsibleActor: 'user' as const,
          action: 'cook dinner',
          summary: 'Asked for.',
          conditions: [],
        },
      ],
    });

    expect(request.system).not.toContain('11111111');
    expect(request.system).not.toContain(base.localNow.user);
    expect(request.user).toContain('11111111');
    expect(request.user).toContain(base.localNow.user);
  });
});

describe('the want the companion has been meaning to ask', () => {
  const wanting = {
    ...base,
    want: { id: 'want-1', what: 'send you a picture of the shelf' },
  };

  it('is named, with its id, when the companion is speaking', () => {
    const prompt = whole(wanting);
    expect(prompt).toContain('Andrea has been meaning to ask');
    expect(prompt).toContain('wantId: want-1');
    expect(prompt).toContain('send you a picture of the shelf');
  });

  it("is not offered on the person's message", () => {
    expect(
      expectationsPrompt({ ...wanting, speaker: 'user' }).user,
    ).not.toContain('wantId');
  });

  it('is absent when there is none', () => {
    expect(expectationsPrompt(base).user).not.toContain('meaning to ask');
  });

  it('tells the reader the field exists', () => {
    expect(expectationsPrompt(base).system).toContain('`wantId` on a create');
  });
});
