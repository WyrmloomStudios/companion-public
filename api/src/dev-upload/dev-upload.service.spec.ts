import { mkdir, stat, writeFile } from 'fs/promises';
import { join } from 'path';

import {
  allowedType,
  contentType,
  DevUploadService,
  MAX_FILES,
  safeExt,
  uploadModeOf,
  uploadPathFor,
} from './dev-upload.service';

describe('what may be stored', () => {
  it('is raster pictures and common videos, by declared type, and nothing that executes', () => {
    expect(allowedType('image/jpeg')).toBe('image/jpeg');
    expect(allowedType('IMAGE/PNG; charset=binary')).toBe('image/png');
    expect(allowedType('video/mp4')).toBe('video/mp4');

    expect(allowedType('image/svg+xml')).toBeNull();
    expect(allowedType('text/html')).toBeNull();
    expect(allowedType('application/octet-stream')).toBeNull();
    expect(allowedType(undefined)).toBeNull();
    expect(allowedType('')).toBeNull();
  });

  it('holds few files per request, since they are held in memory', () => {
    expect(MAX_FILES).toBeLessThanOrEqual(5);
  });
});

describe('where an upload goes', () => {
  it('is the bucket when there is one, the disk in development, and nowhere in production', () => {
    expect(uploadModeOf(true, 'production')).toBe('remote');
    expect(uploadModeOf(true, undefined)).toBe('remote');
    expect(uploadModeOf(false, 'development')).toBe('disk');
    expect(uploadModeOf(false, undefined)).toBe('disk');

    expect(uploadModeOf(false, 'production')).toBe('off');
  });

  it('names an upload by date and a random id, under uploads/', () => {
    const path = uploadPathFor(new Date('2026-10-11T20:00:00Z'), '.jpg');
    expect(path).toMatch(
      /^uploads\/2026\/10\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.jpg$/,
    );
    expect(uploadPathFor(new Date('2026-10-11T20:00:00Z'), '.jpg')).not.toBe(
      path,
    );
  });

  it('keeps only a plain extension, and knows the common types', () => {
    expect(safeExt('photo.JPG')).toBe('.jpg');
    expect(safeExt('clip.mov')).toBe('.mov');
    expect(safeExt('noext')).toBe('');
    expect(safeExt('weird.ex$t')).toBe('');
    expect(contentType('a.webp')).toBe('image/webp');
    expect(contentType('a.bin')).toBe('application/octet-stream');
  });
});

describe('removing an upload by its URL', () => {
  const id = '9f1c2b3a-4d5e-4f60-8a7b-1c2d3e4f5a6b';

  function service(configured: boolean) {
    const store = {
      configured,
      publicUrl: (path: string) => `https://cdn.example/${path}`,
      remove: jest.fn(async () => undefined),
    };
    return { service: new DevUploadService(store as never), store };
  }

  it('removes a bucket upload by its path under the public base', async () => {
    const { service: s, store } = service(true);
    await expect(
      s.remove(`https://cdn.example/uploads/2026/10/${id}.jpg`),
    ).resolves.toBe(true);
    expect(store.remove).toHaveBeenCalledWith(`uploads/2026/10/${id}.jpg`);
  });

  it('leaves a link that is not ours alone', async () => {
    const { service: s, store } = service(true);
    await expect(s.remove('https://elsewhere.example/a.jpg')).resolves.toBe(
      false,
    );

    await expect(
      s.remove(`https://cdn.example/generated/2026/10/${id}.png`),
    ).resolves.toBe(false);
    expect(store.remove).not.toHaveBeenCalled();
  });

  it('leaves a dev-served path on another host alone, whatever the name', async () => {
    const { service: s, store } = service(false);
    await expect(
      s.remove(`https://elsewhere.example/dev/files/${id}.jpg`),
    ).resolves.toBe(false);
    expect(store.remove).not.toHaveBeenCalled();
  });

  it('removes a dev-served file from disk, and does not mind it being gone already', async () => {
    const { service: s, store } = service(false);
    const dir = join(process.cwd(), 'dev', 'uploads');
    await mkdir(dir, { recursive: true });
    const file = join(dir, `${id}.jpg`);
    await writeFile(file, Buffer.from([0xff, 0xd8]));

    await expect(
      s.remove(`http://localhost:3000/dev/files/${id}.jpg`),
    ).resolves.toBe(true);
    await expect(stat(file)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(
      s.remove(`http://localhost:3000/dev/files/${id}.jpg`),
    ).resolves.toBe(true);
    expect(store.remove).not.toHaveBeenCalled();
  });
});
