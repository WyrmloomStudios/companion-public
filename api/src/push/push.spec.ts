jest.mock('web-push', () => {
  const actual = jest.requireActual('web-push');
  return {
    __esModule: true,
    ...actual,
    default: { ...actual, sendNotification: jest.fn() },
  };
});

import webpush, { WebPushError } from 'web-push';
import { BadRequestException } from '@nestjs/common';
import { PresenceService } from './presence.service';
import {
  buildGroupPushPayload,
  buildPushPayload,
  MAX_BODY_CHARS,
} from './push.payload';
import { PushService, vapidFrom } from './push.service';
import { endpointFrom, subscriptionFrom } from './push.controller';

const send = webpush.sendNotification as jest.Mock;

describe('buildPushPayload', () => {
  const base = {
    companionId: 'c1',
    companionName: 'Ava',
    messages: ['hey', 'you up?'],
    photo: false,
    showPreviews: true,
  };

  it('shows her words under her name, and opens her chat', () => {
    expect(buildPushPayload(base)).toEqual({
      title: 'Ava',
      body: 'hey\nyou up?',
      url: '/chat/c1',
      tag: 'chat:c1',
    });
  });

  it('never puts a photograph on the lock screen, preview or not', () => {
    const shown = buildPushPayload({ ...base, photo: true });
    expect(shown.body).toBe('hey\nyou up?\n📷 Photo');
    expect(shown).not.toHaveProperty('image');

    expect(buildPushPayload({ ...base, messages: [], photo: true }).body).toBe(
      'Sent you a photo 📷',
    );
  });

  it('says a link went with it, since the words may not', () => {
    expect(buildPushPayload({ ...base, link: true }).body).toBe(
      'hey\nyou up?\n🔗 Link',
    );
    expect(buildPushPayload({ ...base, messages: [], link: true }).body).toBe(
      'Sent you a link 🔗',
    );

    expect(buildPushPayload({ ...base, photo: true, link: true }).body).toBe(
      'hey\nyou up?\n📷 Photo',
    );
  });

  it('says only that something arrived when previews are off', () => {
    const hidden = { ...base, showPreviews: false };
    expect(buildPushPayload(hidden).body).toBe('2 new messages');
    expect(buildPushPayload({ ...hidden, messages: ['hi'] }).body).toBe(
      'New message',
    );
    expect(buildPushPayload({ ...hidden, photo: true }).body).toBe(
      'Sent you a photo',
    );
    expect(buildPushPayload({ ...hidden, link: true }).body).toBe(
      'Sent you a link',
    );
  });

  it('cuts a long burst on a word, without splitting an emoji', () => {
    const long = `${'word '.repeat(60)}😏😏😏`;
    const body = buildPushPayload({ ...base, messages: [long] }).body;
    expect(body.endsWith('…')).toBe(true);
    expect(Array.from(body).length).toBeLessThanOrEqual(MAX_BODY_CHARS + 1);
    expect(body).not.toMatch(/�/);

    const emoji = buildPushPayload({ ...base, messages: ['😏'.repeat(400)] });
    expect(emoji.body).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  });
});

describe('buildGroupPushPayload', () => {
  const base = {
    groupId: 'g1',
    title: 'Dawn & Sap',
    lines: [
      { name: 'Dawn', content: 'omg hi' },
      { name: 'Dawn', content: 'how was it' },
      { name: 'Sap', content: 'same question' },
    ],
    showPreviews: true,
  };

  it('puts the group over who said what, a line each, and opens the group', () => {
    expect(buildGroupPushPayload(base)).toEqual({
      title: 'Dawn & Sap',
      body: 'Dawn: omg hi how was it\nSap: same question',
      url: '/group/g1',
      tag: 'group:g1',
    });
  });

  it('says only how many when previews are off', () => {
    const payload = buildGroupPushPayload({ ...base, showPreviews: false });
    expect(payload.body).toBe('3 new messages');
    expect(JSON.stringify(payload)).not.toContain('omg');
    expect(
      buildGroupPushPayload({
        ...base,
        lines: [base.lines[0]],
        showPreviews: false,
      }).body,
    ).toBe('New message');
  });

  it('is never a chat notification, so neither replaces the other', () => {
    const group = buildGroupPushPayload(base);
    const chat = buildPushPayload({
      companionId: 'g1',
      companionName: 'Dawn',
      messages: ['hi'],
      photo: false,
      showPreviews: true,
    });
    expect(group.tag).not.toBe(chat.tag);
  });
});

