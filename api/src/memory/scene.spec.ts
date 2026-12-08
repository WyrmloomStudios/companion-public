import { beforeTheScene, sceneStartsAt } from './scene';

const user = (content: string) => ({ role: 'user', content });
const their = (content: string) => ({ role: 'assistant', content });

describe('finding where the scene starts', () => {
  it('sees somebody being cast', () => {
    const lines = [
      user('you ok?'),
      user('ok you be the detective and i am the witness'),
      their('right. where were you on the night of the fourteenth'),
    ];

    expect(sceneStartsAt(lines)).toBe(1);
  });

  it('sees the agreement that the model forgets by the time it matters', () => {
    const lines = [
      user('ok lets do the detective thing again'),
      their('fine. but i am the detective this time'),
      user('deal'),
      their('so. where were you tuesday night'),
      user('home'),
      their('alone?'),
      user('with the dog'),
      their('the whole of Ashgrove lost power tuesday night, four hours'),
    ];

    expect(sceneStartsAt(lines)).toBe(0);
    expect(beforeTheScene(lines)).toEqual([]);
  });

  it('sees a scene nobody announced', () => {
    const lines = [
      user('*pushes the tavern door open* evening. you the one asking'),
      their('*looks up from the ledger* depends who is asking'),
      user('forty crates of Varnic silver went down with the Kestrel'),
    ];

    expect(sceneStartsAt(lines)).toBe(0);
  });

  it('dates the scene from the action, even when casting comes after', () => {
    expect(
      sceneStartsAt([
        user('*wipes down the bar without looking up* long day'),
        user('stay in character please'),
      ]),
    ).toBe(0);
  });

  it('dates the scene from the first action, not the one that proved it', () => {
    const lines = [
      user('how was your day'),
      their('*wipes down the bar without looking up* long'),
      user('*sets a coin on the counter* one more'),
    ];

    expect(sceneStartsAt(lines)).toBe(1);
  });

  it('accepts the other ways people start one', () => {
    for (const opener of [
      'let us role-play a job interview',
      'imagine we are detectives',
      'lets roleplay',
      'wanna rp for a bit',
      'pretend you are my sister',
      'pretend to be the barman',
      'you play the villain and i will be the guard',
      'can we do the interview thing again',
      'stay in character please',
      'lets act it out',
    ]) {
      expect(sceneStartsAt([user(opener)])).toBe(0);
    }
  });
});

describe('what it must not mistake for a scene', () => {
  it('leaves an ordinary conversation alone', () => {
    const lines = [
      user('this weather is unreal'),
      their('i know. i have done nothing all day'),
      user('my sister has been unwell since the spring'),
    ];

    expect(sceneStartsAt(lines)).toBeNull();
    expect(beforeTheScene(lines)).toHaveLength(3);
  });

  it('lets somebody be told to pretend nothing happened', () => {
    for (const line of [
      'lets pretend i didnt say that',
      'i had to pretend i was fine all day',
      'pretend that never happened',
    ]) {
      expect(sceneStartsAt([user(line)])).toBeNull();
    }
  });

  it('lets people be careful and be somewhere', () => {
    for (const line of [
      'you be careful out there',
      'i will be there at eight',
      'ill be honest with you',
      'you be good',
    ]) {
      expect(sceneStartsAt([user(line)])).toBeNull();
    }
  });

  it('reads a short clause as narration, not as an emote', () => {
    const lines = [
      user('*drops into the chair across from you* you look like hell'),
      their('*rubs both eyes* nineteen years and never a week like it'),
    ];

    expect(sceneStartsAt(lines)).toBe(0);
  });

  it('allows the emotes people use in real conversations', () => {
    const lines = [
      user('*sigh* long day'),
      their('*hugs you* i know'),
      user('*shrug* it is what it is'),
    ];

    expect(sceneStartsAt(lines)).toBeNull();
  });

  it('allows one flourish without calling it a scene', () => {
    expect(
      sceneStartsAt([
        user('*makes a mental note of that for later*'),
        their('you do that'),
        user('anyway, my sister is visiting on friday'),
      ]),
    ).toBeNull();
  });

  it('leaves a made-up story alone, because nobody is playing anybody', () => {
    const lines = [
      user('i had the strangest dream last night'),
      their('go on'),
      user('there was a second moon over the city'),
    ];

    expect(sceneStartsAt(lines)).toBeNull();
  });

  it('leaves alone the ordinary lines a second reader found', () => {
    for (const line of [
      'i play the piano',
      'im doing the laundry thing later',
      'you be the judge of that',
      'you be the bigger person here',
      'i do not want to roleplay',
      'i would rather not roleplay tonight',
    ]) {
      expect(sceneStartsAt([user(line)])).toBeNull();
    }
  });

  it('does not read markdown emphasis as somebody acting', () => {
    expect(
      sceneStartsAt([
        user('i got **a new job** today'),
        user('its **nine to five** now'),
      ]),
    ).toBeNull();
  });

  it('survives the shapes a transcript gets wrong', () => {
    for (const bad of [[], [{ role: 'user', content: '' }]]) {
      expect(() => sceneStartsAt(bad)).not.toThrow();
    }
  });
});

describe('a scene that started in the previous batch', () => {
  const before = [user('ok you be the detective'), their('fine. go on')];
  const batch = [
    user('i was home all evening'),
    their('the whole town lost power that night'),
  ];

  it('sees the opener that is no longer in the batch', () => {
    const at = sceneStartsAt([...before, ...batch]);

    expect(at).toBe(0);

    expect(at! < before.length).toBe(true);
  });

  it('finds nothing when only the batch is looked at', () => {
    expect(sceneStartsAt(batch)).toBeNull();
  });

  it('still cuts from the right place when the scene starts mid-batch', () => {
    const quiet = [user('how was your day'), their('long')];
    const at = sceneStartsAt([...quiet, ...batch, user('lets roleplay')]);

    expect(at).toBe(4);
    expect(at! - quiet.length).toBe(2);
  });
});

describe('what the extractors are given', () => {
  it('hands back everything when there was no scene', () => {
    const lines = [user('hello'), their('hi')];

    expect(beforeTheScene(lines)).toEqual(lines);
  });

  it('keeps what was said before the scene started', () => {
    const lines = [
      user('i got the job by the way'),
      their('you did NOT. when do you start'),
      user('monday. anyway lets do the detective thing'),
      their('where were you on the fourteenth'),
    ];

    expect(beforeTheScene(lines)).toHaveLength(2);
  });
});
