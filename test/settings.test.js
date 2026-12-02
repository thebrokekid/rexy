const test = require('node:test');
const assert = require('node:assert');
const { DEFAULT_SETTINGS, sanitize, toEngineConfig, withinWorkHours } = require('../src/main/core/settings');

test('the agreed defaults are what ship', () => {
  assert.equal(DEFAULT_SETTINGS.ambientIntervalMin, 5);
  assert.equal(DEFAULT_SETTINGS.breakIntervalMin, 15);
  assert.equal(DEFAULT_SETTINGS.breakDurationSec, 30);
  assert.equal(DEFAULT_SETTINGS.ambientVisibleSec, 6);
  assert.equal(DEFAULT_SETTINGS.focusMaxLevel, 2, 'focus must never allow a takeover');
});

test('nonsense values are clamped rather than trusted', () => {
  const s = sanitize({ breakIntervalMin: 9999, breakDurationSec: -5, volume: 40 });
  assert.equal(s.breakIntervalMin, 120);
  assert.equal(s.breakDurationSec, 10);
  assert.equal(s.volume, 1);
});

test('the camera ships switched off and uncalibrated', () => {
  assert.equal(DEFAULT_SETTINGS.eyeEnabled, false);
  assert.equal(DEFAULT_SETTINGS.eyeBaseSize, 0);
});

test('Rexy ships switched on', () => {
  assert.equal(DEFAULT_SETTINGS.rexyEnabled, true);
  assert.equal(DEFAULT_SETTINGS.offSince, 0);
});

test('unknown keys are dropped', () => {
  assert.equal(sanitize({ evil: 'payload' }).evil, undefined);
});

test('an ambient interval that would swallow the break is pulled back', () => {
  const s = sanitize({ ambientIntervalMin: 20, breakIntervalMin: 15 });
  assert.ok(s.ambientIntervalMin < s.breakIntervalMin);
});

test('settings convert cleanly into engine milliseconds', () => {
  const c = toEngineConfig(DEFAULT_SETTINGS);
  assert.equal(c.ambientIntervalMs, 300_000);
  assert.equal(c.breakIntervalMs, 900_000);
  assert.equal(c.breakDurationMs, 30_000);
});

test('work hours gate the day, including overnight shifts', () => {
  const day = { workHoursEnabled: true, workStart: '09:00', workEnd: '18:00' };
  assert.equal(withinWorkHours(day, new Date(2026, 0, 1, 11, 0)), true);
  assert.equal(withinWorkHours(day, new Date(2026, 0, 1, 23, 0)), false);

  const night = { workHoursEnabled: true, workStart: '22:00', workEnd: '06:00' };
  assert.equal(withinWorkHours(night, new Date(2026, 0, 1, 23, 0)), true);
  assert.equal(withinWorkHours(night, new Date(2026, 0, 1, 3, 0)), true);
  assert.equal(withinWorkHours(night, new Date(2026, 0, 1, 12, 0)), false);
});

test('disabled work hours means always on', () => {
  assert.equal(withinWorkHours({ workHoursEnabled: false }, new Date(2026, 0, 1, 4, 0)), true);
});

test('shortcut keys fall back to safe defaults if tampered with', () => {
  const { sanitize } = require('../src/main/core/settings');
  assert.equal(sanitize({ ackKey: 'DROP TABLE' }).ackKey, 'Space');
  assert.equal(sanitize({ ignoreKey: 'q' }).ignoreKey, 'Escape');
  assert.equal(sanitize({ ackKey: 'F9' }).ackKey, 'F9');
});
