import {
  canLookAtPhoto,
  COULD_NOT_SEE,
  GLANCE,
  glanceAt,
  latestPicture,
  lookAt,
  LOOK_AT_PHOTO_TOOL,
  needsGlance,
  NOTHING_TO_LOOK_AT,
  REFUSED_TO_LOOK,
  remember,
  Said,
  SAY_WHAT_TO_LOOK_FOR,
} from './look-at-photo.tool';
import { MessageAttachment } from '../database/message.repository';
import { MOST_GLANCES, undescribedPictures } from '../expectations/attachments';
import {
  pictureBytes,
  PictureSource,
  remotePath,
  Stored,
  storedName,
} from './picture-bytes';

const picture = (
  url = 'http://localhost:3000/dev/files/a.jpg',
): MessageAttachment => ({
  url,
  name: 'a.jpg',
  size: 1024,
  isImage: true,
  isVideo: false,
});

const file = (over: Partial<MessageAttachment> = {}): MessageAttachment => ({
  ...picture(),
  ...over,
});

describe('which picture "this photo" means', () => {
  it('is the most recent one in the conversation', () => {
    const said: Said[] = [
      { role: 'user', seq: 1, attachments: [file({ name: 'first.jpg' })] },
      { role: 'assistant', seq: 2 },
      { role: 'user', seq: 3, attachments: [file({ name: 'second.jpg' })] },
    ];

    expect(latestPicture(said)?.attachment.name).toBe('second.jpg');
    expect(latestPicture(said)?.seq).toBe(3);
  });

  it('is the last one within a single message', () => {
    const said: Said[] = [
      {
        role: 'user',
        seq: 43,
        attachments: [
          file({ name: 'one.jpg' }),
          file({ name: 'two.jpg' }),
          file({ name: 'three.jpg' }),
        ],
      },
    ];

    expect(latestPicture(said)?.attachment.name).toBe('three.jpg');
  });

  it('skips messages that carried no picture', () => {
    const said: Said[] = [
      { role: 'user', seq: 1, attachments: [file()] },
      { role: 'assistant', seq: 65, attachments: [] },
      { role: 'user', seq: 51 },
    ];

    expect(latestPicture(said)?.seq).toBe(1);
  });

  it('ignores an attachment that is not an image', () => {
    const said: Said[] = [
      {
        role: 'user',
        seq: 45,
        attachments: [
          file({ name: 'clip.mp4', isImage: false, isVideo: true }),
        ],
      },
    ];

    expect(latestPicture(said)).toBeNull();
  });

  it('finds one she sent, and says it was hers', () => {
    const said: Said[] = [
      { role: 'assistant', seq: 39, attachments: [file()] },
    ];

    expect(latestPicture(said)?.mine).toBe(true);
  });

  it('says a picture of theirs was not hers', () => {
    const said: Said[] = [{ role: 'user', seq: 62, attachments: [file()] }];

    expect(latestPicture(said)?.mine).toBe(false);
  });

  it('finds nothing in a conversation with no pictures', () => {
    expect(latestPicture([{ role: 'user', seq: 67 }])).toBeNull();
    expect(latestPicture([])).toBeNull();
  });
});

describe('whether there is anything to look at', () => {
  it('is offered when a picture is there', () => {
    expect(canLookAtPhoto([{ role: 'user', attachments: [file()] }])).toBe(
      true,
    );
  });

  it('is withheld when there is not', () => {
    expect(canLookAtPhoto([{ role: 'user', content: 'hey' } as Said])).toBe(
      false,
    );
  });
});

describe('the tool itself', () => {
  it('asks for a question and nothing else', () => {
    const fn = LOOK_AT_PHOTO_TOOL.function;

    expect(Object.keys(fn.parameters?.properties ?? {})).toEqual(['question']);
    expect(fn.parameters?.required).toEqual(['question']);
  });

  it('tells her when not to bother', () => {
    expect(LOOK_AT_PHOTO_TOOL.function.description).toContain(
      'Do not call it if the photo is incidental',
    );
  });
});

