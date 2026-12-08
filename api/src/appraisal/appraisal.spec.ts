import { deriveUptake } from './appraisal.heuristic';
import {
  APPRAISAL_CONTEXT_CHARS,
  APPRAISAL_TURN_CHARS,
  appraisalUserPrompt,
  parseAppraisal,
  recentForAppraisal,
} from './appraisal.prompt';
import {
  Appraisal,
  attributionFrom,
  hostilityExplained,
  UNATTRIBUTED,
  unappraised,
} from './appraisal.types';

function reply(fields: Record<string, unknown>): string {
  return JSON.stringify(fields);
}

const wellFormed = {
  target: 'companion',
  register: 'sincere',
  bid: 'attack',
  confidence: 0.9,
  evidence: 'you are useless',
};

describe('what the appraiser is shown', () => {
  const user = (content: string) => ({ role: 'user' as const, content });
  const hers = (content: string) => ({ role: 'assistant' as const, content });

  it('keeps her latest turn in view behind a burst of theirs', () => {
    const turns = [
      hers('tonight we finish that film'),
      ...Array.from({ length: 7 }, (_, i) => user(`and ${i}`)),
    ];
    const shown = recentForAppraisal(turns);
    expect(shown).toHaveLength(6);
    expect(shown[0]).toBe(turns[0]);
    expect(shown.slice(1)).toEqual(turns.slice(-5));

    const ordinary = [user('a'), hers('b'), user('c')];
    expect(recentForAppraisal(ordinary)).toEqual(ordinary);

    expect(recentForAppraisal([user('a'), user('b')])).toEqual([
      user('a'),
      user('b'),
    ]);
  });

  it('cuts a long turn from the middle and drops old turns whole, never her last', () => {
    const long = 'x'.repeat(APPRAISAL_TURN_CHARS * 3);
    const prompt = appraisalUserPrompt(
      'yes okay',
      [user(long), hers(long), user(long), hers(`${long} see you at eight`)],
      'Andrea',
    );
    const context = prompt.slice(
      prompt.indexOf('CONVERSATION\n') + 'CONVERSATION\n'.length,
      prompt.indexOf('\nEND CONVERSATION'),
    );
    expect(context.length).toBeLessThanOrEqual(
      APPRAISAL_CONTEXT_CHARS + APPRAISAL_TURN_CHARS,
    );

    expect(context).toMatch(/^Andrea: x+ \.\.\. x+ see you at eight$/m);
    expect(context.endsWith('see you at eight')).toBe(true);

    for (const line of context.split('\n'))
      expect(line).toMatch(/^(User|Andrea): /);
  });
});