describe('PresenceService', () => {
  it('keeps a group and a chat apart, even under the same id', () => {
    const presence = new PresenceService();
    presence.connectedToGroup('s1', 'u', 'x');
    expect(presence.isWatchingGroup('u', 'x')).toBe(true);
    expect(presence.isWatching('u', 'x')).toBe(false);
    expect(presence.isWatchingGroup('other', 'x')).toBe(false);

    presence.report('s1', false);
    expect(presence.isWatchingGroup('u', 'x')).toBe(false);
    presence.connectedToGroup('s2', 'u', 'x', false);
    expect(presence.isWatchingGroup('u', 'x')).toBe(false);
    presence.report('s2', true);
    expect(presence.isWatchingGroup('u', 'x')).toBe(true);
    presence.disconnected('s2');
    expect(presence.isWatchingGroup('u', 'x')).toBe(false);
  });

  it('counts a page as looking until it says otherwise', () => {
    const presence = new PresenceService();
    presence.connected('s1', 'u', 'c');
    expect(presence.isWatching('u', 'c')).toBe(true);

    presence.report('s1', false);
    expect(presence.isWatching('u', 'c')).toBe(false);
  });

  it('is per conversation, and any visible tab is enough', () => {
    const presence = new PresenceService();
    presence.connected('s1', 'u', 'c', false);
    presence.connected('s2', 'u', 'other');
    expect(presence.isWatching('u', 'c')).toBe(false);

    presence.connected('s3', 'u', 'c');
    expect(presence.isWatching('u', 'c')).toBe(true);
    presence.disconnected('s3');
    expect(presence.isWatching('u', 'c')).toBe(false);
  });

  it('keeps a report that arrives before the socket is registered', () => {
    const presence = new PresenceService();
    presence.report('s1', false);
    presence.connected('s1', 'u', 'c', true);
    expect(presence.isWatching('u', 'c')).toBe(false);
  });

  it('forgets an early report from a socket that never registered', () => {
    const presence = new PresenceService();
    presence.report('s1', false);
    presence.disconnected('s1');
    presence.connected('s1', 'u', 'c');
    expect(presence.isWatching('u', 'c')).toBe(true);
  });
});

describe('vapidFrom', () => {
  const keys = webpush.generateVAPIDKeys();

  it('is off when nothing is set', () => {
    expect(vapidFrom(undefined, '', '  ')).toBeNull();
  });

  it('refuses half a configuration', () => {
    expect(() => vapidFrom(keys.publicKey, undefined, undefined)).toThrow(
      /half configured/,
    );
  });

  it('rejects a malformed key at startup', () => {
    expect(() =>
      vapidFrom('not-a-key', keys.privateKey, 'mailto:a@example.com'),
    ).toThrow();
  });

  it('accepts a real pair', () => {
    expect(
      vapidFrom(keys.publicKey, keys.privateKey, 'mailto:a@example.com'),
    ).toEqual({
      publicKey: keys.publicKey,
      privateKey: keys.privateKey,
      subject: 'mailto:a@example.com',
    });
  });
});

describe('subscription validation', () => {
  const valid = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
    keys: { p256dh: 'p', auth: 'a' },
  };

  it('accepts what a browser sends', () => {
    expect(subscriptionFrom(valid)).toEqual(valid);
  });

  it.each([
    ['no endpoint', { ...valid, endpoint: undefined }],
    ['plain http', { ...valid, endpoint: 'http://example.com/push' }],
    ['not a url', { ...valid, endpoint: 'nope' }],
    ['no keys', { endpoint: valid.endpoint }],
    ['an empty key', { ...valid, keys: { p256dh: '', auth: 'a' } }],
    ['a huge key', { ...valid, keys: { p256dh: 'x'.repeat(300), auth: 'a' } }],
  ])('rejects %s', (_label, body) => {
    expect(() => subscriptionFrom(body)).toThrow(BadRequestException);
  });

  it('rejects rather than truncates an overlong endpoint', () => {
    expect(() =>
      endpointFrom(`https://example.com/${'a'.repeat(3000)}`),
    ).toThrow(BadRequestException);
  });
});

