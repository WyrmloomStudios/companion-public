import { withAttachmentNotes } from './attachments';

const image = (description?: string) => ({
  url: 'https://example.test/a.png',
  name: 'a.png',
  size: 1024,
  isImage: true,
  isVideo: false,
  ...(description ? { description } : {}),
});

describe('what she is told was sent', () => {
  it('says what her own picture was of', () => {
    const out = withAttachmentNotes({
      role: 'assistant',
      content: 'here',
      attachments: [image('a selfie in the gym mirror after training')],
    });

    expect(out.content).toBe(
      'here (you sent a photo: a selfie in the gym mirror after training)',
    );
  });

  it('says a picture arrived even when nobody can describe it', () => {
    const out = withAttachmentNotes({
      role: 'user',
      content: 'look at this',
      attachments: [image()],
    });

    expect(out.content).toBe('look at this (they sent a photo)');
  });

  it('keeps whose picture it was straight', () => {
    expect(
      withAttachmentNotes({ role: 'user', content: '', attachments: [image()] })
        .content,
    ).toContain('they sent');
    expect(
      withAttachmentNotes({
        role: 'assistant',
        content: '',
        attachments: [image()],
      }).content,
    ).toContain('you sent');
  });

  it('puts the note after what was said', () => {
    const out = withAttachmentNotes({
      role: 'user',
      content: 'look at this',
      attachments: [image('a dog in a hat')],
    });

    expect(out.content.indexOf('look at this')).toBeLessThan(
      out.content.indexOf('(they sent'),
    );
  });

  it('survives a picture sent with nothing said', () => {
    const out = withAttachmentNotes({
      role: 'assistant',
      content: '',
      attachments: [image('a selfie on the studio floor')],
    });

    expect(out.content).toBe(
      '(you sent a photo: a selfie on the studio floor)',
    );
    expect(out.content.trim().length).toBeGreaterThan(0);
  });

  it('notes every one of them', () => {
    const out = withAttachmentNotes({
      role: 'user',
      content: 'both of these',
      attachments: [image('the front'), image('the back')],
    });

    expect(out.content).toContain('the front');
    expect(out.content).toContain('the back');
  });
});

describe('what it leaves alone', () => {
  it('changes nothing about an ordinary turn', () => {
    const out = withAttachmentNotes({ role: 'user', content: 'how was work' });

    expect(out).toEqual({ role: 'user', content: 'how was work' });
  });

  it('says nothing about a file nobody can look at', () => {
    const out = withAttachmentNotes({
      role: 'user',
      content: 'the invoice',
      attachments: [
        {
          url: 'https://example.test/a.pdf',
          name: 'a.pdf',
          size: 900,
          isImage: false,
          isVideo: false,
        },
      ],
    });

    expect(out.content).toBe('the invoice');
  });

  it('handles video, which is also something she can be asked about', () => {
    expect(
      withAttachmentNotes({
        role: 'assistant',
        content: '',
        attachments: [
          {
            url: 'https://example.test/a.mp4',
            name: 'a.mp4',
            size: 900,
            isImage: false,
            isVideo: true,
            description: 'walking back from the studio',
          },
        ],
      }).content,
    ).toBe('(you sent a video: walking back from the studio)');
  });

  it('copes with the shapes a stored row arrives in', () => {
    for (const attachments of [undefined, null, []]) {
      expect(() =>
        withAttachmentNotes({ role: 'user', content: 'hi', attachments }),
      ).not.toThrow();
    }

    expect(
      withAttachmentNotes({ role: 'user', content: null, attachments: [] })
        .content,
    ).toBe('');
  });
});

describe('notes in a labelled transcript', () => {
  const photo = {
    url: 'https://example.test/a.png',
    name: 'a.png',
    size: 9,
    isImage: true,
    isVideo: false,
  };

  it('says what was sent, and leaves who to the label', () => {
    expect(
      withAttachmentNotes(
        {
          role: 'assistant',
          content: '',
          attachments: [{ ...photo, description: 'a selfie at my desk' }],
        },
        'transcript',
      ).content,
    ).toBe('(sent a photo: a selfie at my desk)');
    expect(
      withAttachmentNotes(
        { role: 'user', content: 'look', attachments: [photo] },
        'transcript',
      ).content,
    ).toBe('look (sent a photo)');
  });

  it("is still the companion's own voice by default", () => {
    expect(
      withAttachmentNotes({
        role: 'assistant',
        content: '',
        attachments: [{ ...photo, description: 'a selfie at my desk' }],
      }).content,
    ).toBe('(you sent a photo: a selfie at my desk)');
  });
});

describe('a link the companion sent', () => {
  const link = {
    kind: 'link' as const,
    url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    name: 'Lighthouse (Live)',
    size: 0,
    isImage: false,
    isVideo: false,
    title: 'Lighthouse (Live)',
    provider: 'youtube' as const,
    embedId: 'dQw4w9WgXcQ',
  };

  it('is in the transcript by its title, so the next turn can refer to it', () => {
    expect(
      withAttachmentNotes({
        role: 'assistant',
        content: 'this',
        attachments: [link],
      }).content,
    ).toBe('this (you sent a link: Lighthouse (Live))');
    expect(
      withAttachmentNotes({ role: 'user', content: '', attachments: [link] })
        .content,
    ).toBe('(they sent a link: Lighthouse (Live))');
  });

  it('falls back to the address when there is no title', () => {
    expect(
      withAttachmentNotes({
        role: 'assistant',
        content: '',
        attachments: [{ ...link, title: undefined }],
      }).content,
    ).toBe(`(you sent a link: ${link.url})`);
  });
});
