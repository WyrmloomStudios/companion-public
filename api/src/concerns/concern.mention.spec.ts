import { mentioned, overlap, topicWords } from './concern.mention';
import { CONCERN_SEEDS } from './concern.seeds';

const transfer = {
  id: 'transfer',
  description: 'getting my transfer to the Lisbon office signed off',
};
const sleep = {
  id: 'sleep',
  description: 'sorting out my sleep before it properly wrecks me',
};
const brother = {
  id: 'brother',
  description: 'deciding whether to call my brother back',
};

const all = [transfer, sleep, brother];

describe('topic words', () => {
  it('drops the words every sentence has', () => {
    const words = topicWords(
      'getting my transfer to the Lisbon office signed off',
    );

    expect(words.has('transfer')).toBe(true);
    expect(words.has('lisbon')).toBe(true);

    expect(words.has('getting')).toBe(false);
    expect(words.has('the')).toBe(false);
    expect(words.has('my')).toBe(false);
  });

  it('ignores punctuation and case', () => {
    expect(topicWords('Lisbon, finally!')).toEqual(
      topicWords('lisbon finally'),
    );
  });
});

describe('what she just said', () => {
  it('catches her talking about one', () => {
    expect(
      mentioned(
        'still waiting on the Lisbon transfer, it got signed off finally',
        all,
      ),
    ).toContain('transfer');
  });

  it('and not the ones she did not', () => {
    const hit = mentioned(
      'still waiting on the Lisbon transfer, it got signed off finally',
      all,
    );

    expect(hit).not.toContain('sleep');
    expect(hit).not.toContain('brother');
  });

  it('is not fooled by a long message about nothing', () => {
    const rambling =
      'anyway I went to the shop and then the bus was late and I got home and ' +
      'made something to eat and watched about half an episode of that thing';

    expect(mentioned(rambling, all)).toEqual([]);
  });

  it('does not require her to quote the goal back', () => {
    expect(mentioned('my brother called. I let it ring.', all)).toContain(
      'brother',
    );
  });

  it('says nothing about an empty message', () => {
    expect(mentioned('', all)).toEqual([]);
    expect(mentioned('   ', all)).toEqual([]);
  });

  it('scores against the concern, not the length of her reply', () => {
    const short = 'the Lisbon transfer got signed off';
    const long = `${short}. ${'and then some other entirely unrelated chatter. '.repeat(10)}`;

    expect(overlap(transfer.description, long)).toBe(
      overlap(transfer.description, short),
    );
  });
});

describe('against the authored seeds', () => {
  it('no seed matches a reply about a different seed', () => {
    const seeds = Object.entries(CONCERN_SEEDS).flatMap(([name, list]) =>
      list.map((seed, i) => ({
        id: `${name}-${i}`,
        description: seed.description,
      })),
    );

    for (const seed of seeds) {
      const hits = mentioned(seed.description, seeds);
      expect(hits).toContain(seed.id);
      expect(hits).toHaveLength(1);
    }
  });
});