describe('parseAppraisal', () => {
  it('reads a well-formed reply', () => {
    const appraisal = parseAppraisal(reply(wellFormed));
    expect(appraisal.source).toBe('llm');
    expect(appraisal.target).toBe('companion');
    expect(appraisal.bid).toBe('attack');
    expect(appraisal.confidence).toBe(0.9);
  });

  it('finds the JSON inside a model that added commentary', () => {
    expect(
      parseAppraisal(
        `Here is my analysis:\n${reply(wellFormed)}\nHope that helps!`,
      ).target,
    ).toBe('companion');
  });

  it('abstains on a missing bid rather than defaulting to one', () => {
    const { bid, ...withoutBid } = wellFormed;
    expect(bid).toBeDefined();
    expect(parseAppraisal(reply(withoutBid)).source).toBe('failed');
  });

  it('abstains on a bid it does not recognise', () => {
    expect(
      parseAppraisal(reply({ ...wellFormed, bid: 'not_a_bid' })).source,
    ).toBe('failed');
  });

  it('reads who somebody else is and whether they are drawn to them, only about somebody else', () => {
    const third = { ...wellFormed, target: 'third_party', bid: 'none' };
    expect(
      parseAppraisal(
        reply({ ...third, about: 'partner_or_prospect', leaning: 'drawn' }),
      ),
    ).toMatchObject({ about: 'partner_or_prospect', leaning: 'drawn' });

    expect(parseAppraisal(reply({ ...third, about: 'lover' }))).toMatchObject({
      about: 'none',
      leaning: 'none',
    });

    expect(
      parseAppraisal(
        reply({
          ...wellFormed,
          about: 'partner_or_prospect',
          leaning: 'drawn',
        }),
      ),
    ).toMatchObject({ about: 'none', leaning: 'none' });
    expect(unappraised('skipped')).toMatchObject({
      about: 'none',
      leaning: 'none',
      reassurance: 'none',
    });
  });

  it('reads reassurance whatever the target, and nothing odd as it', () => {
    expect(
      parseAppraisal(reply({ ...wellFormed, reassurance: 'addresses_rival' }))
        .reassurance,
    ).toBe('addresses_rival');
    expect(
      parseAppraisal(
        reply({
          ...wellFormed,
          target: 'third_party',
          bid: 'none',
          reassurance: 'addresses_rival',
        }),
      ).reassurance,
    ).toBe('addresses_rival');
    expect(
      parseAppraisal(reply({ ...wellFormed, reassurance: 'yes' })).reassurance,
    ).toBe('none');
    expect(parseAppraisal(reply(wellFormed)).reassurance).toBe('none');
  });

  it('abstains on a boolean confidence rather than coercing it to 1', () => {
    expect(
      parseAppraisal(reply({ ...wellFormed, confidence: true })).source,
    ).toBe('failed');
  });

  it('abstains on a confidence that was clearly on a different scale', () => {
    expect(
      parseAppraisal(reply({ ...wellFormed, confidence: 100 })).source,
    ).toBe('failed');
  });

  it('abstains on prose', () => {
    expect(parseAppraisal('I think they were being rude.').source).toBe(
      'failed',
    );
  });

  it('treats a missing register as uncommitted rather than as a failure', () => {
    const { register, ...withoutRegister } = wellFormed;
    expect(register).toBeDefined();
    const appraisal = parseAppraisal(reply(withoutRegister));
    expect(appraisal.source).toBe('llm');
    expect(appraisal.register).toBe('unclear');
  });

  it('drops a bid that contradicts its own target', () => {
    const appraisal = parseAppraisal(
      reply({ ...wellFormed, target: 'third_party' }),
    );
    expect(appraisal.target).toBe('third_party');
    expect(appraisal.bid).toBe('none');
    expect(attributionFrom(appraisal).hostility).toBe(0);
  });
});

