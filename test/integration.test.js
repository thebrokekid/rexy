const test = require('node:test');
const assert = require('node:assert');

const TimerEngine = require('../src/main/core/timer-engine');
const { StrikeTracker, decideNudge, LEVEL } = require('../src/main/core/escalation');
const { CueDeck } = require('../src/main/core/cues');
const { DEFAULT_SETTINGS, toEngineConfig } = require('../src/main/core/settings');

const MIN = 60_000;

/**
 * Drives the same pieces main.js wires together, over a simulated workday.
 * The unit tests cover each part alone; this covers them as one system -- which
 * is where the real behaviour (escalation, resets, refusals) actually lives.
 */
function simulate({ minutes, respond, presence = () => 'free', focusActive = () => false,
                    settings = DEFAULT_SETTINGS }) {
  const engine = new TimerEngine(toEngineConfig(settings));
  const strikes = new StrikeTracker();
  const deck = new CueDeck(settings.cueMode);
  const log = [];
  let nudgeOpen = null;
  let nudgeAgeMs = 0;

  for (let t = 1000; t <= minutes * MIN; t += 1000) {
    // A nudge on screen times out after 20s, exactly like the real toast.
    if (nudgeOpen) {
      nudgeAgeMs += 1000;
      if (nudgeAgeMs >= 20_000) {
        strikes.record('ignored');
        log.push({ at: t / MIN, type: 'ignored', strikes: strikes.strikes });
        nudgeOpen = null;
      }
    }

    for (const ev of engine.tick(1000)) {
      if (ev.type === 'ambient-due') {
        log.push({ at: t / MIN, type: 'cue', pose: deck.next().pose });
      }

      if (ev.type === 'break-due') {
        if (nudgeOpen) continue;
        const decision = decideNudge({
          strikes: strikes.strikes,
          focusActive: focusActive(t),
          presence: presence(t),
          config: { focusMaxLevel: settings.focusMaxLevel, firstLevel: settings.firstNudgeLevel },
        });
        log.push({ at: t / MIN, type: 'offer', level: decision.level, reason: decision.reason });

        if (decision.level === LEVEL.SILENT) continue;
        if (decision.level === LEVEL.TAKEOVER) { engine.startBreak(); continue; }

        const answer = respond(decision, t);
        if (answer === 'accept') { engine.startBreak(); }
        else if (answer === 'snooze') { strikes.record('snoozed'); engine.snooze(5 * MIN); }
        else if (answer === 'dismiss') { strikes.record('dismissed'); }
        else { nudgeOpen = decision; nudgeAgeMs = 0; }
      }

      if (ev.type === 'break-complete') {
        strikes.record('completed');
        log.push({ at: t / MIN, type: 'break-done', strikes: strikes.strikes });
      }
    }
  }
  return { log, strikes };
}

test('a cooperative hour: cues on the beat, breaks taken, never escalates', () => {
  const { log, strikes } = simulate({ minutes: 60, respond: () => 'accept' });
  const offers = log.filter((x) => x.type === 'offer');
  const dones = log.filter((x) => x.type === 'break-done');

  assert.ok(offers.length >= 3, 'roughly four breaks in an hour');
  assert.ok(offers.every((o) => o.level === LEVEL.TOAST),
    'taking your breaks must never escalate past the gentle toast');
  assert.equal(dones.length, offers.length, 'every accepted break completes');
  assert.equal(strikes.strikes, 0);
});

test('cues land only at 5 and 10 past each cycle, never on the break', () => {
  const { log } = simulate({ minutes: 60, respond: () => 'accept' });
  const cues = log.filter((x) => x.type === 'cue').map((x) => x.at);
  const breaks = log.filter((x) => x.type === 'offer').map((x) => x.at);
  for (const c of cues) {
    assert.ok(!breaks.some((b) => Math.abs(b - c) < 0.5),
      `a cue at ${c} min collided with a break`);
  }
});

test('ignoring twice climbs the ladder to a takeover, and completing it resets', () => {
  let ignoreCount = 0;
  const { log } = simulate({
    minutes: 75,
    // Ignore the first two offers outright, then behave.
    respond: () => (ignoreCount++ < 2 ? 'dismiss' : 'accept'),
  });
  const levels = log.filter((x) => x.type === 'offer').map((x) => x.level);
  assert.deepEqual(levels.slice(0, 3), [LEVEL.TOAST, LEVEL.BIG, LEVEL.TAKEOVER],
    'two dismissals should escalate toast -> big -> takeover');
  const afterReset = log.filter((x) => x.type === 'offer').slice(3);
  assert.ok(afterReset.every((o) => o.level === LEVEL.TOAST),
    'completing a break must drop you back to the gentle toast');
});

test('letting nudges time out while at the keyboard also escalates', () => {
  const { log } = simulate({ minutes: 75, respond: () => 'timeout' });
  const levels = log.filter((x) => x.type === 'offer').map((x) => x.level);
  assert.ok(levels.includes(LEVEL.BIG), 'silence should be treated as ignoring');
  assert.ok(levels.includes(LEVEL.TAKEOVER), 'and should eventually take the screen');
});

test('presenting is never interrupted, no matter how many strikes', () => {
  const { log } = simulate({
    minutes: 90,
    respond: () => 'dismiss',
    presence: () => 'presenting',
  });
  const offers = log.filter((x) => x.type === 'offer');
  assert.ok(offers.length > 0, 'breaks still come due while presenting');
  assert.ok(offers.every((o) => o.level === LEVEL.SILENT),
    'a screenshare must never be interrupted, however many strikes are owed');
});

test('a focus session is never taken over, but cues keep coming', () => {
  const { log } = simulate({
    minutes: 90,
    respond: () => 'dismiss',
    focusActive: () => true,
  });
  const offers = log.filter((x) => x.type === 'offer');
  assert.ok(offers.every((o) => o.level <= LEVEL.BIG),
    'focus must cap escalation below a full-screen takeover');
  assert.ok(log.some((x) => x.type === 'cue'),
    'blink and posture cues must keep running during focus');
});

test('an unreadable presence probe fails safe and stops short of a takeover', () => {
  const { log } = simulate({ minutes: 90, respond: () => 'dismiss', presence: () => 'unknown' });
  const offers = log.filter((x) => x.type === 'offer');
  assert.ok(offers.every((o) => o.level <= LEVEL.BIG));
});

test('snoozing buys real time, but cannot be used forever', () => {
  const { log } = simulate({ minutes: 90, respond: () => 'snooze' });
  const levels = log.filter((x) => x.type === 'offer').map((x) => x.level);

  // Two snoozes in a row are free, so the first three offers stay gentle.
  assert.deepEqual(levels.slice(0, 3), [LEVEL.TOAST, LEVEL.TOAST, LEVEL.TOAST]);

  // Burning the allowance repeatedly does eventually escalate -- otherwise
  // "5 more min" would be an infinite escape hatch and the app decorative.
  const firstTakeover = levels.indexOf(LEVEL.TAKEOVER);
  assert.ok(firstTakeover > 2,
    'snoozing must take meaningfully longer to reach a takeover than ignoring does');
});

test('a pushier first level reaches the takeover a whole break sooner', () => {
  const pushy = { ...DEFAULT_SETTINGS, firstNudgeLevel: LEVEL.BIG };
  const { log } = simulate({ minutes: 60, respond: () => 'dismiss', settings: pushy });
  const levels = log.filter((x) => x.type === 'offer').map((x) => x.level);
  assert.deepEqual(levels.slice(0, 2), [LEVEL.BIG, LEVEL.TAKEOVER]);
});
