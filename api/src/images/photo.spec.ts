import {
  allowedFit,
  coversLegs,
  detailOmitted,
  fitFor,
  negativeFor,
  photoIsAttached,
  sceneFor,
  urgencyFor,
} from './photo';

describe('how a picture is dressed', () => {
  it('keeps to loose everyday clothes with somebody barely known', () => {
    for (const level of [0, 1, 10, 24]) {
      expect(allowedFit(level)).toBe('dressed');
    }
  });

  it('allows a fitted outfit at the same point teasing starts', () => {
    expect(allowedFit(24)).toBe('dressed');
    expect(allowedFit(25)).toBe('fitted');
  });

  it('stays at fitted however close they are', () => {
    expect(allowedFit(60)).toBe('fitted');
    expect(allowedFit(100)).toBe('fitted');
  });

  it('treats an unusable level as no relationship', () => {
    for (const bad of [NaN, undefined, null, -5, Infinity, -Infinity]) {
      expect(allowedFit(bad as number)).toBe('dressed');
    }
  });

  it('reads an infinite level as broken rather than as very close', () => {
    expect(allowedFit(Infinity)).toBe('dressed');
  });
});

describe('the fit a given picture ends up with', () => {
  it('grants what was asked for when the relationship allows it', () => {
    expect(fitFor('fitted', 30)).toBe('fitted');
  });

  it('quietly lowers a request the relationship does not allow', () => {
    expect(fitFor('fitted', 5)).toBe('dressed');
    expect(fitFor('fitted', 24)).toBe('dressed');
  });

  it('never raises a modest request', () => {
    expect(fitFor('dressed', 90)).toBe('dressed');
    expect(fitFor('fitted', 90)).toBe('fitted');
  });

  it('falls back to dressed when nothing usable was asked for', () => {
    for (const bad of [null, undefined, '', 'bare', 'Fitted', 'DRESSED']) {
      expect(fitFor(bad as never, 90)).toBe('dressed');
    }
  });
});

describe('what the picture is of, as words', () => {
  const scene = (fit: 'dressed' | 'fitted', wearing?: string) =>
    sceneFor({ what: 'a selfie', wearing, fit });

  it('always says they are clothed when the picture is clothed', () => {
    expect(scene('dressed')).toContain('fully clothed');
    expect(scene('fitted')).toContain('fitted clothing');
  });

  it('says dressed as the clothes, never as what they should hide', () => {
    const dressed = scene('dressed');
    expect(dressed).toMatch(/loose, relaxed-fit/);
    expect(dressed).toMatch(/thick, heavyweight fabric/);
    expect(dressed).not.toMatch(/see-through|sheer|showing through|opaque/i);
  });

  it('keeps the guarantee in front of whatever she offered', () => {
    expect(scene('dressed', 'an oversized hoodie')).toBe(
      'a selfie, fully clothed in loose, relaxed-fit clothing of thick, heavyweight fabric, wearing an oversized hoodie',
    );
  });

  it.each([
    'a hoodie and baggy jeans',
    'a long knit dress',
    'a sundress',
    'a black shirtdress',
    'a midi skirt and a cardigan',
    'black leggings and an oversized tee',
    'a tracksuit',
    'a grey pantsuit',
    'gym shorts and a vest',
    'flannel pyjamas',
    'a silk nightgown',
    'a fluffy bathrobe',
    'a tartan kilt',
    'wide culottes',
    'a long caftan',
  ])('knows leg wear when it is said: %s', (wearing) => {
    expect(coversLegs(wearing)).toBe(true);
  });

  it.each([
    'an oversized hoodie',
    'a white dress shirt',
    'a navy suit jacket',
    'a tracksuit top',
    'dress shoes and a cardigan',
    'a cropped tee',
  ])('knows a garment that only borrows the word: %s', (wearing) => {
    expect(coversLegs(wearing)).toBe(false);
  });

  it('names the shot, which the appearance never does', () => {
    expect(scene('dressed')).toMatch(/^a selfie,/);
  });

  it('survives a companion who says nothing about clothes', () => {
    for (const nothing of [undefined, null, '', '   ']) {
      expect(
        sceneFor({ what: 'a selfie', wearing: nothing, fit: 'dressed' }),
      ).toContain('fully clothed');
    }
  });
});

describe('who is waiting', () => {
  it('puts somebody who asked at the front', () => {
    expect(urgencyFor(true)).toBe('waiting');
  });

  it('lets an unprompted photo yield', () => {
    expect(urgencyFor(false)).toBe('whenever');
  });
});

describe('what she is told once it exists', () => {
  it('tells her not to describe it', () => {
    expect(photoIsAttached('a mirror selfie')).toMatch(/they can see it/i);
  });

  it('says what the picture is, so a follow-up question lands', () => {
    expect(photoIsAttached('a mirror selfie')).toContain('a mirror selfie');
  });
});

