'use strict';

const path = require('path');
const { spawn } = require('child_process');
const { app } = require('electron');
const { EyeMonitor } = require('./core/eye-monitor');

/**
 * Starts and stops Rexy's eye. The camera and MediaPipe live in a separate process
 * (see eye-host.js) that only exists while the camera is on, so with the camera off
 * Rexy is back to its plain reminder-app size. Judging posture stays in here.
 */
class EyeManager {
  constructor({ onAlert, onCalibrated, log = console.log }) {
    this.onAlert = onAlert; this.onCalibrated = onCalibrated; this.log = log;
    this.monitor = new EyeMonitor();
    this.child = null; this.wanted = false; this.closing = false; this.retry = null; this.fails = 0;
    this.info = { status: 'off', face: false, fps: 0, message: '' };
    this.lastSample = 0; this.startedAt = 0; this.alerting = false;
  }

  /** Called every tick with whether the camera should be on. */
  want(on) {
    this.wanted = on;
    if (!on) { clearTimeout(this.retry); this.retry = null; this.fails = 0; if (this.child) this.close(); else this.info.status = 'off'; return; }
    if (!this.child && !this.retry) this.open();
    // A stalled stream looks like a healthy one unless somebody checks.
    const quiet = Date.now() - Math.max(this.lastSample, this.startedAt);
    if (this.child && !this.closing && quiet > (this.info.status === 'watching' ? 8_000 : 45_000)) this.lost('no frames');
  }

  open() {
    this.info = { status: 'starting', face: false, fps: 0, message: '' };
    this.startedAt = Date.now();
    this.monitor.restart();
    // Packaged: EyePlus.exe always runs its own app. From source: electron.exe needs the app path.
    const args = app.isPackaged ? ['--rexy-eye-host'] : [path.join(__dirname, '..', '..'), '--rexy-eye-host'];
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(process.execPath, args, { stdio: ['ignore', 'ignore', 'ignore', 'ipc'], env, windowsHide: true });
    this.child = child;
    this.closing = false;
    child.on('message', (m) => {
      if (this.child !== child) return;
      if (m.sample && !this.closing) this.sample(m.sample);
      if (m.status) this.status(m.status);
    });
    child.on('error', (e) => { if (this.child === child) this.lost(e.message); });
    child.on('exit', (code) => {
      if (this.child !== child) return;
      this.child = null;
      if (this.closing) { this.closing = false; return; }
      this.lost(`camera process ended (${code})`);
    });
  }

  status(s) {
    if (s.log) { this.log('[eye] ' + s.log); return; }
    if (s.lost) { this.lost(s.lost); return; }
    if (s.error) { this.info.message = s.error; this.log('[eye] ' + s.error); }
    if (s.started) { this.info.status = 'watching'; this.fails = 0; this.log('[eye] watching'); }
    if (s.fps !== undefined) { this.info.fps = Math.round(s.fps); this.info.ms = s.ms; if (process.env.REXY_EYE_LOG) this.log('[eye] ' + JSON.stringify(s)); }
  }

  lost(why) {
    if (this.closing && !this.child) return;
    this.log('[eye] camera lost: ' + why);
    this.monitor.restart();
    this.fails++;
    this.endCalibration({ ok: false, reason: 'The camera disconnected.' });
    this.close('reconnecting', why);
    const wait = Math.min(60_000, 3_000 * 2 ** Math.min(this.fails - 1, 5));
    clearTimeout(this.retry);
    this.retry = setTimeout(() => { this.retry = null; if (this.wanted) this.want(true); }, wait);
  }

  /** Ask the camera process to switch the camera off and exit; force it after three seconds. */
  close(status = 'off', message = '') {
    this.endCalibration({ ok: false, reason: 'The camera was switched off.' });
    this.info = { status, face: false, fps: 0, message };
    const child = this.child;
    if (!child) return;
    if (this.closing) return;
    this.closing = true;
    try { child.send('stop'); } catch { /* already gone */ }
    const timer = setTimeout(() => { if (child.exitCode === null) child.kill(); }, 3_000);
    child.once('exit', () => clearTimeout(timer));
  }

  destroy() {
    clearTimeout(this.retry); this.wanted = false;
    if (this.child) { this.closing = true; try { this.child.kill(); } catch { /* gone */ } this.child = null; }
  }

  calibrate() {
    if (this.info.status !== 'watching') return false;
    this.monitor.startCalibration(Date.now());
    this.info.message = 'Sit the way you want to sit. Learning for 10 seconds.';
    return true;
  }

  endCalibration(r) {
    if (!this.monitor.calib) return;
    this.monitor.calib = null;
    this.onCalibrated(r);
  }

  async sample(s) {
    this.lastSample = Date.now();
    this.info.face = Boolean(s.face);
    if (this.monitor.calib) {
      const r = this.monitor.calibrate(s);
      if (r) { this.info.message = r.ok ? 'Calibrated.' : r.reason; this.onCalibrated(r); }
      return;
    }
    const kind = this.monitor.push(s);
    if (!kind || this.alerting) return;
    this.alerting = true;
    // A refused alert (call, screenshare) waits a full cooldown too.
    try { if (await this.onAlert(kind)) this.monitor.shown(kind, Date.now()); else this.monitor.noteCue(Date.now()); } finally { this.alerting = false; }
  }
}

module.exports = EyeManager;