describe('a stored name out of a URL', () => {
  it('is taken from the path the upload server serves', () => {
    expect(storedName('http://localhost:3000/dev/files/abc.jpg')).toBe(
      'abc.jpg',
    );
  });

  it.each([
    'http://192.168.1.4:3000/dev/files/abc.jpg',
    'https://chat.example.test/dev/files/abc.jpg',
  ])('is found on any host (%s)', (url) => {
    expect(storedName(url)).toBe('abc.jpg');
  });

  it('survives a cache-buster', () => {
    expect(storedName('http://x/dev/files/abc.jpg?v=2')).toBe('abc.jpg');
    expect(storedName('http://x/dev/files/abc.jpg#top')).toBe('abc.jpg');
  });

  it.each([
    'https://evil.test/a.jpg',
    'http://169.254.169.254/latest/meta-data/',
    'file:///etc/passwd',
    'http://localhost:3000/dev/files/',
    'http://localhost:3000/dev/files/nested/a.jpg',
    '',
  ])('refuses %p', (url) => {
    expect(storedName(url)).toBeNull();
  });
});

describe('reading the bytes', () => {
  const store: Stored = {
    resolveFilePath: (name) => ({
      path: `/uploads/${name}`,
      contentType: 'image/jpeg',
    }),
  };
  const local = (read: (path: string) => Buffer): PictureSource => ({
    local: { ...store, read },
  });

  it('hands back the bytes and the type the store knows', async () => {
    const got = await pictureBytes(
      picture(),
      local(() => Buffer.from([1, 2, 3])),
    );

    expect(got).toEqual({
      ok: true,
      bytes: Buffer.from([1, 2, 3]),
      mime: 'image/jpeg',
    });
  });

  it('refuses an attachment that is not an image', async () => {
    const got = await pictureBytes(
      file({ isImage: false }),
      local(() => Buffer.from([1])),
    );

    expect(got).toEqual({ ok: false, why: 'not an image' });
  });

  it('refuses an address this server did not store', async () => {
    const got = await pictureBytes(
      file({ url: 'https://evil.test/a.jpg' }),
      local(() => Buffer.from([1])),
    );

    expect(got.ok).toBe(false);
    expect(got.ok === false && got.why).toContain('not a picture this server');
  });

  it('refuses a disk address when there is no disk store, as in production', async () => {
    const got = await pictureBytes(picture(), {});

    expect(got.ok).toBe(false);
    expect(got.ok === false && got.why).toContain('not a picture this server');
  });

  it('reports a missing file instead of throwing', async () => {
    const got = await pictureBytes(
      picture(),
      local(() => {
        throw new Error('ENOENT: no such file');
      }),
    );

    expect(got.ok).toBe(false);
    expect(got.ok === false && got.why).toContain('ENOENT');
  });

  it('treats an empty file as unreadable', async () => {
    const got = await pictureBytes(
      picture(),
      local(() => Buffer.alloc(0)),
    );

    expect(got).toEqual({ ok: false, why: 'the stored file is empty' });
  });

  it('reports the store refusing a name', async () => {
    const got = await pictureBytes(picture(), {
      local: {
        resolveFilePath: () => {
          throw new Error('Invalid name');
        },
        read: () => Buffer.from([1]),
      },
    });

    expect(got.ok).toBe(false);
    expect(got.ok === false && got.why).toContain('Invalid name');
  });
});

