import { clockOf } from './clock';

describe("the user's clock for a connection", () => {
  it('is where the browser says they are', () => {
    expect(clockOf('America/Chicago', 'UTC')).toBe('America/Chicago');
  });

  it('is the account’s when the browser says nothing real', () => {
    expect(clockOf(undefined, 'America/Denver')).toBe('America/Denver');
    expect(clockOf('', 'America/Denver')).toBe('America/Denver');
    expect(clockOf('Mars/Olympus_Mons', 'America/Denver')).toBe(
      'America/Denver',
    );
    expect(clockOf(42, 'America/Denver')).toBe('America/Denver');
  });
});