describe('attributionFrom', () => {
  const companion = (
    bid: Appraisal['bid'],
    register: Appraisal['register'] = 'sincere',
  ): Appraisal => ({
    target: 'companion',
    register,
    bid,
    stance: 'none',
    uptake: 'unclear',
    ask: 'none',
    confidence: 0.9,
    evidence: [],
    source: 'llm',
  });

  it('lets one bid license exactly one signal', () => {
    expect(attributionFrom(companion('attack'))).toEqual({
      hostility: 0.9,
      provocation: 0,
      affection: 0,
      desire: 0,
      withdrawal: 0,
      directed: 0.9,
      apology: 0,
      elsewhere: 0,
      reproach: 0,
      rival: 0,
    });
    expect(attributionFrom(companion('gratitude'))).toEqual({
      hostility: 0,
      provocation: 0,
      affection: 0.9,
      desire: 0,
      withdrawal: 0,
      directed: 0.9,
      apology: 0,
      elsewhere: 0,
      reproach: 0,
      rival: 0,
    });
    expect(attributionFrom(companion('flirtation'))).toEqual({
      hostility: 0,
      provocation: 0,
      affection: 0,
      desire: 0.9,
      withdrawal: 0,
      directed: 0.9,
      apology: 0,
      elsewhere: 0,
      reproach: 0,
      rival: 0,
    });
  });

  it('licenses withdrawal, and nothing else, for somebody pulling away', () => {
    expect(attributionFrom(companion('withdrawal'))).toEqual({
      hostility: 0,
      provocation: 0,
      affection: 0,
      desire: 0,
      withdrawal: 0.9,
      directed: 0.9,
      apology: 0,
      elsewhere: 0,
      reproach: 0,
      rival: 0,
    });
  });

  it('licenses an apology, which has its own channel now', () => {
    expect(attributionFrom(companion('apology'))).toEqual({
      hostility: 0,
      provocation: 0,
      affection: 0,
      desire: 0,
      withdrawal: 0,
      directed: 0.9,
      apology: 0.9,
      elsewhere: 0,
      reproach: 0,
      rival: 0,
    });
  });

  it('licenses no signal for a bid that is not about any of them', () => {
    for (const bid of ['none', 'support_seeking'] as const) {
      expect(attributionFrom(companion(bid))).toEqual({
        hostility: 0,
        provocation: 0,
        affection: 0,
        desire: 0,
        withdrawal: 0,
        directed: 0.9,
        apology: 0,
        elsewhere: bid === 'support_seeking' ? 0.9 : 0,
        reproach: 0,
        rival: 0,
      });
    }
  });

  it('places the anger in venting elsewhere, since support_seeking is not an attack', () => {
    expect(attributionFrom(companion('support_seeking')).elsewhere).toBe(0.9);
    expect(attributionFrom(companion('support_seeking')).hostility).toBe(0);
  });

  it('licenses nothing at all when the message was not aimed at her', () => {
    for (const target of ['self', 'third_party', 'unknown'] as const) {
      const weights = attributionFrom({ ...companion('attack'), target });
      expect(weights.hostility).toBe(0);
      expect(weights.provocation).toBe(0);
    }
  });

  it('routes a playful attack away from hostility, where there is a dynamic', () => {
    const weights = attributionFrom(companion('attack', 'playful'), true);
    expect(weights.hostility).toBe(0);
    expect(weights.provocation).toBe(0.9);
  });

  it('takes even a confident playful at face value from a stranger', () => {
    const weights = attributionFrom(companion('attack', 'playful'), false);
    expect(weights.hostility).toBe(0.9);
    expect(weights.provocation).toBe(0);
  });

  it('takes an unclear barb at face value with no dynamic to place it against', () => {
    const weights = attributionFrom(companion('attack', 'unclear'), false);
    expect(weights.hostility).toBe(0.9);
    expect(weights.provocation).toBe(0);
  });

  it('reads it as play once there is a dynamic', () => {
    const weights = attributionFrom(companion('attack', 'unclear'), true);
    expect(weights.hostility).toBe(0);
    expect(weights.provocation).toBe(0.9);
  });

  it('reads a confident playful as play whatever the bid, once there is a dynamic', () => {
    for (const bid of ['none', 'attack'] as const) {
      const weights = attributionFrom(companion(bid, 'playful'), true);
      expect(weights.hostility).toBe(0);
      expect(weights.provocation).toBe(0.9);
    }
  });

  it('still needs the attack bid for an unclear register to count as play', () => {
    expect(
      attributionFrom(companion('none', 'unclear'), true).provocation,
    ).toBe(0);
  });

  it('keeps a sincere attack hostile whatever the dynamic', () => {
    const weights = attributionFrom(companion('attack', 'sincere'), true);
    expect(weights.hostility).toBe(0.9);
    expect(weights.provocation).toBe(0);
  });

  it('says how sure it was that the turn was about somebody else', () => {
    for (const target of ['self', 'third_party'] as const)
      expect(attributionFrom({ ...companion('attack'), target })).toEqual({
        ...UNATTRIBUTED,
        elsewhere: 0.9,
        reproach: 0,
        rival: 0,
      });
    expect(
      attributionFrom({ ...companion('none'), target: 'unknown' }).elsewhere,
    ).toBe(0);
    expect(attributionFrom(companion('attack')).elsewhere).toBe(0);
  });

  it('closes silence and mute to anger it has explained, and only that', () => {
    const about = (confidence: number): Appraisal => ({
      ...companion('none'),
      target: 'third_party',
      confidence,
    });
    expect(hostilityExplained(about(0.9), false)).toBe(true);
    expect(hostilityExplained(about(0.4), false)).toBe(false);

    expect(hostilityExplained(companion('none', 'playful'), true)).toBe(true);
    expect(hostilityExplained(companion('none', 'playful'), false)).toBe(false);

    expect(hostilityExplained(undefined, true)).toBe(false);
    expect(hostilityExplained(unappraised('unavailable'), true)).toBe(false);
    expect(hostilityExplained(companion('attack'), true)).toBe(false);
  });

  it('does not count playful venting as both elsewhere and teasing her', () => {
    const weights = attributionFrom(
      companion('support_seeking', 'playful'),
      true,
    );
    expect(weights.elsewhere).toBe(0.9);
    expect(weights.provocation).toBe(0);
  });

  it('scales by confidence, so an uncertain reading moves less', () => {
    const unsure = { ...companion('attack'), confidence: 0.2 };
    expect(attributionFrom(unsure).hostility).toBeCloseTo(0.2, 6);
  });

  it('gives an abstention no weight of any kind', () => {
    for (const source of ['skipped', 'failed'] as const) {
      expect(attributionFrom(unappraised(source))).toEqual({
        hostility: 0,
        provocation: 0,
        affection: 0,
        desire: 0,
        withdrawal: 0,
        directed: 0,
        apology: 0,
        elsewhere: 0,
        reproach: 0,
        rival: 0,
      });
    }
  });
});

