import { extensionFor, pathFor } from './image-store';

describe('what a picture gets stored as', () => {
  it('knows the formats a diffusion workflow actually produces', () => {
    expect(extensionFor('image/png')).toBe('png');
    expect(extensionFor('image/jpeg')).toBe('jpg');
    expect(extensionFor('image/webp')).toBe('webp');
  });

  it('reads a content type with parameters on it', () => {
    expect(extensionFor('image/png; charset=binary')).toBe('png');
    expect(extensionFor('IMAGE/PNG')).toBe('png');
    expect(extensionFor('  image/jpeg  ')).toBe('jpg');
  });

  it('refuses anything else rather than guessing an extension', () => {
    for (const bad of ['text/html', 'application/json', '', 'image/gif']) {
      expect(extensionFor(bad)).toBeNull();
    }
  });
});

describe('where it goes', () => {
  const when = new Date('2026-09-23T11:00:00Z');

  it('files it by year and month', () => {
    expect(pathFor(when, 'png')).toMatch(/^generated\/2026\/09\//);
  });

  it('pads the month, so the ordering is the obvious one', () => {
    expect(pathFor(new Date('2026-01-05T00:00:00Z'), 'png')).toContain(
      '/2026/01/',
    );
  });

  it('uses UTC, so a path does not depend on where the server is', () => {
    expect(pathFor(new Date('2026-09-30T23:30:00Z'), 'png')).toContain(
      '/2026/09/',
    );
  });

  it('names it with nothing guessable', () => {
    const path = pathFor(when, 'png');

    expect(path).toMatch(
      /^generated\/\d{4}\/\d{2}\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.png$/,
    );
  });

  it('never hands out the same path twice', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 500; i += 1) seen.add(pathFor(when, 'png'));

    expect(seen.size).toBe(500);
  });

  it('keeps the extension it was given', () => {
    expect(pathFor(when, 'webp').endsWith('.webp')).toBe(true);
  });

  it('is relative, because the database stores a path and not a URL', () => {
    const path = pathFor(when, 'png');

    expect(path.startsWith('/')).toBe(false);
    expect(path).not.toMatch(/^https?:/);
  });
});
