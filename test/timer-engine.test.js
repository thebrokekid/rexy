const test = require('node:test');
const assert = require('node:assert');
const TimerEngine = require('../src/main/core/timer-engine');

const MIN = 60_000;
const cfg = () => ({
  ambientIntervalMs: 5 * MIN,
  breakIntervalMs: 15 * MIN,
  breakDurationMs: 30_000,
  collisionGuardMs: 45_000,
});

/** Run the engine forward, collecting every event with the elapsed minute it fired at. */
function run(engine, minutes, stepMs = 1000) {
  const fired = [];
  for (let t = 0; t < minutes * MIN; t += stepMs) {
    for (const ev of engine.tick(stepMs)) {
      fired.push({ type: ev.type, at: Math.round((t + stepMs) / MIN * 100) / 100 });
    }
  }
  return fired;
}

test('ambient cues fire on the 5-minute beat', () => {
  const e = new TimerEngine(cfg());
  const ambient = run(e, 12).filter((x) => x.type === 'ambient-due');
  assert.deepEqual(ambient.map((x) => x.at), [5, 10]);
});

test('break fires at 15 minutes, and no ambient cue collides with it', () => {
  const e = new TimerEngine(cfg());
  const fired = run(e, 16);
  const breaks = fired.filter((x) => x.type === 'break-due');
  assert.deepEqual(breaks.map((x) => x.at), [15]);
  assert.ok(!fired.some((x) => x.type === 'ambient-due' && x.at === 15),
    'ambient must never fire in the same slot as a break');
});

test('completing a break resets the cycle, so every cycle is 5, 10, skip', () => {
  const e = new TimerEngine(cfg());
  const ambientAt = [];
  const breakAt = [];
  for (let i = 0; i < 50 * 60; i++) {
    for (const ev of e.tick(1000)) {
      if (ev.type === 'ambient-due') ambientAt.push(e.elapsedMs / MIN);
      if (ev.type === 'break-due') { breakAt.push(e.elapsedMs / MIN); e.startBreak(); }
    }
  }
  // Measured from the start of each cycle: cues at 5 and 10, break at 15, never a cue at 15.
  assert.deepEqual(ambientAt.slice(0, 6), [5, 10, 5, 10, 5, 10]);
  assert.deepEqual(breakAt.slice(0, 3), [15, 15, 15]);
});

test('a break in progress counts down and then completes', () => {
  const e = new TimerEngine(cfg());
  e.tick(15 * MIN);
  e.startBreak();
  assert.equal(e.phase, 'breaking');
  const events = e.tick(30_000);
  assert.ok(events.some((x) => x.type === 'break-complete'));
  assert.equal(e.phase, 'working');
  assert.equal(e.elapsedMs, 0);
});

test('no time accrues while inactive', () => {
  const e = new TimerEngine(cfg());
  e.setActive(false);
  assert.deepEqual(run(e, 30), []);
  assert.equal(e.elapsedMs, 0);
});

test('being idle longer than a break counts as having taken one', () => {
  const e = new TimerEngine(cfg());
  e.tick(14 * MIN);
  e.creditIdle(45_000);
  assert.equal(e.elapsedMs, 0, 'walking away for longer than a break should reset the cycle');
});

test('a short idle blip does not count as a break', () => {
  const e = new TimerEngine(cfg());
  e.tick(14 * MIN);
  e.creditIdle(5_000);
  assert.equal(e.elapsedMs, 14 * MIN);
});

test('ambient stays silent while a break is pending', () => {
  const e = new TimerEngine(cfg());
  e.tick(15 * MIN);            // break-due, now pending
  const later = run(e, 12);    // user ignores it for 12 more minutes
  assert.ok(!later.some((x) => x.type === 'ambient-due'),
    'a pending break must not be buried under blink cues');
});

test('the break is re-offered while it stays ignored', () => {
  const e = new TimerEngine({ ...cfg(), renagMs: 5 * MIN });
  e.tick(15 * MIN);
  const later = run(e, 11).filter((x) => x.type === 'break-due');
  assert.equal(later.length, 2, 'should nag again at +5 and +10 minutes');
});

test('snoozing pushes the break out and lets ambient resume', () => {
  const e = new TimerEngine(cfg());
  e.tick(15 * MIN);
  e.snooze(8 * MIN);
  assert.equal(e.phase, 'working');
  const fired = run(e, 9);
  assert.ok(fired.some((x) => x.type === 'ambient-due'), 'ambient resumes during a snooze');
  assert.ok(fired.some((x) => x.type === 'break-due'), 'break returns when the snooze expires');
});

test('changing the break interval re-aims the current cycle immediately', () => {
  const e = new TimerEngine(cfg());
  e.tick(8 * MIN);
  e.configure({ breakIntervalMs: 10 * MIN });
  assert.equal(e.breakDueAtMs, 10 * MIN, 'a shorter interval should apply to the cycle in flight');
  const fired = run(e, 3).filter((x) => x.type === 'break-due');
  assert.equal(fired.length, 1);
});
