import {
  cannotRightNow,
  couldPhotograph,
  placeClaimIn,
  placeClaimsIn,
} from './plausible-photo';

const TODAY = {
  doing: [
    'Coached a client through a session at the studio this afternoon.',
    'Walked the dog along the canal before work.',
  ],
  life: [
    'You coach clients at a private studio in Santa Monica.',
    'You have a greyhound called Pip.',
    'You live in a one-bed above a bakery.',
  ],
};

describe('pictures she can take', () => {
  it('lets her photograph her own face without asking why', () => {
    expect(couldPhotograph('a selfie', TODAY)?.kind).toBe('self');
    expect(couldPhotograph('selfie', {})?.kind).toBe('self');
    expect(couldPhotograph('a mirror selfie', {})?.kind).toBe('self');
  });

  it('lets her photograph where she actually was today', () => {
    const chance = couldPhotograph('a photo of the studio', TODAY);

    expect(chance?.kind).toBe('doing');
    expect(chance?.because).toContain('studio');
  });

  it('lets her photograph what is hers', () => {
    expect(couldPhotograph('a picture of Pip', TODAY)?.kind).toBe('life');
    expect(couldPhotograph('the bakery downstairs', TODAY)?.kind).toBe('life');
  });

  it('prefers being there to owning it', () => {
    expect(couldPhotograph('the studio', TODAY)?.kind).toBe('doing');
  });
});

describe('pictures she cannot take', () => {
  it('refuses somewhere she has not been', () => {
    for (const asked of [
      'a photo of the beach',
      'you at the Eiffel Tower',
      'a picture from the concert last night',
      'your car',
    ]) {
      expect(couldPhotograph(asked, TODAY)).toBeNull();
    }
  });

  it('will not let an interest stand in for being somewhere', () => {
    const follower = {
      life: [
        'You follow boxing closely.',
        'You have supported Arsenal since you were six.',
      ],
    };

    expect(couldPhotograph('a photo from the boxing', follower)).toBeNull();
    expect(couldPhotograph('the Arsenal match', follower)).toBeNull();
  });

  it('does not let a selfie smuggle in a place', () => {
    expect(couldPhotograph('a selfie at the beach', TODAY)).toBeNull();
    expect(couldPhotograph('a selfie on the boat', TODAY)).toBeNull();
  });

  it('lets a selfie carry a qualifier that names no place', () => {
    expect(couldPhotograph('a selfie with coffee', {})?.kind).toBe('self');
    expect(couldPhotograph('a quick selfie', {})?.kind).toBe('self');
    expect(couldPhotograph('a selfie right now', {})?.kind).toBe('self');
    expect(couldPhotograph('selfie, just my face', {})?.kind).toBe('self');
    expect(couldPhotograph('a photo of me holding my coffee', {})?.kind).toBe(
      'self',
    );
  });

  it('lets a selfie in a room everybody has pass as home', () => {
    expect(couldPhotograph('a selfie in bed', {})?.kind).toBe('home');
    expect(couldPhotograph('a mirror selfie in my bedroom', {})?.kind).toBe(
      'home',
    );
    expect(couldPhotograph('a selfie on the couch rn', {})?.kind).toBe('home');
  });

  it('still sends a selfie somewhere else through the checks that want evidence', () => {
    expect(couldPhotograph('a selfie at the gym', {})).toBeNull();
    expect(couldPhotograph('a selfie at the studio', TODAY)?.kind).toBe(
      'doing',
    );
  });

  it('reads a time tacked onto a room, or a lead-in before it, as the room', () => {
    expect(couldPhotograph('my living room right now', {})?.kind).toBe('home');
    expect(couldPhotograph('my desk rn', {})?.kind).toBe('home');
    expect(couldPhotograph('a photo of my kitchen', {})?.kind).toBe('home');
    expect(couldPhotograph('the view from my balcony', {})?.kind).toBe('home');
    expect(couldPhotograph('my coffee on the kitchen counter', {})?.kind).toBe(
      'home',
    );
  });

  it('reads what she has with her, after the room, as still the room', () => {
    expect(couldPhotograph('a selfie at my desk with receipts', {})?.kind).toBe(
      'home',
    );
    expect(
      couldPhotograph('a selfie at my desk, receipts everywhere', {})?.kind,
    ).toBe('home');
    expect(couldPhotograph('my desk with receipts', {})?.kind).toBe('home');
    expect(couldPhotograph('the couch, blanket and all', {})?.kind).toBe(
      'home',
    );
    expect(couldPhotograph('a selfie in my home office', {})?.kind).toBe(
      'home',
    );

    expect(couldPhotograph("my sister's flat with the pool", {})).toBeNull();
    expect(couldPhotograph('a selfie at the gym office', {})).toBeNull();
  });

  it('does not let a time or a lead-in open a place that is not hers', () => {
    expect(couldPhotograph("my sister's flat right now", {})).toBeNull();
    expect(couldPhotograph('a photo of the beach today', {})).toBeNull();
    expect(couldPhotograph("a selfie at my sister's place", {})).toBeNull();
  });

  it('refuses a request with nothing in it', () => {
    for (const empty of ['', '   ', 'a photo', 'send me one']) {
      const chance = couldPhotograph(empty, TODAY);
      if (chance) expect(chance.kind).toBe('self');
    }
  });

  it('refuses everything when her day is unknown', () => {
    expect(couldPhotograph('the studio', {})).toBeNull();
    expect(couldPhotograph('a selfie', {})?.kind).toBe('self');
  });
});

