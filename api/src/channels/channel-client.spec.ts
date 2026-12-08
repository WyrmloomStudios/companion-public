import { ChannelClient, Outbound } from './channel-client';

function fakes() {
  const sent: string[] = [];
  const mirrored: string[] = [];
  const out: Outbound = {
    text: async (text) => {
      sent.push(`text:${text}`);
    },
    photo: async (url, caption) => {
      sent.push(`photo:${url}|${caption}`);
    },
    typing: async () => {
      sent.push('typing');
    },
  };
  const trouble: string[] = [];
  const client = new ChannelClient(
    'telegram:1',
    out,
    (why) => trouble.push(why),
    (event) => mirrored.push(event),
  );
  return { sent, mirrored, trouble, client };
}

describe('a chat on another platform as the turn sees it', () => {
  it('is always connected and has the id the session tracks', () => {
    const { client } = fakes();
    expect(client.connected).toBe(true);
    expect(client.id).toBe('telegram:1');
  });

  it('turns the events of a turn into sends, in order, and finishes at the end', async () => {
    const { sent, mirrored, client } = fakes();
    client.begin();
    client.emit('message:receipt', { seq: 1, state: 'sent' });
    client.emit('response:start', {});
    client.emit('companion:activity', { state: 'composing' });
    client.emit('response:chunk', { content: 'hey', seq: 2 });
    client.emit('companion:activity', { state: 'searching' });
    client.emit('response:chunk', {
      content: 'look',
      seq: 3,
      attachments: [
        {
          url: 'https://cdn/x.jpg',
          name: 'x.jpg',
          size: 1,
          isImage: true,
          isVideo: false,
        },
      ],
    });
    client.emit('response:chunk', {
      content: 'this one https://youtu.be/abc',
      seq: 4,
      attachments: [
        {
          url: 'https://youtu.be/abc',
          name: 'a song',
          size: 0,
          isImage: false,
          isVideo: false,
        },
      ],
    });
    client.emit('response:chunk', {
      content: 'and this',
      seq: 5,
      attachments: [
        {
          url: 'https://open.spotify.com/track/1',
          name: 'another',
          size: 0,
          isImage: false,
          isVideo: false,
        },
      ],
    });
    client.emit('emotion:update', {});
    client.emit('response:end', { throughSeq: 1 });
    await client.finished();
    expect(sent).toEqual([
      'typing',
      'text:hey',
      'typing',
      'photo:https://cdn/x.jpg|look',

      'text:this one https://youtu.be/abc',
      'text:and this',
      'text:https://open.spotify.com/track/1',
    ]);

    expect(mirrored).toEqual([
      'message:receipt',
      'companion:activity',
      'response:chunk',
      'companion:activity',
      'response:chunk',
      'response:chunk',
      'response:chunk',
      'response:end',
    ]);
  });

  it('sends an error as its words and finishes', async () => {
    const { sent, client } = fakes();
    client.begin();
    client.emit('error', { message: 'Still catching up.' });
    await client.finished();
    expect(sent).toEqual(['text:Still catching up.']);
  });

  it('finishes on a silent end with nothing sent', async () => {
    const { sent, client } = fakes();
    client.begin();
    client.emit('response:end', { silent: true });
    await client.finished();
    expect(sent).toEqual([]);
  });

  it('is one client across turns: two begun, finished only when both end', async () => {
    const { client } = fakes();
    client.begin();
    client.begin();
    let done = false;
    const waiting = client.finished().then(() => {
      done = true;
    });
    client.emit('response:end', {});
    await Promise.resolve();
    expect(done).toBe(false);
    client.emit('response:end', {});
    await waiting;
    expect(done).toBe(true);

    await client.finished();
  });

  it('reports a failed send and carries on with the rest', async () => {
    const trouble: string[] = [];
    const out: Outbound = {
      text: async (text) => {
        if (text === 'bad') throw new Error('network');
      },
      photo: async () => undefined,
      typing: async () => undefined,
    };
    const flaky = new ChannelClient('telegram:2', out, (why) =>
      trouble.push(why),
    );
    flaky.begin();
    flaky.emit('response:chunk', { content: 'bad' });
    flaky.emit('response:chunk', { content: 'good' });
    flaky.emit('response:end', {});
    await flaky.finished();
    expect(trouble).toEqual(['Could not deliver to telegram:2: network']);
  });
});