describe('reading the bytes from the bucket', () => {
  const base = 'https://pub-example.r2.dev';
  const path = 'uploads/2026/10/3f2b7e8a-1c4d-4e5f-8a9b-0c1d2e3f4a5b.jpg';
  const remote = (
    get: (path: string) => Promise<{ bytes: Buffer; mime: string }>,
  ): PictureSource => ({ remote: { base, get } });

  it('reads an upload under the bucket base through the store, not the URL', async () => {
    const asked: string[] = [];
    const got = await pictureBytes(
      file({ url: `${base}/${path}?v=2` }),
      remote(async (p) => {
        asked.push(p);
        return { bytes: Buffer.from([7]), mime: 'image/png' };
      }),
    );
    expect(got).toEqual({
      ok: true,
      bytes: Buffer.from([7]),
      mime: 'image/png',
    });
    expect(asked).toEqual([path]);
  });

  it.each([
    [
      'a generated picture',
      `${base}/generated/2026/10/${path.split('/').pop()}`,
    ],
    ['an avatar', `${base}/companions/andreacompanion.jpg`],
    ['another host with the same path', `https://evil.test/${path}`],
    ['a path that escapes', `${base}/uploads/../generated/x.jpg`],
    ['a name that is not a uuid', `${base}/uploads/2026/10/secret.jpg`],
  ])('refuses %s', async (_what, url) => {
    const got = await pictureBytes(
      file({ url }),
      remote(async () => ({ bytes: Buffer.from([1]), mime: 'image/jpeg' })),
    );
    expect(got.ok).toBe(false);
  });

  it('reports a failed read instead of throwing, and an empty object as unreadable', async () => {
    const failed = await pictureBytes(
      file({ url: `${base}/${path}` }),
      remote(async () => {
        throw new Error('GET failed: 404 Not Found');
      }),
    );
    expect(failed.ok).toBe(false);
    expect(failed.ok === false && failed.why).toContain('404');
    const empty = await pictureBytes(
      file({ url: `${base}/${path}` }),
      remote(async () => ({ bytes: Buffer.alloc(0), mime: 'image/jpeg' })),
    );
    expect(empty).toEqual({ ok: false, why: 'the stored file is empty' });
  });

  it('falls through to the disk store for a row written before the bucket existed', async () => {
    const got = await pictureBytes(picture(), {
      ...remote(async () => ({ bytes: Buffer.from([9]), mime: 'image/png' })),
      local: {
        resolveFilePath: (name) => ({
          path: `/uploads/${name}`,
          contentType: 'image/jpeg',
        }),
        read: () => Buffer.from([1, 2]),
      },
    });
    expect(got).toEqual({
      ok: true,
      bytes: Buffer.from([1, 2]),
      mime: 'image/jpeg',
    });
  });

  it('names the path only for our uploads under our base', () => {
    expect(remotePath(`${base}/${path}`, base)).toBe(path);
    expect(remotePath(`${base}/${path}#x`, `${base}/`)).toBe(path);
    expect(remotePath(`${base}/${path}`, '')).toBeNull();
    expect(remotePath(`https://evil.test/${path}`, base)).toBeNull();
  });
});

describe('the shape the turn actually passes', () => {
  const buffered = {
    role: 'user',
    content: 'look at this',
    attachments: [picture()],
    timestamp: new Date(),
    seq: 41,
  };

  it('finds a picture in a message with a seq and no id', () => {
    const found = latestPicture([buffered]);

    expect(found?.attachment.url).toBe(picture().url);
    expect(found?.seq).toBe(41);
  });

  it('reports no row when the message has no seq', () => {
    const withoutSeq: Said = {
      role: buffered.role,
      attachments: buffered.attachments,
    };

    expect(latestPicture([withoutSeq])?.seq).toBeNull();
  });
});