describe('what she says when she cannot', () => {
  it('gives her the line rather than an apology', () => {
    const told = cannotRightNow('a photo of the beach');

    expect(told).toContain('not where that is');
    expect(told).toContain('another time');
    expect(told).toContain('Do not apologise');
  });

  it('forbids narrating the picture she did not send', () => {
    expect(cannotRightNow('x')).toContain('NOT describe the picture');
  });

  it('carries what was asked for, so she answers the right thing', () => {
    expect(cannotRightNow('a photo of the beach')).toContain(
      'a photo of the beach',
    );
  });
});

describe('telling possession from fondness', () => {
  it('lets her photograph what she has', () => {
    const owner = { life: ['You have a greyhound called Pip.'] };

    expect(couldPhotograph('a picture of Pip', owner)?.kind).toBe('life');
  });

  it('does not let a perfect tense read as ownership', () => {
    const fan = { life: ['You have supported Arsenal since you were six.'] };

    expect(couldPhotograph('the Arsenal match', fan)).toBeNull();
  });

  it('still refuses a plain affinity', () => {
    expect(
      couldPhotograph('a photo from the boxing', {
        life: ['You follow boxing closely.'],
      }),
    ).toBeNull();
  });

  it('lets her photograph where she works without a determiner', () => {
    const worker = {
      life: ['You coach clients at a private studio in Santa Monica.'],
    };

    expect(couldPhotograph('the studio', worker)?.kind).toBe('life');
  });
});

describe('a place named inside the framing', () => {
  it('finds a place claimed in the middle of a description', () => {
    expect(placeClaimIn('a selfie at the Eiffel Tower')).toBe(
      'the Eiffel Tower',
    );
    expect(placeClaimIn('a photo on the beach')).toBe('the beach');
    expect(placeClaimIn('a selfie at a Chelsea match')).toBe('a Chelsea match');
  });

  it('leaves ordinary framing alone', () => {
    for (const framing of [
      'a full-body mirror selfie, holding my phone up',
      'a selfie, late afternoon light coming in through the blinds',
      'a close-up selfie, smiling, hair tied back',
      'a mirror selfie, phone raised, soft window light',
      'a candid shot, laughing, slightly out of focus',
      'phone in my right hand, light on my face',
      'a cup in the foreground, background blurred',
    ]) {
      expect(placeClaimIn(framing)).toBeNull();
    }
  });

  it('still finds a location after a camera or lighting detail', () => {
    expect(placeClaimIn('phone in my hand at the Eiffel Tower')).toBe(
      'the Eiffel Tower',
    );
  });

  it('hands a room claim to the gate, which allows it', () => {
    const claim = placeClaimIn('a mirror selfie in my bedroom');

    expect(claim).toBe('my bedroom');
    expect(couldPhotograph(claim as string, {})?.kind).toBe('home');
  });

  it('refuses a room that belongs to somebody else', () => {
    expect(couldPhotograph("my sister's flat in Lisbon", {})).toBeNull();
  });
});

