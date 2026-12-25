import test from 'node:test';
import assert from 'node:assert/strict';
import { isUnreachable, pickRelay } from '../relay.js';

test("the Mac's copy is used only when newer than the last check and still fresh", () => {
  const now = new Date('2026-12-25T12:00:00Z');
  const relay = { moodle: { at: '2026-12-25T10:00:00.000Z', ics: 'x' }, shnaton: { at: '2026-12-23T11:00:00.000Z' } };
  assert.equal(pickRelay(relay, 'moodle', '2026-12-24T14:00:00.000Z', now)?.ics, 'x');
  assert.equal(pickRelay(relay, 'moodle', undefined, now)?.ics, 'x'); // never checked before
  assert.equal(pickRelay(relay, 'moodle', '2026-12-25T10:00:00.000Z', now), null); // already used
  assert.equal(pickRelay(relay, 'moodle', '2026-12-24T14:00:00Z', new Date('2026-12-27T12:00:00Z')), null); // too old
  assert.ok(pickRelay(relay, 'shnaton', '2026-12-22T14:00:00Z', now)); // the Shnaton changes slowly: 50 hours
  assert.equal(pickRelay(null, 'moodle', undefined, now), null);
  assert.equal(pickRelay({ moodle: { ics: 'x' } }, 'moodle', undefined, now), null);
});

test('only a missing connection asks for a copy, not an expired link', () => {
  assert.ok(isUnreachable(new TypeError('fetch failed')));
  assert.ok(isUnreachable(new Error('Moodle 503')));
  assert.ok(isUnreachable(new SyntaxError("Unexpected token '<'")));
  assert.ok(!isUnreachable(new Error('Moodle 403')));
  assert.ok(!isUnreachable(new Error('Moodle export is empty (link expired?)')));
});
