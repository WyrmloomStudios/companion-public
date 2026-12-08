import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { embedSrc, formatBytes, hostOf } from './media.ts';

const link = (over: Record<string, unknown>) => ({
  name: 'x',
  size: 0,
  isImage: false,
  isVideo: false,
  url: 'https://example.com/x',
  kind: 'link' as const,
  ...over,
});

test('a player is built from the provider and id only, never the url', () => {
  assert.equal(
    embedSrc(link({ provider: 'youtube', embedId: 'abc' })),
    'https://www.youtube-nocookie.com/embed/abc',
  );
  assert.match(embedSrc(link({ provider: 'soundcloud', embedId: 'https://soundcloud.com/a/b' }))!, /^https:\/\/w\.soundcloud\.com\/player\/\?url=/);
  assert.equal(embedSrc(link({ provider: 'spotify', embedId: 'track/1' })), 'https://open.spotify.com/embed/track/1');
  assert.equal(embedSrc(link({ provider: 'other', embedId: 'x' })), null);
  assert.equal(embedSrc(link({ provider: 'youtube' })), null);
  assert.equal(embedSrc({ ...link({}), kind: undefined, embedId: 'abc' }), null);
});

test('a card shows the host without www, and the url itself when it is not one', () => {
  assert.equal(hostOf('https://www.example.com/a?b'), 'example.com');
  assert.equal(hostOf('not a url'), 'not a url');
});

test('sizes read as people say them', () => {
  assert.equal(formatBytes(9), '9 B');
  assert.equal(formatBytes(2048), '2 KB');
  assert.equal(formatBytes(3 * 1024 * 1024), '3.0 MB');
});
