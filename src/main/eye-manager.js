'use strict';

const fs = require('fs');
const path = require('path');
const { BrowserWindow, ipcMain, protocol, session } = require('electron');
const { EyeMonitor } = require('./core/eye-monitor');

const ROOT = path.join(__dirname, '..', '..');
const MOUNTS = {
  eye: path.join(ROOT, 'src', 'renderer', 'eye'),
  mp: path.join(ROOT, 'node_modules', '@mediapipe', 'tasks-vision'),
  models: path.join(ROOT, 'assets', 'models'),
};
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm' };
const PARTITION = 'rexy-eye';
const own = (u) => String(u || '').startsWith('rexy://app');

// Must run before app ready. A secure origin is what lets the page use the camera.
protocol.registerSchemesAsPrivileged([{ scheme: 'rexy', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

class EyeManager {
  constructor({ onAlert, onCalibrated, log = console.log }) {
    this.onAlert = onAlert; this.onCalibrated = onCalibrated; this.log = log;
    this.monitor = new EyeMonitor();
    this.win = null; this.wanted = false; this.closing = null; this.retry = null; this.fails = 0;
    this.info = { status: 'off', face: false, fps: 0, message: '' };
    this.lastSample = 0; this.startedAt = 0; this.alerting = false;
    this.ready = false;
    const mine = (e) => this.win && !this.win.isDestroyed() && e.sender === this.win.webContents;
    ipcMain.on('eye:sample', (e, s) => { if (mine(e) && !this.closing) this.sample(s); });
    ipcMain.on('eye:status', (e, s) => { if (mine(e)) this.status(s); });
  }

  /**
   * The camera page lives in its own session: it may use the camera (video only) and
   * load Rexy's own files, and nothing else. No network, no microphone.
   */
  setup() {
    if (this.ready) return;
    this.ready = true;
    const s = session.fromPartition(PARTITION);
    s.protocol.handle('rexy', (req) => {
      const [mount, ...rest] = decodeURIComponent(new URL(req.url).pathname).replace(/^\/+/, '').split('/');
      const base = MOUNTS[mount], file = base && path.join(base, ...rest);
      if (!file || !file.startsWith(base + path.sep)) return new Response('', { status: 404 });
      return fs.promises.readFile(file).then(
        (b) => new Response(b, { headers: { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' } }),
        () => new Response('', { status: 404 }),
      );
    });
    s.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !/^(rexy|blob|data|devtools):/.test(d.url) }));
    s.setPermissionCheckHandler((_w, p, origin, d) => p === 'media' && own(origin) && (!d || !d.mediaType || d.mediaType === 'video'));
    s.setPermissionRequestHandler((wc, p, cb, d) => {
      const types = (d && d.mediaTypes) || [];
      cb(p === 'media' && own(d && d.requestingUrl) && types.length > 0 && types.every((t) => t === 'video'));
    });
  }

  /** Called every tick with whether the camera should be on. */
  want(on) {
    this.wanted = on;
    if (!on) { clearTimeout(this.retry); this.retry = null; this.fails = 0; if (this.win) this.close(); else this.info.status = 'off'; return; }
    if (!this.win && !this.retry && !this.closing) this.open();
    // A stalled stream looks like a healthy one unless somebody checks.
    const quiet = Date.now() - Math.max(this.lastSample, this.startedAt);
    if (this.win && !this.closing && quiet > (this.info.status === 'watching' ? 8_000 : 45_000)) this.lost('no frames');
  }

  open() {
    this.setup();
    this.info = { status: 'starting', face: false, fps: 0, message: '' };
    this.startedAt = Date.now();
    this.monitor.restart();
    const win = new BrowserWindow({
      show: false, width: 320, height: 240,
      webPreferences: { partition: PARTITION, preload: path.join(__dirname, '..', 'preload', 'eye-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
    });
    this.win = win;
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('console-message', (e) => { if (e.level === 'error' && !/XNNPACK/.test(e.message)) this.log('[eye] ' + e.message); });
    win.webContents.on('render-process-gone', () => { if (this.win === win) this.lost('camera window stopped'); });
    win.loadURL('rexy://app/eye/index.html').catch((e) => this.lost(e.message));
  }

  status(s) {
    if (s.stopped) { if (this.closing) this.closing(); return; }
    if (s.lost) { this.lost(s.lost); return; }
    if (s.error) { this.info.message = s.error; this.log('[eye] ' + s.error); }
    if (s.started) { this.info.status = 'watching'; this.fails = 0; this.log('[eye] watching'); }
    if (s.fps !== undefined) { this.info.fps = Math.round(s.fps); this.info.ms = s.ms; if (process.env.REXY_EYE_LOG) this.log('[eye] ' + JSON.stringify(s)); }
  }

  lost(why) {
    if (this.closing || !this.win) return;
    this.log('[eye] camera lost: ' + why);
    this.monitor.restart();
    this.fails++;
    this.endCalibration({ ok: false, reason: 'The camera disconnected.' });
    this.close('reconnecting', why);
    const wait = Math.min(60_000, 3_000 * 2 ** Math.min(this.fails - 1, 5));
    clearTimeout(this.retry);
    this.retry = setTimeout(() => { this.retry = null; if (this.wanted) this.want(true); }, wait);
  }

  /** Ask the page to switch the sensor and LED off, but never wait forever. */
  close(status = 'off', message = '') {
    if (!this.win || this.closing) return;
    const win = this.win;
    this.endCalibration({ ok: false, reason: 'The camera was switched off.' });
    this.info = { status, face: false, fps: 0, message };
    const finish = () => { clearTimeout(timer); this.closing = null; if (this.win === win) this.win = null; if (!win.isDestroyed()) win.destroy(); };
    const timer = setTimeout(finish, 2_000);
    this.closing = finish;
    if (!win.isDestroyed() && !win.webContents.isCrashed()) win.webContents.send('eye:stop');
  }

  destroy() { clearTimeout(this.retry); this.wanted = false; if (this.win && !this.win.isDestroyed()) this.win.destroy(); this.win = null; }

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