describe('a detailed description is not a claim about a place', () => {
  const where = {
    doing: ['Reading on the sofa', 'Made coffee'],
    life: ['You live in a one-bedroom flat in Leeds', 'You work from home'],
  };

  const allowed = (text: string) =>
    placeClaimsIn(text).every((claim) => !!couldPhotograph(claim, where));

  it.each([
    'grey afternoon light through the window on my left, soft shadow under my jaw',
    'curled up in bed with the laptop on my knees',
    'phone held out and a little above me, head and shoulders in frame',
    'half a smile, not quite looking at the lens',
    'an oversized grey hoodie, the cuffs stretched out, sleeves pushed up',
    'the living room out of focus behind me, the lamp on',
    'sitting sideways on the arm of the sofa, one knee up',
  ])('takes the picture described by %j', (text) => {
    expect(allowed(text)).toBe(true);
  });

  it.each([
    'leaning on the kitchen counter',
    'standing at the bathroom mirror',
  ])('lets her photograph her own home at %j', (text) => {
    expect(allowed(text)).toBe(true);
  });

  it.each([
    "half-smiling, eyebrows up like I can't believe I'm doing this, glancing at the chair like I got caught",
    "arm's length selfie slightly above me, head and shoulders, leaning back in my chair",
    'sitting at the kitchen table',
    'curled up in my comfy chair',
    'cross-legged on the floor',
    'perched on a stool',
  ])('does not make her prove where she sat in %j', (text) => {
    expect(allowed(text)).toBe(true);
  });
});

describe('and bounding the claim did not open the gate', () => {
  const where = { doing: ['Having coffee in my kitchen'], life: [] };

  it('refuses a landmark that incidental vocabulary used to authorise', () => {
    expect(
      placeClaimsIn('a selfie at the Eiffel Tower, holding a coffee'),
    ).toEqual(['the Eiffel Tower']);
    expect(couldPhotograph('the Eiffel Tower', where)).toBeNull();
  });

  it('finds a second place hidden after an ordinary first one', () => {
    expect(placeClaimsIn('in my bedroom, at the Hilton')).toEqual([
      'my bedroom',
      'the Hilton',
    ]);
  });

  it('still refuses a hotel nothing puts her in', () => {
    expect(couldPhotograph('the Hilton', where)).toBeNull();
  });

  it('does not let a chair carry a place in with it', () => {
    const allowed = (text: string) =>
      placeClaimsIn(text).every((claim) => !!couldPhotograph(claim, where));

    expect(allowed('in a chair at the beach')).toBe(false);
    expect(
      couldPhotograph('a selfie at the beach in a chair', where),
    ).toBeNull();
    expect(couldPhotograph('a selfie from the studio chair', where)).toBeNull();
    expect(
      couldPhotograph('the Eiffel Tower like a tourist', where),
    ).toBeNull();
  });

  it.each([
    'a selfie grinning like an idiot at the Eiffel Tower',
    'a selfie as if I belong here at the Hilton',
    'a selfie in my chair like I own the place at the Hilton',
    'my bedroom like a hotel suite at the Hilton',
    'a selfie in my chair, at the Hilton',
    'a selfie at a table with roulette dealers',
    'the counter with bank tellers behind bulletproof glass',
    'a selfie at Like a Local Cafe',
    'the Home Like No Other hotel',
    'a selfie at The Counter',
  ])('refuses %j, which a chair or a "like" used to let through', (what) => {
    expect(couldPhotograph(what, where)).toBeNull();
  });

  it.each([
    "a selfie in my chair like I'm back home in leeds",
    "a selfie in my chair like I got caught; I'm at school",
    "a selfie in my chair like I got caught; I'm against the Eiffel Tower",
    "a selfie in my chair like I got caught; I'm inside of the Hilton",
    'a selfie in my chair like I got caught. At the Hilton',
    "a selfie in my chair like I got caught; I'm at your hotel",
    'a selfie in my chair like I got caught; the Eiffel Tower is behind me',
  ])('refuses %j, which a placeless-looking tail used to hide', (what) => {
    expect(couldPhotograph(what, where)).toBeNull();
  });

  it.each([
    'leaning at the counter with bank tellers behind bulletproof glass',
    'standing at a window with the Eiffel Tower below me',
    'sitting in my chair like I own the place in Paris',
    "leaning back in my chair like I got caught; I'm in leeds",
    "leaning back in my chair like I got caught; I'm against the Eiffel Tower",
    'leaning back in my chair like I got caught; the Eiffel Tower is behind me',
  ])('refuses the field %j for the same reason', (text) => {
    expect(
      placeClaimsIn(text).every((claim) => !!couldPhotograph(claim, where)),
    ).toBe(false);
  });

  it.each([
    'a selfie in my chair right now',
    'a selfie in my chair like I got caught',
    "a selfie in my chair like I can't believe it",
    'a selfie in my comfy chair as if nothing happened',
  ])('still lets %j through', (what) => {
    expect(couldPhotograph(what, {})).not.toBeNull();
  });

  it('lets a selfie in her chair, or her chair, through', () => {
    expect(couldPhotograph('a selfie in my chair', {})).not.toBeNull();
    expect(
      couldPhotograph('a selfie in my chair like I got caught', {}),
    ).not.toBeNull();
    expect(couldPhotograph('my chair', {})).not.toBeNull();
    expect(couldPhotograph('a photo of the kitchen table', {})).not.toBeNull();
  });

  it('keeps the first claim available on its own', () => {
    expect(placeClaimIn('in my bedroom, at the Hilton')).toBe('my bedroom');
    expect(placeClaimIn('half a smile at the lens')).toBeNull();
  });
});

