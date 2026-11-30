'use strict';

/**
 * The clock at the centre of EyePlus. Deliberately pure: no Electron, no I/O,
 * no wall-clock reads. It is driven entirely by tick(dtMs), which makes the
 * whole scheduling policy testable in milliseconds instead of real minutes.
 *
 * Cadence, with the defaults:
 *   elapsed 5:00  -> ambient cue (blink / posture)
 *   elapsed 10:00 -> ambient cue
 *   elapsed 15:00 -> break, and the ambient cue for that slot is suppressed
 * Completing a break resets elapsed to zero, so the pattern repeats per cycle.
 */

const DEFAULTS = {
  ambientIntervalMs: 5 * 60_000,
  breakIntervalMs: 15 * 60_000,
  breakDurationMs: 30_000,
  ambientVisibleMs: 6_000,
  renagMs: 5 * 60_000,
};

class TimerEngine {
  constructor(config = {}) {
    this.config = { ...DEFAULTS, ...config };
    this.active = true;
    this.reset();
  }

  /** Back to the top of a fresh work cycle. */
  reset() {
    this.phase = 'working'; // working | pending | breaking
    this.elapsedMs = 0;
    this.ambientSlot = 0;
    this.breakDueAtMs = this.config.breakIntervalMs;
    this.breakRemainingMs = 0;
    this.nextNagAtMs = null;
  }

  /** False while the user is idle, paused, or outside work hours. */
  setActive(value) {
    this.active = Boolean(value);
  }

  configure(patch) {
    this.config = { ...this.config, ...patch };
    // Re-aim the pending break at the new interval so a settings change takes
    // effect now rather than silently waiting out the current cycle.
    if (this.phase === 'working') {
      this.breakDueAtMs = Math.max(this.config.breakIntervalMs, this.elapsedMs);
    }
  }

  tick(dtMs) {
    const events = [];

    // A break in progress runs on its own clock and ignores idle entirely --
    // looking away from the screen IS the activity being timed.
    if (this.phase === 'breaking') {
      this.breakRemainingMs -= dtMs;
      if (this.breakRemainingMs <= 0) {
        this.breakRemainingMs = 0;
        events.push({ type: 'break-complete' });
        this.reset();
      } else {
        events.push({ type: 'break-progress', remainingMs: this.breakRemainingMs });
      }
      return events;
    }

    if (!this.active) return events;

    this.elapsedMs += dtMs;

    // A break already on the table: nag on a slower beat, and stay quiet
    // otherwise. Never bury a pending break under blink cues.
    if (this.phase === 'pending') {
      if (this.nextNagAtMs !== null && this.elapsedMs >= this.nextNagAtMs) {
        this.nextNagAtMs += this.config.renagMs;
        events.push({ type: 'break-due', overdueMs: this.elapsedMs - this.breakDueAtMs });
      }
      return events;
    }

    // Advance ambient slots first so they stay in step even across a tick that
    // also triggers a break -- otherwise a snooze would fire a burst of
    // catch-up cues the moment it ends.
    let fireAmbient = false;
    let slotAt = (this.ambientSlot + 1) * this.config.ambientIntervalMs;
    while (this.elapsedMs >= slotAt) {
      this.ambientSlot += 1;
      if (slotAt % this.config.breakIntervalMs !== 0) fireAmbient = true;
      slotAt = (this.ambientSlot + 1) * this.config.ambientIntervalMs;
    }

    if (this.elapsedMs >= this.breakDueAtMs) {
      this.phase = 'pending';
      this.nextNagAtMs = this.elapsedMs + this.config.renagMs;
      events.push({ type: 'break-due', overdueMs: 0 });
      return events; // the break outranks any cue that landed in the same tick
    }

    if (fireAmbient) events.push({ type: 'ambient-due' });
    return events;
  }

  startBreak() {
    this.phase = 'breaking';
    this.breakRemainingMs = this.config.breakDurationMs;
    this.nextNagAtMs = null;
  }

  /** Push the break out without taking it. */
  snooze(ms) {
    this.phase = 'working';
    this.breakDueAtMs = this.elapsedMs + ms;
    this.nextNagAtMs = null;
  }

  /** Abandon the break; the next one is a full interval away. */
  skipBreak() {
    this.reset();
  }

  /**
   * Time away from the keyboard. Anything longer than a break IS a break --
   * coming back from lunch must never land you in an angry takeover.
   */
  creditIdle(idleMs) {
    if (idleMs >= this.config.breakDurationMs) {
      this.reset();
      return true;
    }
    return false;
  }

  get msUntilBreak() {
    return Math.max(0, this.breakDueAtMs - this.elapsedMs);
  }

  getState() {
    return {
      phase: this.phase,
      elapsedMs: this.elapsedMs,
      msUntilBreak: this.msUntilBreak,
      breakRemainingMs: this.breakRemainingMs,
      active: this.active,
    };
  }
}

module.exports = TimerEngine;