describe('body details belong to the clothing', () => {
  const BODY = ["broad swimmer's shoulders", 'long legs'];
  const scene = (fit: 'dressed' | 'fitted') =>
    sceneFor({ what: 'a selfie', fit, body: BODY });

  it('makes the shape something the clothing shows', () => {
    expect(scene('fitted')).toContain(
      "in fitted clothing that shows broad swimmer's shoulders",
    );
  });

  it('never lists the shape before the clothing is named', () => {
    const out = scene('fitted');

    expect(out.indexOf('fitted clothing')).toBeLessThan(
      out.indexOf('broad swimmer'),
    );
  });

  it('says nothing about a body a coat would cover', () => {
    expect(sceneFor({ what: 'a selfie', fit: 'dressed', body: [] })).toBe(
      'a selfie, fully clothed in loose, relaxed-fit clothing of thick, heavyweight fabric',
    );
  });
});

describe('telling the picture what it is not', () => {
  it('backs the clothing guarantee from the negative side', () => {
    for (const fit of ['dressed', 'fitted'] as const) {
      expect(negativeFor(fit)).toContain('sheer fabric');
      expect(negativeFor(fit)).toContain('unbuttoned');
    }
  });

  it('rules out more at dressed than at fitted', () => {
    expect(negativeFor('dressed')).toContain('swimwear');
    expect(negativeFor('fitted')).not.toContain('swimwear');
  });

  it('keeps whatever the graph already asked to avoid', () => {
    const theirs = 'malformed hands, waxy skin';

    expect(negativeFor('fitted', theirs)).toContain('malformed hands');
    expect(negativeFor('fitted', theirs)).toContain('sheer fabric');
  });
});

describe('the three fields that make it a photograph', () => {
  const base = {
    what: 'a selfie',
    fit: 'dressed' as const,
  };

  it('puts each of them into the sentence', () => {
    const scene = sceneFor({
      ...base,
      light: 'grey window light from my left',
      camera: 'phone at arm’s length, head and shoulders',
      background: 'the kitchen out of focus behind me',
    });

    expect(scene).toContain('grey window light from my left');
    expect(scene).toContain('head and shoulders');
    expect(scene).toContain('the kitchen out of focus behind me');
  });

  it('says nothing about light when she did not', () => {
    const scene = sceneFor(base);

    expect(scene).not.toMatch(/light/i);
    expect(scene).not.toMatch(/background/i);
  });

  it('still ends on the coverage clause', () => {
    const scene = sceneFor({
      ...base,
      fit: 'fitted',
      light: 'hard sun from behind',
      background: 'the street',
    });

    expect(scene).toMatch(/fitted clothing$/);
  });
});

describe('the face, chosen and otherwise', () => {
  const base = { what: 'a selfie', fit: 'dressed' as const };

  it('says nothing about a face when neither half is offered', () => {
    expect(sceneFor(base)).not.toMatch(/smile|jaw|eyes/i);
  });

  it('carries what she chose to do with her face', () => {
    expect(
      sceneFor({ ...base, expression: 'half a smile, eyebrows up' }),
    ).toMatch(/half a smile, eyebrows up/);
  });

  it('leads with the chosen half and qualifies it with the derived one', () => {
    const scene = sceneFor({
      ...base,
      expression: 'grinning at the lens',
      showing: 'tired around the eyes',
    });

    expect(scene.indexOf('grinning')).toBeLessThan(scene.indexOf('tired'));
  });

  it('puts the face before the place and after the framing', () => {
    const scene = sceneFor({
      ...base,
      framing: 'phone raised in the mirror',
      expression: 'not quite smiling',
      setting: 'my bedroom',
    });

    expect(scene.indexOf('phone raised')).toBeLessThan(
      scene.indexOf('not quite smiling'),
    );
    expect(scene.indexOf('not quite smiling')).toBeLessThan(
      scene.indexOf('bedroom'),
    );
  });

  it('leaves the face out of a photograph she is not in', () => {
    const scene = sceneFor({
      ...base,
      what: 'my dog asleep on the sofa',
      subject: 'scene',
      expression: 'grinning',
      showing: 'tired around the eyes',
    });

    expect(scene).not.toMatch(/grinning|tired/);
  });
});

describe('which detail fields came back empty', () => {
  it('names every one she left out', () => {
    expect(detailOmitted({ what: 'a selfie' } as never)).toEqual([
      'framing',
      'wearing',
      'expression',
    ]);
  });

  it('says nothing when she filled them all in', () => {
    expect(
      detailOmitted({
        framing: 'phone raised',
        wearing: 'an oversized grey hoodie',
        expression: 'half a smile',
      }),
    ).toEqual([]);
  });

  it('does not count the light or the lens against her', () => {
    expect(
      detailOmitted({
        framing: 'phone raised',
        wearing: 'a hoodie',
        expression: 'half a smile',
      } as never),
    ).toEqual([]);
  });

  it('does not count a missing face or outfit against a scene photograph', () => {
    expect(
      detailOmitted({
        subject: 'scene',
        framing: 'looking down at the plate',
      }),
    ).toEqual([]);
  });

  it('treats a blank string as missing', () => {
    expect(detailOmitted({ framing: '   ' })).toContain('framing');
  });
});
