'use strict';

/**
 * Decides when what the camera sees is worth interrupting someone for. Pure
 * logic: numbers in, alerts out. Every rule here leans towards silence, because
 * one wrong alert costs more trust than ten missed ones.
 *
 * Sample: { t, face: {size, pitch, yaw, blink} | null, shoulders: {y, width} | null }
 *   t in ms; angles in degrees, pitch positive = chin down; blink 0..1 (1 = shut).
 */
const RULES = {
  leanRatio: 1.20, leanMs: 10_000,
  pitchDown: 15, jawMs: 15_000,
  shoulderDrop: 0.18, shouldersMs: 20_000,
  blinkGapMs: 12_000, blinkMinPerMin: 8, blinkWindowMs: 60_000,
  maxYaw: 25,
  badFraction: 0.9,        // of the window must be bad
  maxGapMs: 1_000,         // a hole in the data restarts the clock
  minBlinkFps: 17,         // analysed at 20; a little slack for jitter
  trustBlinks: 3,          // must have seen this many before judging their absence
  cooldownMs: 120_000,
  sameKindMs: 300_000,
  calibrateMs: 10_000, calibrateMin: 60,
};

const median = (a) => { const s = [...a].sort((p, q) => p - q); return s[s.length >> 1]; };
const spread = (a) => { const s = [...a].sort((p, q) => p - q); return s[Math.floor(s.length * 0.9)] - s[Math.floor(s.length * 0.1)]; };

class Sustained {
  constructor(ms) { this.ms = ms; this.reset(); }
  reset() { this.items = []; }
  /** bad: true | false | null (cannot judge). True once bad for the whole window. */
  push(t, bad) {
    const last = this.items[this.items.length - 1];
    if (bad === null) { if (last && t - last.t > RULES.maxGapMs) this.reset(); return false; }
    if (last && t - last.t > RULES.maxGapMs) this.reset();
    this.items.push({ t, bad });
    // Keep exactly one sample older than the window, so coverage is provable.
    while (this.items.length > 1 && this.items[1].t <= t - this.ms) this.items.shift();
    if (t - this.items[0].t < this.ms) return false;
    return bad && this.items.filter((i) => i.bad).length / this.items.length >= RULES.badFraction;
  }
}

class EyeMonitor {
  constructor(baseline = null) {
    this.enabled = { lean: true, jaw: true, shoulders: true, blink: true };
    this.baseline = baseline;
    this.lastAlert = -Infinity;
    this.lastKind = {};
    this.calib = null;
    this.restart();
  }

  /** Camera lost or paused: forget everything in flight. */
  restart() {
    this.lean = new Sustained(RULES.leanMs);
    this.jaw = new Sustained(RULES.jawMs);
    this.shoulders = new Sustained(RULES.shouldersMs);
    this.resetBlink();
    this.seen = 0;
  }

  resetBlink() {
    this.blinkStart = null; this.lastFace = null; this.closedAt = null;
    this.blinks = []; this.times = []; this.scores = []; this.lastBlink = null;
  }

  setEnabled(e) { this.enabled = { ...this.enabled, ...e }; }
  noteCue(t) { this.lastAlert = t; }

  startCalibration(t) { this.calib = { t, faces: [], shoulders: [] }; }

  /** Returns null while running, else { ok, baseline?, reason? }. */
  calibrate(s) {
    const c = this.calib;
    if (s.face) c.faces.push(s.face);
    if (s.shoulders) c.shoulders.push(s.shoulders);
    if (s.t - c.t < RULES.calibrateMs) return null;
    this.calib = null;
    if (c.faces.length < RULES.calibrateMin) return { ok: false, reason: 'I could not see your face clearly.' };
    const size = median(c.faces.map((f) => f.size));
    const pitch = median(c.faces.map((f) => f.pitch));
    if (Math.abs(median(c.faces.map((f) => f.yaw))) > RULES.maxYaw) return { ok: false, reason: 'Please face the camera.' };
    if (spread(c.faces.map((f) => f.size)) / size > 0.12 || spread(c.faces.map((f) => f.pitch)) > 12) {
      return { ok: false, reason: 'You moved too much. Sit still and try again.' };
    }
    const b = { size, pitch, shoulderY: 0, shoulderW: 0 };
    if (c.shoulders.length >= 10) {
      b.shoulderW = median(c.shoulders.map((x) => x.width));
      b.shoulderY = median(c.shoulders.map((x) => x.y));
    }
    this.baseline = b;
    this.restart();
    return { ok: true, baseline: b };
  }

