'use strict';

/** Every knob in the app, with the defaults we agreed on. */
const DEFAULT_SETTINGS = {
  // Ambient dino (blink + posture)
  ambientIntervalMin: 5,
  ambientVisibleSec: 6,
  cueMode: 'both',            // both | blink | posture
  peekEdge: 'bottom-right',   // bottom-right | bottom-left | top-right | top-left

  // The 15-minute look-away break
  breakIntervalMin: 15,
  breakDurationSec: 30,
  renagMin: 5,

  // How hard it pushes
  escalationEnabled: true,
  firstNudgeLevel: 1,         // 1 = corner toast, 2 = big centre dino
  focusMaxLevel: 2,           // never a takeover during focus
  takeoverAllDisplays: true,
  respectPresence: true,

  // Focus sessions
  focusDefaultMin: 50,
  focusDragonEdge: 'top',

  // Keyboard: Esc says you ignored it, Space says you accepted
  keyboardShortcuts: true,
  ackKey: 'Space',
  ignoreKey: 'Escape',

  // Master switch: off means nothing runs at all (handy on a second machine).
  rexyEnabled: true,
  offSince: 0,
  offReminderAt: 0,

  // Rexy's eye (camera). Off until asked for. Zero baseline = not calibrated.
  eyeEnabled: false,
  eyeLean: true,
  eyeJaw: true,
  eyeShoulders: true,
  eyeBlink: true,
  eyeBaseSize: 0,
  eyeBasePitch: 0,
  eyeBaseShoulderY: 0,
  eyeBaseShoulderW: 0,

  // Housekeeping
  idleThresholdSec: 60,
  workHoursEnabled: false,
  workStart: '09:00',
  workEnd: '18:00',
  soundEnabled: false,
  volume: 0.4,
  startWithWindows: true,
  dinoName: 'Rexy',
};

const LIMITS = {
  ambientIntervalMin: [1, 60],
  ambientVisibleSec: [3, 30],
  breakIntervalMin: [5, 120],
  breakDurationSec: [10, 300],
  renagMin: [1, 30],
  focusDefaultMin: [15, 360],
  idleThresholdSec: [15, 600],
  firstNudgeLevel: [1, 2],
  focusMaxLevel: [0, 3],
  volume: [0, 1],
  eyeBaseSize: [0, 2000],
  offSince: [0, 1e14],
  offReminderAt: [0, 1e14],
  eyeBasePitch: [-90, 90],
  eyeBaseShoulderY: [0, 2000],
  eyeBaseShoulderW: [0, 2000],
};

const clamp = (v, [lo, hi]) => Math.min(hi, Math.max(lo, v));

/** Drops unknown keys and forces every number into a sane range. */
function sanitize(raw = {}) {
  const out = { ...DEFAULT_SETTINGS };
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    if (!(key in raw) || raw[key] === null || raw[key] === undefined) continue;
    const fallback = DEFAULT_SETTINGS[key];
    let value = raw[key];
    if (typeof fallback === 'number') {
      value = Number(value);
      if (!Number.isFinite(value)) continue;
      if (LIMITS[key]) value = clamp(value, LIMITS[key]);
    } else if (typeof fallback === 'boolean') {
      value = Boolean(value);
    } else if (typeof fallback === 'string') {
      value = String(value);
    }
    out[key] = value;
  }
  if (!['both', 'blink', 'posture'].includes(out.cueMode)) out.cueMode = 'both';
  const KEYS = ['Space', 'Enter', 'F8', 'F9', 'F10'];
  if (!KEYS.includes(out.ackKey)) out.ackKey = 'Space';
  if (!['Escape', 'F7', 'F11'].includes(out.ignoreKey)) out.ignoreKey = 'Escape';
  // A cue landing on top of a break helps nobody.
  if (out.ambientIntervalMin >= out.breakIntervalMin) {
    out.ambientIntervalMin = Math.max(1, Math.floor(out.breakIntervalMin / 3));
  }
  return out;
}

/** Settings -> the millisecond config the TimerEngine wants. */
function toEngineConfig(s) {
  return {
    ambientIntervalMs: s.ambientIntervalMin * 60_000,
    breakIntervalMs: s.breakIntervalMin * 60_000,
    breakDurationMs: s.breakDurationSec * 1000,
    ambientVisibleMs: s.ambientVisibleSec * 1000,
    renagMs: s.renagMin * 60_000,
  };
}

/** True when now falls inside the configured work hours. */
function withinWorkHours(s, date = new Date()) {
  if (!s.workHoursEnabled) return true;
  const toMin = (hhmm) => {
    const [h, m] = String(hhmm).split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
  };
  const now = date.getHours() * 60 + date.getMinutes();
  const start = toMin(s.workStart);
  const end = toMin(s.workEnd);
  return start <= end ? now >= start && now < end : now >= start || now < end;
}

module.exports = { DEFAULT_SETTINGS, sanitize, toEngineConfig, withinWorkHours };
