import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { acknowledgeMessage, adoptedBy, completedMessages, readReceipt, recoveredStatus, stillOnSent } from './pending.ts';

test('a reply settles its full intake without consuming the next unreceipted bubble', () => {
  const pending = [
    { id: 'a', seq: 10, delivered: true },
    { id: 'b', seq: 11, delivered: true },
    { id: 'c', seq: 13, delivered: true },
    { id: 'd', delivered: false },
  ];
  assert.deepEqual(completedMessages(pending, { throughSeq: 11 }).map((p) => p.id), ['a', 'b']);
  assert.deepEqual(completedMessages(pending, { clientMessageId: 'd' }).map((p) => p.id), ['d']);
});

test('late read receipts never acknowledge a different optimistic bubble', () => {
  const message = { id: 'new', delivered: false };
  assert.equal(acknowledgeMessage(message, { seq: 4 }), message);
  assert.deepEqual(acknowledgeMessage(message, { seq: 20, clientMessageId: 'new' }), {
    id: 'new', seq: 20, delivered: true,
  });
});

test('a rejection for a later message does not fail the current reply', () => {
  const pending = [{ id: 'a', seq: 10, delivered: true }, { id: 'b', delivered: false }];
  assert.deepEqual(completedMessages(pending, { clientMessageId: 'b' }), [pending[1]]);
  assert.deepEqual(completedMessages(pending, { clientMessageId: 'unknown' }), []);
});

test('receipts may arrive out of order and still map to their own bubbles', () => {
  const pending = [{ id: 'a', delivered: false }, { id: 'b', delivered: false }];
  const received = pending.map((p) => acknowledgeMessage(p, { seq: 11, clientMessageId: 'b' }))
    .map((p) => acknowledgeMessage(p, { seq: 10, clientMessageId: 'a' }));
  assert.deepEqual(completedMessages(received, { throughSeq: 11 }).map((p) => p.id), ['a', 'b']);
});

test('a message that failed before its receipt is recovered, not duplicated', () => {
  const local = [
    { id: 'a', from: 'user' as const, text: 'tonight?', status: 'failed' },
  ];

  assert.equal(
    adoptedBy(local, { seq: 11, role: 'user', content: 'tonight?' }),
    'a',
  );
});

test('a delivered message is left to the seq match', () => {

  const local = [
    { id: 'a', seq: 11, from: 'user' as const, text: 'tonight?', status: 'failed' },
  ];

  assert.equal(
    adoptedBy(local, { seq: 11, role: 'user', content: 'tonight?' }),
    null,
  );
});

test('a live bubble is never adopted', () => {
  const local = [
    { id: 'a', from: 'user' as const, text: 'tonight?', status: 'sending' },
  ];

  assert.equal(
    adoptedBy(local, { seq: 11, role: 'user', content: 'tonight?' }),
    null,
  );
});

test('two of her identical messages stay two messages', () => {

  const local = [
    { id: 'a', from: 'companion' as const, text: 'yeah', status: 'sent' },
  ];

  assert.equal(adoptedBy(local, { seq: 11, role: 'assistant', content: 'yeah' }), null);
});

test('a read receipt reads exactly the bubble it names, and never hers or a failed one', () => {
  const local = [
    { id: 'a', seq: 10, from: 'user' as const, status: 'sent' },
    { id: 'b', seq: 11, from: 'companion' as const, status: 'sent' },
    { id: 'c', seq: 12, from: 'user' as const, status: 'failed' },
    { id: 'd', from: 'user' as const, status: 'sending' },
  ];

  assert.deepEqual(readReceipt(local, 10).map((m) => m.status), ['read', 'sent', 'failed', 'sending']);
  assert.deepEqual(readReceipt(local, 11).map((m) => m.status), ['sent', 'sent', 'failed', 'sending']);
  assert.deepEqual(readReceipt(local, 12).map((m) => m.status), ['sent', 'sent', 'failed', 'sending']);

  assert.equal(readReceipt(readReceipt(local, 10), 10)[0].status, 'read');
});

test('a confirmed bubble never goes back from read, and takes the server\'s read', () => {
  assert.equal(recoveredStatus('read', null), 'read');
  assert.equal(recoveredStatus('sent', null), 'sent');
  assert.equal(recoveredStatus('sent', '2026-10-13T12:00:00Z'), 'read');
  assert.equal(recoveredStatus('failed', undefined), 'sent');
  assert.equal(recoveredStatus(undefined, undefined), 'sent');
});

test('a reconnect asks about the bubbles of theirs still on sent, by seq', () => {
  const local = [
    { id: 'a', seq: 10, from: 'user', status: 'sent' },
    { id: 'b', seq: 11, from: 'companion', status: 'sent' },
    { id: 'c', seq: 12, from: 'user', status: 'read' },
    { id: 'd', from: 'user', status: 'sending' },
    { id: 'e', seq: 14, from: 'user', status: 'sending' },
    { id: 'f', seq: 15, from: 'user', status: 'failed' },
  ];
  assert.deepEqual(stillOnSent(local), [10, 14]);
});