describe('the pictures nobody has described yet', () => {
  const urls = (said: Parameters<typeof needsGlance>[0]) =>
    needsGlance(said).map((one) => one.attachment.url);

  it('is the one to glance at', () => {
    const queue = needsGlance([
      { role: 'user', seq: 1, attachments: [picture()] },
    ]);

    expect(queue).toHaveLength(1);
    expect(queue[0].seq).toBe(1);
  });

  it('is skipped once it has a description', () => {
    expect(
      needsGlance([
        {
          role: 'user',
          seq: 1,
          attachments: [file({ description: 'a yellow top' })],
        },
      ]),
    ).toEqual([]);
  });

  it('is still glanced at when the description is only whitespace', () => {
    const queue = needsGlance([
      { role: 'user', seq: 1, attachments: [file({ description: '   ' })] },
    ]);

    expect(queue[0].seq).toBe(1);
  });

  it('is nothing when there is no picture', () => {
    expect(needsGlance([{ role: 'user', seq: 1 }])).toEqual([]);
  });

  it('takes all of a burst, oldest first', () => {
    expect(
      urls([
        {
          role: 'user',
          seq: 1,
          attachments: [
            file({ url: 'http://x/dev/files/one.jpg' }),
            file({ url: 'http://x/dev/files/two.jpg' }),
          ],
        },
      ]),
    ).toEqual(['http://x/dev/files/one.jpg', 'http://x/dev/files/two.jpg']);
  });

  it('leaves out the ones already described', () => {
    expect(
      urls([
        {
          role: 'user',
          seq: 1,
          attachments: [
            file({ url: 'http://x/dev/files/one.jpg', description: 'dinner' }),
            file({ url: 'http://x/dev/files/two.jpg' }),
          ],
        },
      ]),
    ).toEqual(['http://x/dev/files/two.jpg']);
  });

  it('stops at the shared bound', () => {
    const many = Array.from({ length: 7 }, (_, i) =>
      file({ url: `http://x/dev/files/${i}.jpg` }),
    );

    expect(urls([{ role: 'user', seq: 1, attachments: many }])).toHaveLength(
      MOST_GLANCES,
    );
  });

  it('reaches past a described latest to an earlier message', () => {
    const queue = needsGlance([
      { role: 'user', seq: 1, attachments: [file()] },
      {
        role: 'user',
        seq: 2,
        attachments: [file({ description: 'already known' })],
      },
    ]);

    expect(queue.map((one) => one.seq)).toEqual([1]);
  });

  it('takes the newest message before an older one, oldest first within each', () => {
    expect(
      urls([
        {
          role: 'user',
          seq: 1,
          attachments: [
            file({ url: 'http://x/dev/files/old-a.jpg' }),
            file({ url: 'http://x/dev/files/old-b.jpg' }),
          ],
        },
        { role: 'assistant', seq: 2 },
        {
          role: 'user',
          seq: 3,
          attachments: [
            file({ url: 'http://x/dev/files/new-a.jpg' }),
            file({ url: 'http://x/dev/files/new-b.jpg' }),
          ],
        },
      ]),
    ).toEqual([
      'http://x/dev/files/new-a.jpg',
      'http://x/dev/files/new-b.jpg',
      'http://x/dev/files/old-a.jpg',
      'http://x/dev/files/old-b.jpg',
    ]);
  });

  it('stops at the shared bound across messages', () => {
    const three = (tag: string) =>
      Array.from({ length: 3 }, (_, i) =>
        file({ url: `http://x/dev/files/${tag}-${i}.jpg` }),
      );

    expect(
      urls([
        { role: 'user', seq: 1, attachments: three('old') },
        { role: 'user', seq: 2, attachments: three('new') },
      ]),
    ).toEqual([
      'http://x/dev/files/new-0.jpg',
      'http://x/dev/files/new-1.jpg',
      'http://x/dev/files/new-2.jpg',
      'http://x/dev/files/old-0.jpg',
    ]);
  });

  it('looks past a message carrying nothing', () => {
    const queue = needsGlance([
      { role: 'user', seq: 1, attachments: [file()] },
      { role: 'assistant', seq: 2 },
    ]);

    expect(queue[0].seq).toBe(1);
  });
});

describe('the glance question', () => {
  it('asks what it is of, briefly and plainly', () => {
    expect(GLANCE).toContain('what this picture is of');
    expect(GLANCE).toContain('one short plain sentence');
  });

  it('rules out the things that would crowd a transcript', () => {
    expect(GLANCE).toContain('Do not describe the lighting');
  });

  it('refuses to guess who anybody is', () => {
    expect(GLANCE).toContain('do not guess who anybody is');
  });
});

