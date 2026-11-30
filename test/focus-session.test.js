const test = require('node:test');
const assert = require('node:assert');
const { FocusSession, MIN_MS, MAX_MS } = require('../src/main/core/focus-session');

test('durations are clamped to the 15 minute - 6 hour range', () => {
  const f = new FocusSession();
  assert.equal(f.start(60_000), MIN_MS, 'anything under 15 minutes becomes 15');
  assert.equal(f.start(99 * 60 * 60_000), MAX_MS, 'anything over 6 hours becomes 6');
  assert.equal(f.start(50 * 60_000), 50 * 60_000);
});

test('the timer counts down and reports when it is done', () => {
  const f = new FocusSession();
  f.start(MIN_MS);
  assert.equal(f.tick(60_000).remainingMs, 14 * 60_000);
  assert.equal(f.tick(60_000).done, false);
  const end = f.tick(MIN_MS);
  assert.equal(end.done, true);
  assert.equal(f.active, false);
});

test('a paused session holds its place', () => {
  const f = new FocusSession();
  f.start(MIN_MS);
  f.paused = true;
  assert.equal(f.tick(60_000), null);
  assert.equal(f.remainingMs, MIN_MS);
});

test('progress runs 0 to 1', () => {
  const f = new FocusSession();
  f.start(60 * 60_000);
  f.tick(15 * 60_000);
  assert.equal(Math.round(f.progress * 100), 25);
});

test('stopping early reports how long was actually focused', () => {
  const f = new FocusSession();
  f.start(60 * 60_000);
  f.tick(20 * 60_000);
  assert.equal(f.stop(), 20 * 60_000);
  assert.equal(f.active, false);
});

test('a session can be extended without exceeding the ceiling', () => {
  const f = new FocusSession();
  f.start(MIN_MS);
  f.extend(10 * 60_000);
  assert.equal(f.remainingMs, 25 * 60_000);
  f.extend(MAX_MS);
  assert.equal(f.remainingMs, MAX_MS);
});
