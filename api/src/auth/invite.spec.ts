import { inviteMatches, signupGateFor, signupRefusal } from './invite';

describe('signup invite gate', () => {
  it('is open in development with no code, closed in production', () => {
    expect(signupGateFor(undefined, 'development')).toBe('open');
    expect(signupGateFor(undefined, undefined)).toBe('open');
    expect(signupGateFor(undefined, 'production')).toBe('closed');
    expect(signupGateFor('   ', 'production')).toBe('closed');
  });

  it('needs the code wherever one is set', () => {
    expect(signupGateFor('letmein', 'development')).toBe('needs_code');
    expect(signupGateFor('letmein', 'production')).toBe('needs_code');
  });

  it('matches the code exactly, ignoring surrounding space', () => {
    expect(inviteMatches('letmein', 'letmein')).toBe(true);
    expect(inviteMatches('letmein', ' letmein ')).toBe(true);
    expect(inviteMatches('letmein', 'LETMEIN')).toBe(false);
    expect(inviteMatches('letmein', 'letmei')).toBe(false);
    expect(inviteMatches('letmein', '')).toBe(false);
    expect(inviteMatches('letmein', undefined)).toBe(false);
    expect(inviteMatches('letmein', ['letmein'])).toBe(false);
  });

  it('says why it refuses', () => {
    expect(signupRefusal({ NODE_ENV: 'production' }, 'x')).toBe(
      'Sign-up is closed.',
    );
    expect(
      signupRefusal({ NODE_ENV: 'production', SIGNUP_INVITE_CODE: 'a' }, 'b'),
    ).toBe('That invite code is not right.');
    expect(
      signupRefusal({ NODE_ENV: 'production', SIGNUP_INVITE_CODE: 'a' }, 'a'),
    ).toBeNull();
    expect(signupRefusal({ NODE_ENV: 'development' }, undefined)).toBeNull();
  });
});
