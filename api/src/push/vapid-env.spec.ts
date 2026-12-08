import { ensureVapidKeys } from './vapid-env';

const generate = jest.fn(() => ({ publicKey: 'PUB', privateKey: 'PRIV' }));

beforeEach(() => generate.mockClear());

describe('ensureVapidKeys', () => {
  it('generates and appends all three when none are set', () => {
    const result = ensureVapidKeys('DATABASE_URL=x', {}, generate);
    expect(result.action).toBe('generated');
    if (result.action !== 'generated') return;
    expect(result.text.startsWith('DATABASE_URL=x\n')).toBe(true);
    expect(result.text).toContain('VAPID_PUBLIC_KEY=PUB\n');
    expect(result.text).toContain('VAPID_PRIVATE_KEY=PRIV\n');
    expect(result.text).toMatch(/VAPID_SUBJECT=mailto:/);
  });

  it('creates the file contents from nothing', () => {
    const result = ensureVapidKeys('', {}, generate);
    expect(result.action).toBe('generated');
  });

  it('never replaces keys that exist, in the file or the shell', () => {
    const file =
      'VAPID_PUBLIC_KEY="a"\nVAPID_PRIVATE_KEY=b\nexport VAPID_SUBJECT=mailto:x@y.z\n';
    expect(ensureVapidKeys(file, {}, generate)).toEqual({ action: 'present' });
    expect(
      ensureVapidKeys(
        '',
        {
          VAPID_PUBLIC_KEY: 'a',
          VAPID_PRIVATE_KEY: 'b',
          VAPID_SUBJECT: 'mailto:x@y.z',
        },
        generate,
      ),
    ).toEqual({ action: 'present' });
    expect(generate).not.toHaveBeenCalled();
  });

  it('leaves a half-set configuration for boot to report', () => {
    const result = ensureVapidKeys('VAPID_PUBLIC_KEY=a\n', {}, generate);
    expect(result).toEqual({
      action: 'partial',
      missing: ['VAPID_PRIVATE_KEY', 'VAPID_SUBJECT'],
    });
    expect(generate).not.toHaveBeenCalled();
  });

  it('treats an empty value as unset', () => {
    const result = ensureVapidKeys(
      'VAPID_PUBLIC_KEY=\nVAPID_PRIVATE_KEY=\nVAPID_SUBJECT=\n',
      {},
      generate,
    );
    expect(result.action).toBe('generated');
    if (result.action !== 'generated') return;
    expect(result.text.match(/VAPID_PUBLIC_KEY=/g)).toHaveLength(1);
  });
});