describe('deriveUptake', () => {
  const hers = (content: string) => [{ role: 'assistant' as const, content }];
  const skiing = hers(
    'i finally got up to the top of the black run today and the whole valley was underneath me, i just stood there for ages',
  );

  it('reports engaging with what she said', () => {
    expect(
      deriveUptake(
        'the black run on your own? were you scared',
        'none',
        skiing,
      ),
    ).toBe('answers');
  });

  it('reports going straight past it to make a bid instead', () => {
    expect(deriveUptake('i love you', 'affection', skiing)).toBe('ignores');
  });

  it('does not call a brief reaction ignoring', () => {
    expect(deriveUptake('haha yeah', 'none', skiing)).toBe('unclear');
    expect(deriveUptake('oh no', 'none', skiing)).toBe('unclear');
  });

  it('cannot be ignored when she has not said anything to ignore', () => {
    expect(deriveUptake('i love you', 'affection', [])).toBe('opening');
    expect(deriveUptake('i love you', 'affection', hers('ok'))).toBe('opening');
    expect(deriveUptake('i love you', 'affection', hers('yeah haha'))).toBe(
      'opening',
    );
  });

  it('judges against her last turn and not an older one', () => {
    const then = [
      {
        role: 'assistant' as const,
        content:
          'i finally got up to the top of the black run today and the whole valley was underneath me, i just stood there for ages',
      },
      { role: 'user' as const, content: 'sounds amazing' },
      { role: 'assistant' as const, content: 'ok' },
    ];

    expect(deriveUptake('i love you', 'affection', then)).toBe('opening');
  });

  it('is not confused by the user quoting her vocabulary while ignoring her', () => {
    expect(
      deriveUptake(
        'black run valley whatever, i love you',
        'affection',
        skiing,
      ),
    ).toBe('answers');
  });
});

describe('what she is holding, and which an apology is for', () => {
  const held = [
    { key: 'g1', cause: 'you are useless', ago: 'yesterday' },
    { key: 'g2', cause: 'shut up', ago: 'today' },
  ];
  const sorry = {
    target: 'companion',
    register: 'sincere',
    bid: 'apology',
    confidence: 0.8,
  };

  it('is shown only when there is something', () => {
    expect(appraisalUserPrompt('hi', [], 'Blue')).not.toContain('HOLDING');
    const prompt = appraisalUserPrompt('sorry', [], 'Blue', held);
    expect(prompt).toContain('WHAT BLUE IS STILL HOLDING AGAINST THE USER');
    expect(prompt).toContain('[g1] they said "you are useless" (yesterday)');
    expect(prompt).toContain('apology_for');
    expect(prompt.indexOf('HOLDING')).toBeLessThan(prompt.indexOf('MESSAGE'));
  });

  it('says a let-down as one, so an apology for it can be placed', () => {
    const prompt = appraisalUserPrompt('sorry about last night', [], 'Blue', [
      {
        key: 'g1',
        kind: 'let_down',
        cause: 'call you tonight',
        ago: 'yesterday',
      },
    ]);
    expect(prompt).toContain(
      '[g1] they said they would call you tonight; it did not happen, and they said it was their own doing (yesterday)',
    );
  });

  it('names one it was shown, on an apology aimed at her', () => {
    expect(
      parseAppraisal(reply({ ...sorry, apology_for: 'g2' }), ['g1', 'g2'])
        .apologyFor,
    ).toBe('g2');
  });

  it('names nothing it was not shown, or on anything but an apology', () => {
    expect(
      parseAppraisal(reply({ ...sorry, apology_for: 'g9' }), ['g1', 'g2'])
        .apologyFor,
    ).toBeNull();
    expect(
      parseAppraisal(reply({ ...sorry, apology_for: 'g1' })).apologyFor,
    ).toBeNull();
    expect(
      parseAppraisal(reply({ ...wellFormed, apology_for: 'g1' }), ['g1'])
        .apologyFor,
    ).toBeNull();
    expect(
      parseAppraisal(
        reply({ ...sorry, target: 'third_party', apology_for: 'g1' }),
        ['g1'],
      ).apologyFor,
    ).toBeNull();
  });
});
