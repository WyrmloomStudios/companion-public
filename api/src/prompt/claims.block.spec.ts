import { buildClaimsBlock, buildMemoryBlock } from './prompt.blocks';

const brother = {
  subject: 'sibling',
  claim: 'She has a younger brother called Tom.',
};
const job = { subject: 'job', claim: 'She works night shifts at a hospital.' };

describe('what she has already said about herself', () => {
  it('says nothing at all when she has invented nothing', () => {
    expect(buildClaimsBlock([])).toBe('');
  });

  it('carries every claim, not a selection', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      subject: `thing${i}`,
      claim: `She said thing number ${i}.`,
    }));
    const block = buildClaimsBlock(many);

    for (const claim of many) {
      expect(block).toContain(claim.claim);
    }
  });

  it('reads as a constraint rather than as material', () => {
    const block = buildClaimsBlock([brother, job]);

    expect(block).toContain('Do not contradict them');

    expect(block).toContain('Do not repeat them unprompted');
  });

  it('is worded harder than the block it sits next to', () => {
    const memory = buildMemoryBlock(['They have a dog called Milo.']);
    const claims = buildClaimsBlock([brother]);

    expect(memory).toContain('when relevant');
    expect(claims).not.toContain('when relevant');
  });

  it('does not let an extraction mistake overrule her character', () => {
    const block = buildClaimsBlock([brother]);

    expect(block).toContain('Who you are comes first');
    expect(block).not.toMatch(/live with it anyway/i);
  });

  it('still does not hand her a way to drop an inconvenient one', () => {
    const block = buildClaimsBlock([brother]);

    expect(block).toContain('Do not contradict them');
    expect(block).not.toMatch(/ignore (?:them|it)|disregard|feel free to/i);
  });
});
