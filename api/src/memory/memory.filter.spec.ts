jest.mock('../cdb', () => ({ __esModule: true, default: {} }));

import { pairFilter } from './memory.service';

describe('the pair filter', () => {
  it('is the pair, whatever the origin, unless one is asked for', () => {
    expect(pairFilter('u', 'c')).toEqual({
      $and: [{ userId: { $eq: 'u' } }, { companionId: { $eq: 'c' } }],
    });
    expect(pairFilter('u', 'c', 'group')).toEqual({
      $and: [
        { userId: { $eq: 'u' } },
        { companionId: { $eq: 'c' } },
        { origin: { $eq: 'group' } },
      ],
    });
  });
});