describe('glancing, start to finish', () => {
  let said: Said[];
  beforeEach(() => {
    said = [{ role: 'user', seq: 7, attachments: [file()] }];
  });

  function fakes(over: Record<string, unknown> = {}) {
    const wrote: { messageId: string; url: string; said: string }[] = [];
    const asked: number[] = [];

    return {
      wrote,
      asked,
      deps: {
        bytes: () => ({
          ok: true as const,
          bytes: Buffer.from([1, 2, 3]),
          mime: 'image/jpeg',
        }),
        idOfSeq: async (seq: number) => {
          asked.push(seq);
          return 'row-1';
        },
        see: async () => 'a woman in a yellow top',
        describe: async (messageId: string, url: string, text: string) => {
          wrote.push({ messageId, url, said: text });
        },
        ...over,
      },
    };
  }

  it('looks, and writes what it saw onto the row', async () => {
    const f = fakes();

    const saw = await glanceAt(said, f.deps);

    expect(saw).toEqual(['a woman in a yellow top']);
    expect(f.wrote).toEqual([
      {
        messageId: 'row-1',
        url: 'http://localhost:3000/dev/files/a.jpg',
        said: 'a woman in a yellow top',
      },
    ]);
  });

  it('resolves the row from the sequence number it was given', async () => {
    const f = fakes();

    await glanceAt(said, f.deps);

    expect(f.asked).toEqual([7]);
  });

  it('writes nothing for a picture that already has a description', async () => {
    const f = fakes();

    const saw = await glanceAt(
      [{ role: 'user', seq: 7, attachments: [file({ description: 'known' })] }],
      f.deps,
    );

    expect(saw).toEqual([]);
    expect(f.wrote).toEqual([]);
  });

  it('writes nothing when there is no picture', async () => {
    const f = fakes();

    expect(await glanceAt([{ role: 'user', seq: 7 }], f.deps)).toEqual([]);
    expect(f.wrote).toEqual([]);
  });

  it('writes nothing when the message has no sequence number', async () => {
    const f = fakes();

    const saw = await glanceAt(
      [{ role: 'user', attachments: [picture()] }],
      f.deps,
    );

    expect(saw).toEqual([]);
    expect(f.asked).toEqual([]);
  });

  it('writes nothing when the row cannot be found', async () => {
    const f = fakes({ idOfSeq: async () => null });

    expect(await glanceAt(said, f.deps)).toEqual([]);
    expect(f.wrote).toEqual([]);
  });

  it('writes nothing when the bytes cannot be read', async () => {
    const f = fakes({ bytes: () => ({ ok: false as const, why: 'gone' }) });

    expect(await glanceAt(said, f.deps)).toEqual([]);
    expect(f.asked).toEqual([]);
  });

  it.each(['', '   '])('writes nothing when it saw %p', async (answer) => {
    const f = fakes({ see: async () => answer });

    expect(await glanceAt(said, f.deps)).toEqual([]);
    expect(f.wrote).toEqual([]);
  });

  it('asks the glance question', async () => {
    const asked: string[] = [];
    const f = fakes({
      see: async (question: string) => {
        asked.push(question);
        return 'something';
      },
    });

    await glanceAt(said, f.deps);

    expect(asked).toEqual([GLANCE]);
  });
});

describe('what the glance leaves behind for the next turn', () => {
  function fakes() {
    const wrote: string[] = [];
    return {
      wrote,
      deps: {
        bytes: () => ({
          ok: true as const,
          bytes: Buffer.from([1, 2, 3]),
          mime: 'image/jpeg',
        }),
        idOfSeq: async () => 'row-1',
        see: async () => 'a plate of pasta',
        describe: async (_id: string, _url: string, text: string) => {
          wrote.push(text);
        },
      },
    };
  }

  it('puts the caption on the buffered attachment, not only the row', async () => {
    const said: Said[] = [{ role: 'user', seq: 7, attachments: [file()] }];

    await glanceAt(said, fakes().deps);

    expect(said[0].attachments?.[0].description).toBe('a plate of pasta');
  });

  it('leaves nothing more for a second glance to do', async () => {
    const said: Said[] = [{ role: 'user', seq: 7, attachments: [file()] }];

    await glanceAt(said, fakes().deps);

    expect(needsGlance(said)).toEqual([]);

    const second = fakes();
    expect(await glanceAt(said, second.deps)).toEqual([]);
    expect(second.wrote).toEqual([]);
  });

  it('does not remember a caption the row refused', async () => {
    const said: Said[] = [{ role: 'user', seq: 7, attachments: [file()] }];
    const f = fakes();

    await expect(
      glanceAt(said, {
        ...f.deps,
        describe: () => Promise.reject(new Error('gone')),
      }),
    ).rejects.toThrow('gone');

    expect(said[0].attachments?.[0].description).toBeUndefined();
    expect(needsGlance(said)).toHaveLength(1);
  });
});