describe('where her schedule says she is now', () => {
  it.each([
    [
      'Lash and brow clients in the home studio',
      'a selfie from the studio chair',
    ],
    ['Lash and brow clients in the home studio', 'the studio'],
    ['Coaching morning classes at the gym', 'a mirror selfie in the gym'],
    ['Coaching morning classes at the gym', 'a selfie at the gym office'],
    ['Work shift', 'a selfie in the stockroom'],
    ['Work shift', 'a selfie at work'],
    ['Work shift', 'a selfie in the break room'],
    ['Doing the books for the contractors', 'a selfie in my office'],
    ['Prep and dinner service at the restaurant', 'a selfie at the restaurant'],
    ['Working a shift behind the bar', 'a selfie behind the bar'],
    [
      'Working the counter at the record store on Hawthorne',
      'a selfie at the record store',
    ],
    [
      'Working the counter at the record store on Hawthorne',
      'a selfie behind the counter',
    ],
    ['Lash and brow clients in the home studio', 'a selfie in the home studio'],
  ])('during %j, lets %j through', (now, what) => {
    expect(couldPhotograph(what, { now })?.kind).toBe('now');
  });

  it('lets a field place her at work too', () => {
    const where = { now: 'Lash and brow clients in the home studio' };
    expect(
      placeClaimsIn('leaning back in the studio chair, ring light on').every(
        (claim) => !!couldPhotograph(claim, where),
      ),
    ).toBe(true);
  });

  it.each([
    ['Doing the books for the contractors', 'a selfie at the bar'],

    ['Work shift', 'a selfie at work at the Hilton'],
    ['Work shift', 'a selfie in the stockroom at the Hilton'],
    ['Work shift', 'a selfie at the Hilton office'],
    ['Work shift', 'the stockroom with the Eiffel Tower behind me'],
    [
      'Coaching morning classes at the gym',
      'a selfie at my morning class at the Hilton',
    ],
    ['Coaching morning classes at the gym', 'a selfie at the beach'],

    ['Dinner at home', 'a selfie in the stockroom'],
    ['Dinner at home', 'a selfie at work'],
    ['Eating standing up after service, winding down', 'a selfie at work'],
    ['Asleep after a night shift, blackout curtains down', 'a selfie at work'],
    ['Iced coffee, food, getting ready for shift', 'a selfie at work'],
    ['Meal prep and working in the garden', 'a selfie at work'],

    ['On the phone with grandmother in Dakar', 'a selfie in Dakar'],
    ['On the phone with grandmother in Dakar', 'a selfie at the Dakar office'],
    ['Dodgers on the couch with a beer', 'a selfie at the Dodgers'],
    [
      'Coaching morning classes at the gym',
      'a selfie overlooking the Eiffel Tower from the gym',
    ],
    [
      'Prep and dinner service at the restaurant',
      'a selfie in the ER locker room',
    ],
    ['Work shift', 'the front office of the UN'],
    [
      'Lash and brow clients in the home studio',
      'a selfie in the studio in the home of a client',
    ],
    [
      'Lash and brow clients in the home studio',
      "a selfie in the clients' home",
    ],
    ['Going out, party night', 'a selfie in the office of the party'],
    ['Work shift', 'a selfie in your office'],
    ['Training, for once not coaching', 'a selfie in the stockroom'],

    ['Work shift', 'a selfie in the ER\u2014stockroom'],
    ['Work shift', 'a selfie in the office@UN'],
    [
      'Working the counter at the record store on Hawthorne',
      'a selfie in the kitchen store',
    ],
    [
      'Working the counter at the record store on Hawthorne',
      'a selfie in the flooring store',
    ],
    [
      'Working the counter at the record store on Hawthorne',
      'a photo of the flooring store',
    ],
    [
      'Working the counter at the record store on Hawthorne',
      'a selfie in Hawthorne\u2019s office',
    ],
    [
      'Lash and brow clients in the home studio',
      'a selfie in the Studio\u2019s office',
    ],

    [
      'Working the counter at the record store on Hawthorne',
      'a selfie in the Hawthorne flooring store',
    ],
    [
      'Working the counter at the record store on Hawthorne',
      'a selfie in the Hawthorne kitchen store',
    ],
    [
      'Working the counter at the record store on Hawthorne',
      'a photo of the Hawthorne flooring store',
    ],
  ])('during %j, still refuses %j', (now, what) => {
    expect(couldPhotograph(what, { now })).toBeNull();
  });

  it('refuses a workplace room when nothing says where she is', () => {
    expect(couldPhotograph('a selfie in the stockroom', {})).toBeNull();
    expect(couldPhotograph('a selfie at work', { now: null })).toBeNull();
  });
});