describe('PushService.notifyAway', () => {
  const keys = webpush.generateVAPIDKeys();
  const subscriptions = [
    {
      id: 's1',
      endpoint: 'https://push/1',
      p256dh: 'p',
      auth: 'a',
      showPreviews: true,
    },
    {
      id: 's2',
      endpoint: 'https://push/2',
      p256dh: 'p',
      auth: 'a',
      showPreviews: false,
    },
  ];

  function fixture(opts: { configured?: boolean; watching?: boolean } = {}) {
    const results = [
      subscriptions,
      [{ name: 'Ava', imageUrl: 'companions/ava.jpg' }],
    ];
    const query = () => {
      const rows = results.shift() ?? [];
      const chain: any = {
        from: () => chain,
        where: () => chain,
        limit: () => chain,
        then: (resolve: (v: unknown) => void, reject: (e: unknown) => void) =>
          Promise.resolve(rows).then(resolve, reject),
      };
      return chain;
    };
    const deleted: unknown[] = [];
    const db = {
      select: jest.fn(query),
      delete: jest.fn(() => ({
        where: jest.fn(async (condition: unknown) => {
          deleted.push(condition);
        }),
      })),
    };
    const presence = new PresenceService();
    if (opts.watching) presence.connected('sock', 'u', 'c');
    const env: Record<string, string | undefined> =
      opts.configured === false
        ? {}
        : {
            VAPID_PUBLIC_KEY: keys.publicKey,
            VAPID_PRIVATE_KEY: keys.privateKey,
            VAPID_SUBJECT: 'mailto:a@example.com',
          };
    const service = new PushService(db as any, presence, {
      get: (key: string) => env[key],
    } as any);
    return { service, db, deleted, presence };
  }

  beforeEach(() => send.mockReset().mockResolvedValue({ statusCode: 201 }));

  it('sends one notification per device, each with its own preview setting', async () => {
    const f = fixture();
    await f.service.notifyAway('u', 'c', { messages: ['hey'], photo: false });

    expect(send).toHaveBeenCalledTimes(2);
    const bodies = send.mock.calls.map((call) => JSON.parse(call[1]).body);
    expect(bodies).toEqual(['hey', 'New message']);
    expect(send.mock.calls[0][2]).toEqual(
      expect.objectContaining({ urgency: 'high', TTL: expect.any(Number) }),
    );
  });

  it('stays quiet while the conversation is on screen', async () => {
    const f = fixture({ watching: true });
    await f.service.notifyAway('u', 'c', { messages: ['hey'], photo: false });
    expect(send).not.toHaveBeenCalled();
    expect(f.db.select).not.toHaveBeenCalled();
  });

  it('does nothing at all when push is not configured', async () => {
    const f = fixture({ configured: false });
    expect(f.service.available).toBe(false);
    expect(f.service.publicKey()).toBeNull();
    await f.service.notifyAway('u', 'c', { messages: ['hey'], photo: false });
    expect(f.db.select).not.toHaveBeenCalled();
  });

  it('forgets a device the push service says is gone, and keeps the rest', async () => {
    const f = fixture();
    send
      .mockRejectedValueOnce(
        new WebPushError('Gone', 410, {}, '', 'https://push/1'),
      )
      .mockRejectedValueOnce(new Error('timeout'));
    await f.service.notifyAway('u', 'c', { messages: ['hey'], photo: false });

    expect(f.deleted).toHaveLength(1);
  });

  it('never throws into the turn that called it', async () => {
    const f = fixture();
    f.db.select.mockImplementation(() => {
      throw new Error('database down');
    });
    await expect(
      f.service.notifyAway('u', 'c', { messages: ['hey'], photo: false }),
    ).resolves.toBeUndefined();
  });

  describe('notifyGroup', () => {
    const turn = {
      title: 'Dawn & Sap',
      icon: 'https://cdn/dawn.png',
      lines: [{ name: 'Dawn', content: 'hey' }],
    };

    it('sends the turn to every device, each with its own preview setting', async () => {
      const f = fixture();
      await f.service.notifyGroup('u', 'g', turn);

      expect(send).toHaveBeenCalledTimes(2);
      const payloads = send.mock.calls.map((call) => JSON.parse(call[1]));
      expect(payloads.map((p) => p.body)).toEqual(['Dawn: hey', 'New message']);
      expect(payloads[0]).toEqual(
        expect.objectContaining({
          title: 'Dawn & Sap',
          url: '/group/g',
          icon: 'https://cdn/dawn.png',
        }),
      );
    });

    it('stays quiet while the group is on screen, and only then', async () => {
      const watching = fixture();
      watching.presence.connectedToGroup('sock', 'u', 'g');
      await watching.service.notifyGroup('u', 'g', turn);
      expect(send).not.toHaveBeenCalled();
      expect(watching.db.select).not.toHaveBeenCalled();

      const elsewhere = fixture({ watching: true });
      await elsewhere.service.notifyGroup('u', 'g', turn);
      expect(send).toHaveBeenCalledTimes(2);
    });

    it('says nothing for a turn where nobody spoke, or with push off', async () => {
      const f = fixture();
      await f.service.notifyGroup('u', 'g', { ...turn, lines: [] });
      const off = fixture({ configured: false });
      await off.service.notifyGroup('u', 'g', turn);
      expect(f.db.select).not.toHaveBeenCalled();
      expect(off.db.select).not.toHaveBeenCalled();
    });

    it('never throws into the turn that called it', async () => {
      const f = fixture();
      f.db.select.mockImplementation(() => {
        throw new Error('database down');
      });
      await expect(
        f.service.notifyGroup('u', 'g', turn),
      ).resolves.toBeUndefined();
    });
  });
});
