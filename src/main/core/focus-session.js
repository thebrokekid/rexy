'use strict';

/** A running focus block: 15 minutes to 6 hours, counting down. */
const MIN_MS = 15 * 60_000;
const MAX_MS = 6 * 60 * 60_000;

class FocusSession {
  constructor() {
    this.active = false;
    this.totalMs = 0;
    this.remainingMs = 0;
    this.paused = false;
  }

  start(durationMs) {
    this.totalMs = Math.min(MAX_MS, Math.max(MIN_MS, Math.round(durationMs)));
    this.remainingMs = this.totalMs;
    this.active = true;
    this.paused = false;
    return this.totalMs;
  }

  tick(dtMs) {
    if (!this.active || this.paused) return null;
    this.remainingMs -= dtMs;
    if (this.remainingMs <= 0) {
      const total = this.totalMs;
      this.stop();
      return { done: true, totalMs: total };
    }
    return { done: false, remainingMs: this.remainingMs };
  }

  extend(ms) {
    if (!this.active) return;
    this.remainingMs = Math.min(MAX_MS, this.remainingMs + ms);
    this.totalMs = Math.max(this.totalMs, this.remainingMs);
  }

  stop() {
    const elapsedMs = this.totalMs - Math.max(0, this.remainingMs);
    this.active = false;
    this.paused = false;
    this.remainingMs = 0;
    this.totalMs = 0;
    return elapsedMs;
  }

  get progress() {
    return this.totalMs ? 1 - this.remainingMs / this.totalMs : 0;
  }
}

module.exports = { FocusSession, MIN_MS, MAX_MS };