describe('remembering a caption in the buffer', () => {
  it('fills a blank', () => {
    const said: Said[] = [{ role: 'user', attachments: [file()] }];

    remember(said, 'http://localhost:3000/dev/files/a.jpg', 'a dog');

    expect(said[0].attachments?.[0].description).toBe('a dog');
  });

  it.each(['the first answer', ' the first answer '])(
    'leaves %p alone',
    (already) => {
      const said: Said[] = [
        { role: 'user', attachments: [file({ description: already })] },
      ];

      remember(said, 'http://localhost:3000/dev/files/a.jpg', 'a dog');

      expect(said[0].attachments?.[0].description).toBe(already);
    },
  );

  it('fills a description of nothing but spaces', () => {
    const said: Said[] = [
      { role: 'user', attachments: [file({ description: '  ' })] },
    ];

    remember(said, 'http://localhost:3000/dev/files/a.jpg', 'a dog');

    expect(said[0].attachments?.[0].description).toBe('a dog');
  });

  it('touches only the picture at that address', () => {
    const said: Said[] = [
      {
        role: 'user',
        attachments: [
          file({ url: 'http://x/dev/files/one.jpg' }),
          file({ url: 'http://x/dev/files/two.jpg' }),
        ],
      },
    ];

    remember(said, 'http://x/dev/files/two.jpg', 'the second one');

    expect(said[0].attachments?.[0].description).toBeUndefined();
    expect(said[0].attachments?.[1].description).toBe('the second one');
  });

  it('reaches every message holding that address', () => {
    const said: Said[] = [
      { role: 'user', seq: 1, attachments: [file()] },
      { role: 'assistant', seq: 2 },
      { role: 'user', seq: 3, attachments: [file()] },
    ];

    remember(said, 'http://localhost:3000/dev/files/a.jpg', 'a dog');

    expect(said[0].attachments?.[0].description).toBe('a dog');
    expect(said[2].attachments?.[0].description).toBe('a dog');
  });

  it('does nothing for an address nothing holds', () => {
    const said: Said[] = [{ role: 'user', attachments: [file()] }];

    remember(said, 'http://x/dev/files/nope.jpg', 'a dog');

    expect(said[0].attachments?.[0].description).toBeUndefined();
  });

  it.each([
    ['no attachments', { role: 'user' }],
    ['a null list', { role: 'user', attachments: null }],
    ['an empty list', { role: 'user', attachments: [] }],
  ])('survives a message with %s', (_what, message) => {
    expect(() =>
      remember([message as Said], 'http://x/a.jpg', 'x'),
    ).not.toThrow();
  });
});