describe('the gaps the workplace route left', () => {
  it.each([
    [
      'You run a lash and brow studio out of the second bedroom of your apartment in Old Town Scottsdale, booked mostly by word of mouth and Instagram.',
      'the studio',
    ],
    [
      'You teach third grade at a public elementary school in South Minneapolis and you have taught for twelve years.',
      'a selfie at school',
    ],
    [
      'You tend bar in Austin, mostly nights, and you are good at it.',
      'a selfie behind the bar',
    ],
  ])('reads %j as somewhere she is, for %j', (fact, what) => {
    expect(couldPhotograph(what, { life: [fact] })?.kind).toBe('life');
  });

  it.each([
    [
      'You run along the water early on the rare mornings you wake up early.',
      'a selfie at the water park',
    ],
    [
      "You run the household like a boss, cooking, cleaning, organizing everyone's life. Being a housewife doesn't mean it's easy.",
      'a selfie at the cooking school',
    ],
    [
      'You teach undergraduate seminars for not very much money and are perpetually behind on your own writing.',
      'a selfie at the undergraduate seminars in Tokyo',
    ],
    [
      'You teach third grade at a public elementary school in South Minneapolis and you have taught for twelve years.',
      'a selfie at the school in Tokyo',
    ],
    [
      'You run a lash and brow studio out of the second bedroom of your apartment in Old Town Scottsdale, booked mostly by word of mouth and Instagram.',
      'a selfie at the Instagram office',
    ],
    [
      'Game days, beach afternoons, coffee runs, and nights in where nobody comes over.',
      'a selfie at the beach in Tokyo',
    ],

    [
      'You run along the water early on the rare mornings you wake up early.',
      'a selfie at the water works',
    ],
    [
      'You run along the water early on the rare mornings you wake up early.',
      'a photo of the water works',
    ],
    [
      'You run along the water early on the rare mornings you wake up early.',
      'a selfie by the water',
    ],

    [
      "You run the household like a boss, cooking, cleaning, organizing everyone's life. Being a housewife doesn't mean it's easy.",
      'a selfie at BOSS',
    ],
    [
      "You run the household like a boss, cooking, cleaning, organizing everyone's life. Being a housewife doesn't mean it's easy.",
      'a selfie at the boss',
    ],
  ])('does not let %j place her at %j', (fact, what) => {
    expect(couldPhotograph(what, { life: [fact] })).toBeNull();
  });

  it('does not read a habit as a place', () => {
    expect(
      couldPhotograph('a selfie at the bar', {
        life: ['You tend to overthink everything at night.'],
      }),
    ).toBeNull();
  });

  it.each([
    ['Teaching third grade', 'a selfie in my classroom'],
    ['Teaching third grade', 'a selfie at school'],
    ['Teaching third grade', 'the playground'],
    ['Night shift in the ER', 'a selfie in the ER'],
    ['Night shift in the ER', 'the ER'],
    ['Night shift in the ER', 'a selfie in the ER break room'],

    ['Work shift', 'a selfie at WORK'],
    ['Coaching morning classes at the gym', 'a selfie in the GYM'],
  ])('during %j, lets %j through', (now, what) => {
    expect(couldPhotograph(what, { now })?.kind).toBe('now');
  });

  it.each([
    ['Doing the books for the contractors', 'a selfie in my classroom'],
    ['Teaching third grade', 'a selfie in the classroom at the Hilton'],
    ['Teaching third grade', 'a selfie in the hotel classroom'],
    ['Night shift in the ER', 'a selfie in the ICU'],
    ['Prep and dinner service at the restaurant', 'a selfie in the ER'],
    ['Night shift in the ER', 'a selfie in the break room ER'],
    ['Night shift in the ER', 'a selfie in the er'],

    ["Teaching undergraduate seminars at King's", 'a selfie at the playground'],
    ['Teaching online from home', 'a selfie at the school'],
  ])('during %j, still refuses %j', (now, what) => {
    expect(couldPhotograph(what, { now })).toBeNull();
  });
});
