const test = require('node:test');
const assert = require('node:assert');
const { EyeMonitor, RULES } = require('../src/main/core/eye-monitor');

const BASE = { size: 100, pitch: 0, shoulderY: 400, shoulderW: 300 };
const FACE = { size: 100, pitch: 0, yaw: 0, blink: 0.05 };
const SH = { y: 400, width: 300 };

/** 30 fps faces, 4 fps shoulders, a blink every blinkEvery ms. Returns alerts. */
function run(m, ms, { face = {}, sh = {}, blinkEvery = 4000, start = 0, fps = 30, noFace = () => false, mod = () => ({}) } = {}) {
  const out = []; let lastSh = -1e9;
  for (let i = 0; i * 1000 / fps < ms; i++) {
    const rel = i * 1000 / fps, t = start + rel;
    const shut = blinkEvery && rel % blinkEvery > blinkEvery - 150;
    const f = noFace(rel) ? null : { ...FACE, ...face, blink: shut ? 0.7 : 0.05, ...mod(rel) };
    const s = { t, face: f };
    if (rel - lastSh >= 250) { s.shoulders = sh && { ...SH, ...sh }; lastSh = rel; }
    const k = m.push(s);
    if (k) { out.push({ k, t }); m.shown(k, t); }
  }
  return out;
}

test('good posture and normal blinking is silent for half an hour', () => {
  assert.deepEqual(run(new EyeMonitor(BASE), 1_800_000), []);
});
test('leaning in is reported once, after ten seconds', () => {
  const a = run(new EyeMonitor(BASE), 60_000, { face: { size: 125 } });
  assert.equal(a.length, 1); assert.equal(a[0].k, 'lean');
  assert.ok(a[0].t >= 10_000 && a[0].t < 10_500);
});
test('a short lean is ignored', () => {
  assert.deepEqual(run(new EyeMonitor(BASE), 60_000, { mod: (r) => ({ size: r % 20_000 < 8_000 ? 130 : 100 }) }), []);
});
test('chin down is reported after fifteen seconds', () => {
  const a = run(new EyeMonitor(BASE), 30_000, { face: { pitch: 20 } });
  assert.equal(a[0].k, 'jaw'); assert.ok(a[0].t >= 15_000);
});
test('chin up is never reported', () => {
  assert.deepEqual(run(new EyeMonitor(BASE), 60_000, { face: { pitch: -25 } }), []);
});
test('low shoulders are reported after twenty seconds', () => {
  const a = run(new EyeMonitor(BASE), 40_000, { sh: { y: 465 } });
  assert.equal(a[0].k, 'shoulders'); assert.ok(a[0].t >= 20_000);
});
test('hidden shoulders stay silent', () => {
  assert.deepEqual(run(new EyeMonitor(BASE), 60_000, { sh: null }), []);
});
test('without calibration there are no posture alerts', () => {
  assert.deepEqual(run(new EyeMonitor(null), 120_000, { face: { size: 200, pitch: 40 } , sh: { y: 600 } }).filter((x) => x.k !== 'blink'), []);
});
test('looking at another monitor is not judged', () => {
  assert.deepEqual(run(new EyeMonitor(BASE), 120_000, { face: { yaw: 40, size: 140, pitch: 30 }, blinkEvery: 0 }), []);
});
test('not blinking is reported once blinks are known to be detectable', () => {
  const m = new EyeMonitor(BASE);
  assert.deepEqual(run(m, 20_000), []);
  const a = run(m, 20_000, { start: 20_000, blinkEvery: 0 });
  assert.equal(a[0].k, 'blink');
});
test('if it has never managed to see a blink it does not complain', () => {
  assert.deepEqual(run(new EyeMonitor(BASE), 300_000, { blinkEvery: 0 }), []);
});
test('a low frame rate never produces a blink alert', () => {
  const m = new EyeMonitor(BASE); run(m, 20_000);
  assert.deepEqual(run(m, 120_000, { start: 20_000, blinkEvery: 0, fps: 12 }), []);
});
test('a slow blink rate is reported after a full minute', () => {
  const a = run(new EyeMonitor(BASE), 90_000, { blinkEvery: 10_000 });
  assert.equal(a[0].k, 'blink'); assert.ok(a[0].t >= 60_000);
});
test('leaving the desk is silent and restarts the clocks', () => {
  assert.deepEqual(run(new EyeMonitor(BASE), 60_000, { face: { size: 130 }, noFace: (r) => r % 9000 > 6000 }), []);
});
test('never two alerts inside two minutes, nor the same one inside five', () => {
  const a = run(new EyeMonitor(BASE), 1_200_000, { face: { size: 130, pitch: 25 } });
  for (let i = 1; i < a.length; i++) assert.ok(a[i].t - a[i - 1].t >= RULES.cooldownMs);
  const lean = a.filter((x) => x.k === 'lean');
  for (let i = 1; i < lean.length; i++) assert.ok(lean[i].t - lean[i - 1].t >= RULES.sameKindMs);
});
test('each alert can be switched off', () => {
  const m = new EyeMonitor(BASE); m.setEnabled({ lean: false, jaw: false, shoulders: false, blink: false });
  assert.deepEqual(run(m, 120_000, { face: { size: 140, pitch: 30 }, sh: { y: 500 } }), []);
});
test('a timed cue holds camera alerts back', () => {
  const m = new EyeMonitor(BASE); m.noteCue(0);
  assert.deepEqual(run(m, 100_000, { face: { size: 130 } }), []);
});
test('noisy measurements around good posture stay silent', () => {
  let x = 7; const rnd = () => ((x = (x * 16807) % 2147483647) / 2147483647) * 2 - 1;
  assert.deepEqual(run(new EyeMonitor(BASE), 600_000, { mod: () => ({ size: 108 + 10 * rnd(), pitch: 6 + 8 * rnd() }) }), []);
});

function calib(mod) {
  const m = new EyeMonitor(); m.startCalibration(0); let r = null;
  for (let i = 0; !r && i < 1000; i++) r = m.calibrate({ t: i * 33, ...mod(i) });
  return r;
}
test('calibration learns a steady sitter', () => {
  const r = calib(() => ({ face: FACE, shoulders: SH }));
  assert.equal(r.ok, true); assert.equal(r.baseline.size, 100); assert.equal(r.baseline.shoulderY, 400);
});
test('calibration refuses an empty chair, fidgeting, or a turned head', () => {
  assert.equal(calib(() => ({ face: null })).ok, false);
  assert.equal(calib((i) => ({ face: { ...FACE, size: i % 2 ? 90 : 120 } })).ok, false);
  assert.equal(calib(() => ({ face: { ...FACE, yaw: 40 } })).ok, false);
});