describe('looking at a photo on purpose', () => {
  function fakes(over: Record<string, unknown> = {}) {
    const asked: string[] = [];
    const trouble: string[] = [];
    const seen: (number | null)[] = [];

    return {
      asked,
      trouble,
      seenSeqs: () => seen,
      deps: {
        bytes: () => ({
          ok: true as const,
          bytes: Buffer.from([1, 2, 3]),
          mime: 'image/jpeg',
        }),
        see: async (question: string) => {
          asked.push(question);
          return 'a storefront with a sign reading OPEN';
        },
        seen: (found: { seq: number | null }) => {
          seen.push(found.seq);
        },
        trouble: (why: string) => trouble.push(why),
        ...over,
      },
    };
  }

  const found = (over: Partial<MessageAttachment> = {}) => ({
    attachment: file(over),
    seq: 7,
    mine: false,
  });

  it('answers the question it was asked', async () => {
    const f = fakes();

    const said = await lookAt('what does the sign say?', found(), f.deps);

    expect(said).toBe('Looking at it: a storefront with a sign reading OPEN');
    expect(f.asked).toEqual(['what does the sign say?']);

    expect(f.seenSeqs()).toEqual([7]);
  });

  it('tells her she was refused the picture for its content, not that it failed to load', async () => {
    const f = fakes({
      see: async () => {
        throw Object.assign(
          new Error(
            '400 System detected potentially unsafe or sensitive content in input or generation.',
          ),
          { status: 400 },
        );
      },
    });

    expect(await lookAt('what is this?', found(), f.deps)).toBe(
      REFUSED_TO_LOOK,
    );
    expect(f.trouble[0]).toMatch(/^Vision refused a picture for its content/);

    expect(f.seenSeqs()).toEqual([]);
    expect(REFUSED_TO_LOOK).toMatch(/do not say it failed to load/);
    expect(REFUSED_TO_LOOK).not.toMatch(/\bshe\b|\bher\b/);

    const other = fakes({
      see: async () => {
        throw Object.assign(new Error('503 overloaded'), { status: 503 });
      },
    });
    expect(await lookAt('what is this?', found(), other.deps)).toBe(
      COULD_NOT_SEE,
    );
    expect(other.seenSeqs()).toEqual([]);
  });

  it('looks again even when the picture already has a caption', async () => {
    const f = fakes();

    const said = await lookAt(
      'what does the sign say?',
      found({ description: 'a storefront' }),
      f.deps,
    );

    expect(f.asked).toEqual(['what does the sign say?']);
    expect(said).toBe('Looking at it: a storefront with a sign reading OPEN');
  });

  it('is handed nothing it could write a description with', () => {
    expect(Object.keys(fakes().deps).sort()).toEqual([
      'bytes',
      'see',
      'seen',
      'trouble',
    ]);
    expect(found()).not.toHaveProperty('messageId');
  });

  it('says there is nothing to look at when there is no picture', async () => {
    const f = fakes();

    expect(await lookAt('what is this?', null, f.deps)).toBe(
      NOTHING_TO_LOOK_AT,
    );
    expect(await lookAt('what is this?', undefined, f.deps)).toBe(
      NOTHING_TO_LOOK_AT,
    );
    expect(f.asked).toEqual([]);
  });

  it.each(['', '   '])(
    'asks for a question when given %p',
    async (question) => {
      const f = fakes();

      expect(await lookAt(question, found(), f.deps)).toBe(
        SAY_WHAT_TO_LOOK_FOR,
      );
      expect(f.asked).toEqual([]);
      expect(f.seenSeqs()).toEqual([]);
    },
  );

  it('cannot see a picture whose bytes will not read', async () => {
    const f = fakes({ bytes: () => ({ ok: false as const, why: 'gone' }) });

    expect(await lookAt('what is this?', found(), f.deps)).toBe(COULD_NOT_SEE);
    expect(f.asked).toEqual([]);
    expect(f.trouble).toEqual(['Could not read a picture to look at: gone']);
  });

  it('cannot see a picture the model refused', async () => {
    const f = fakes({ see: () => Promise.reject(new Error('overloaded')) });

    expect(await lookAt('what is this?', found(), f.deps)).toBe(COULD_NOT_SEE);
    expect(f.trouble).toEqual([
      'Vision failed while looking at a picture: overloaded',
    ]);
  });

  it.each(['', '   '])('cannot see when the answer is %p', async (answer) => {
    const f = fakes({ see: async () => answer });

    expect(await lookAt('what is this?', found(), f.deps)).toBe(COULD_NOT_SEE);
  });

  it('works with no callbacks at all', async () => {
    const said = await lookAt('what is this?', found(), {
      bytes: () => ({
        ok: true as const,
        bytes: Buffer.from([1]),
        mime: 'image/jpeg',
      }),
      see: async () => 'a dog',
    });

    expect(said).toBe('Looking at it: a dog');
  });
});

describe('what the glance will do and what the reader waits for', () => {
  const two = [
    file({ url: 'http://x/dev/files/dinner.jpg' }),
    file({ url: 'http://x/dev/files/dog.jpg' }),
  ];

  it('agree about a message with two blank pictures', () => {
    expect(
      needsGlance([{ role: 'user', seq: 1, attachments: two }]),
    ).toHaveLength(undescribedPictures(two).length);
  });

  it('both stop once every picture is described', async () => {
    const said: Said[] = [
      {
        role: 'user',
        seq: 1,
        attachments: two.map((one) => ({ ...one })),
      },
    ];

    const saw = await glanceAt(said, {
      bytes: () => ({
        ok: true as const,
        bytes: Buffer.from([1]),
        mime: 'image/jpeg',
      }),
      idOfSeq: async () => 'row-1',
      see: async () => 'something',
      describe: async () => undefined,
    });

    expect(saw).toHaveLength(2);
    expect(needsGlance(said)).toEqual([]);
    expect(undescribedPictures(said[0].attachments)).toEqual([]);
  });

  it('agree about a burst past the bound', () => {
    const many = Array.from({ length: 9 }, (_, i) =>
      file({ url: `http://x/dev/files/${i}.jpg` }),
    );

    expect(
      needsGlance([{ role: 'user', seq: 1, attachments: many }]),
    ).toHaveLength(undescribedPictures(many).length);
  });
});
