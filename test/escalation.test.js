const test = require('node:test');
const assert = require('node:assert');
const { StrikeTracker, decideNudge, LEVEL } = require('../src/main/core/escalation');

const at = (o = {}) => ({ strikes: 0, focusActive: false, presence: 'free', config: {}, ...o });

test('the ladder climbs one rung per strike and stops at takeover', () => {
  assert.equal(decideNudge(at({ strikes: 0 })).level, LEVEL.TOAST);
  assert.equal(decideNudge(at({ strikes: 1 })).level, LEVEL.BIG);
  assert.equal(decideNudge(at({ strikes: 2 })).level, LEVEL.TAKEOVER);
  assert.equal(decideNudge(at({ strikes: 9 })).level, LEVEL.TAKEOVER);
});

test('a focus session caps escalation below takeover', () => {
  const d = decideNudge(at({ strikes: 5, focusActive: true }));
  assert.equal(d.level, LEVEL.BIG);
  assert.match(d.reason, /focus/i);
});

test('never takes over the screen while presenting', () => {
  const d = decideNudge(at({ strikes: 5, presence: 'presenting' }));
  assert.equal(d.level, LEVEL.SILENT, 'presentation mode must produce nothing at all');
});

test('a fullscreen app or call caps escalation but still nudges', () => {
  assert.equal(decideNudge(at({ strikes: 5, presence: 'busy' })).level, LEVEL.BIG);
});

test('an unreadable presence state fails safe, never taking over', () => {
  assert.equal(decideNudge(at({ strikes: 5, presence: 'unknown' })).level, LEVEL.BIG);
});

test('completing a break wipes the slate', () => {
  const s = new StrikeTracker();
  s.record('ignored');
  s.record('ignored');
  assert.equal(s.strikes, 2);
  s.record('completed');
  assert.equal(s.strikes, 0);
});

test('ignoring and explicitly dismissing both count as a strike', () => {
  const a = new StrikeTracker();
  a.record('ignored');
  const b = new StrikeTracker();
  b.record('dismissed');
  assert.equal(a.strikes, 1);
  assert.equal(b.strikes, 1);
});

test('being away from the keyboard is never held against you', () => {
  const s = new StrikeTracker();
  s.record('away');
  s.record('away');
  assert.equal(s.strikes, 0);
});

test('two snoozes are free, the third is a strike', () => {
  const s = new StrikeTracker();
  s.record('snoozed');
  s.record('snoozed');
  assert.equal(s.strikes, 0, 'snoozing twice is allowed');
  s.record('snoozed');
  assert.equal(s.strikes, 1, 'snooze cannot be an infinite escape hatch');
});

test('a completed break also refills the snooze allowance', () => {
  const s = new StrikeTracker();
  s.record('snoozed');
  s.record('snoozed');
  s.record('completed');
  s.record('snoozed');
  assert.equal(s.strikes, 0);
});

test('firstNudgeLevel gives the very first nudge more teeth', () => {
  const cfg = { firstLevel: LEVEL.BIG };
  assert.equal(decideNudge(at({ strikes: 0, config: cfg })).level, LEVEL.BIG);
  assert.equal(decideNudge(at({ strikes: 1, config: cfg })).level, LEVEL.TAKEOVER);
});

test('raising the first level still cannot punch through a focus session', () => {
  const d = decideNudge(at({ strikes: 3, focusActive: true, config: { firstLevel: LEVEL.BIG } }));
  assert.equal(d.level, LEVEL.BIG);
});
