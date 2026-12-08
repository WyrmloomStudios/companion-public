import { toAttachment, toIncomingMessage } from './message-payload';

describe('toAttachment', () => {
  const valid = {
    url: 'https://cdn.example.com/a.png',
    name: 'a.png',
    size: 1024,
    isImage: true,
    isVideo: false,
  };

  it('accepts what the app itself uploads', () => {
    expect(toAttachment(valid)).toEqual(valid);
  });

  it('rejects a javascript: url', () => {
    expect(toAttachment({ ...valid, url: 'javascript:alert(1)' })).toBeNull();
  });

  it('rejects a data: url', () => {
    expect(
      toAttachment({ ...valid, url: 'data:text/html;base64,PHNjcmlwdD4=' }),
    ).toBeNull();
  });

  it('rejects a file: url', () => {
    expect(toAttachment({ ...valid, url: 'file:///etc/passwd' })).toBeNull();
  });

  it('rejects an attachment with no url or no name', () => {
    expect(toAttachment({ ...valid, url: undefined })).toBeNull();
    expect(toAttachment({ ...valid, name: '' })).toBeNull();
  });

  it('does not trust a client-declared size', () => {
    expect(toAttachment({ ...valid, size: -5 })?.size).toBe(0);
    expect(toAttachment({ ...valid, size: 'huge' })?.size).toBe(0);
    expect(toAttachment({ ...valid, size: 1e18 })?.size).toBeLessThanOrEqual(
      512 * 1024 * 1024,
    );
  });

  it('does not treat a truthy value as a flag', () => {
    expect(toAttachment({ ...valid, isImage: 'yes' })?.isImage).toBe(false);
  });

  it('rejects an attachment that is not an object at all', () => {
    expect(toAttachment('a.png')).toBeNull();
    expect(toAttachment(null)).toBeNull();
  });
});

describe('toIncomingMessage', () => {
  it('accepts an ordinary message', () => {
    expect(toIncomingMessage({ content: 'hey' })).toEqual({
      content: 'hey',
      attachments: [],
    });
  });

  it('rejects a payload that is not an object', () => {
    expect(toIncomingMessage('hey')).toBeNull();
    expect(toIncomingMessage(undefined)).toBeNull();
  });

  it('drops one bad attachment without dropping the message', () => {
    const result = toIncomingMessage({
      content: 'look at these',
      attachments: [
        {
          url: 'https://ok/1.png',
          name: '1.png',
          size: 1,
          isImage: true,
          isVideo: false,
        },
        {
          url: 'javascript:alert(1)',
          name: 'bad',
          size: 1,
          isImage: true,
          isVideo: false,
        },
        {
          url: 'https://ok/2.png',
          name: '2.png',
          size: 1,
          isImage: true,
          isVideo: false,
        },
      ],
    });

    expect(result?.attachments).toHaveLength(2);
    expect(result?.content).toBe('look at these');
  });

  it('caps how many attachments one message can carry', () => {
    const many = Array.from({ length: 500 }, (_unused, i) => ({
      url: `https://ok/${i}.png`,
      name: `${i}.png`,
      size: 1,
      isImage: true,
      isVideo: false,
    }));

    expect(
      toIncomingMessage({ content: '', attachments: many })?.attachments.length,
    ).toBeLessThanOrEqual(10);
  });

  it('ignores an attachments field that is not an array', () => {
    expect(
      toIncomingMessage({ content: 'hi', attachments: { url: 'x' } })
        ?.attachments,
    ).toEqual([]);
  });

  it('treats a non-string content as empty rather than coercing it', () => {
    expect(
      toIncomingMessage({ content: { toString: () => 'x' } })?.content,
    ).toBe('');
  });
});