  blinkCheck(s) {
    const f = s.face;
    // Looking down or sideways hides the lids, so it cannot be judged.
    const tilt = this.baseline ? Math.abs(f.pitch - this.baseline.pitch) : 0;
    if (Math.abs(f.yaw) > RULES.maxYaw || tilt > RULES.pitchDown) { this.resetBlink(); return false; }
    if (this.lastFace !== null && s.t - this.lastFace > 500) this.resetBlink();
    this.lastFace = s.t;
    if (this.blinkStart === null) this.blinkStart = s.t;
    this.times.push(s.t);
    while (this.times[0] < s.t - 5000) this.times.shift();
    this.scores.push(f.blink);
    if (this.scores.length > 600) this.scores.shift();
    if (this.scores.length % 30 === 1 || this.open === undefined) {
      this.open = [...this.scores].sort((a, b) => a - b)[Math.floor(this.scores.length * 0.3)];
    }
    const shut = this.open + 0.25, reopened = this.open + 0.12;
    if (this.closedAt === null && f.blink > shut) this.closedAt = s.t;
    else if (this.closedAt !== null && f.blink < reopened) {
      if (s.t - this.closedAt <= 1500) this.seen++;
      this.blinks.push(s.t); // long closures rest the eyes too
      this.lastBlink = s.t;
      this.closedAt = null;
    }
    while (this.blinks.length && this.blinks[0] < s.t - RULES.blinkWindowMs) this.blinks.shift();
    const span = this.times[this.times.length - 1] - this.times[0];
    const fps = span > 4000 ? (this.times.length - 1) * 1000 / span : 0;
    if (fps < RULES.minBlinkFps || this.seen < RULES.trustBlinks || this.closedAt !== null) return false;
    if (s.t - (this.lastBlink === null ? this.blinkStart : this.lastBlink) >= RULES.blinkGapMs) return true;
    return s.t - this.blinkStart >= RULES.blinkWindowMs && this.blinks.length < RULES.blinkMinPerMin;
  }

  /** Feed one sample. Returns an alert kind or null. */
  push(s) {
    const f = s.face, b = this.baseline, usable = f && Math.abs(f.yaw) <= RULES.maxYaw;
    const hits = [];
    const ratio = b && usable ? f.size / b.size : null;
    if (this.lean.push(s.t, ratio === null ? null : ratio >= RULES.leanRatio)) hits.push('lean');
    if (this.jaw.push(s.t, b && usable ? f.pitch - b.pitch >= RULES.pitchDown : null)) hits.push('jaw');
    if (s.shoulders !== undefined) {
      const ok = ratio !== null && ratio > 0.85 && ratio < RULES.leanRatio && s.shoulders && b.shoulderW > 0
        && Math.abs(s.shoulders.width / b.shoulderW - 1) < 0.2;
      if (this.shoulders.push(s.t, ok ? (s.shoulders.y - b.shoulderY) / b.shoulderW >= RULES.shoulderDrop : null)) hits.push('shoulders');
    }
    if (f && this.blinkCheck(s)) hits.push('blink');
    if (s.t - this.lastAlert < RULES.cooldownMs) return null;
    const kind = hits.find((k) => this.enabled[k] && s.t - (this.lastKind[k] ?? -Infinity) >= RULES.sameKindMs);
    return kind || null;
  }

  /** Call only when the alert was actually shown. */
  shown(kind, t) {
    this.lastAlert = t; this.lastKind[kind] = t;
    if (this[kind] instanceof Sustained) this[kind].reset(); else this.resetBlink();
  }
}

const EYE_CUES = {
  lean: { pose: 'lean-back', text: 'Scoot back, I can smell your lunch.' },
  jaw: { pose: 'chin', text: 'Chin up!' },
  shoulders: { pose: 'shoulders', text: 'Shoulders back. Roll them twice.' },
  blink: { pose: 'blink', text: 'Blink! Three big slow ones.' },
};

module.exports = { EyeMonitor, EYE_CUES, RULES };
