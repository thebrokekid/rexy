'use strict';

/**
 * Rexy's eye runs in its own short-lived copy of the app (started with --rexy-eye-host).
 * It exists only while the camera is on: switching the camera off ends this whole process,
 * so every byte of memory the camera and MediaPipe used goes back to Windows. It talks to
 * the main Rexy process over a Node IPC channel and sends only numbers, never pictures.
 */
const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, ipcMain, protocol, session } = require('electron');

const ROOT = path.join(__dirname, '..', '..');
const MOUNTS = {
  eye: path.join(ROOT, 'src', 'renderer', 'eye'),
  mp: path.join(ROOT, 'node_modules', '@mediapipe', 'tasks-vision'),
  models: path.join(ROOT, 'assets', 'models'),
};
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm' };
const own = (u) => String(u || '').startsWith('rexy://app');

// Its own profile folder, so it never collides with the main Rexy process.
app.setPath('userData', path.join(app.getPath('userData'), 'eye-host'));
app.disableHardwareAcceleration();
// Must run before app ready. A secure origin is what lets the page use the camera.
protocol.registerSchemesAsPrivileged([{ scheme: 'rexy', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

const send = (m) => { try { if (process.connected) process.send(m); } catch { /* parent gone */ } };
let win = null;
let quitting = false;

function quit() {
  if (quitting) return;
  quitting = true;
  setTimeout(() => app.exit(0), 50);
}

/** Ask the page to switch the camera off, but never wait more than two seconds. */
function stop() {
  if (!win || win.isDestroyed()) { quit(); return; }
  setTimeout(quit, 2_000);
  win.webContents.send('eye:stop');
}

process.on('disconnect', () => app.exit(0)); // the main Rexy went away: so do we
process.on('message', (m) => { if (m === 'stop') stop(); });
app.on('window-all-closed', quit);

app.whenReady().then(() => {
  // No network at all, and the page may use the camera (video only) and Rexy's own files.
  const s = session.defaultSession;
  s.setSpellCheckerEnabled(false);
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
  s.setPermissionRequestHandler((_wc, p, cb, d) => {
    const types = (d && d.mediaTypes) || [];
    cb(p === 'media' && own(d && d.requestingUrl) && types.length > 0 && types.every((t) => t === 'video'));
  });

  win = new BrowserWindow({
    show: false, width: 320, height: 240,
    webPreferences: { preload: path.join(__dirname, '..', 'preload', 'eye-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false, spellcheck: false },
  });
  const mine = (e) => win && !win.isDestroyed() && e.sender === win.webContents;
  ipcMain.on('eye:sample', (e, x) => { if (mine(e)) send({ sample: x }); });
  ipcMain.on('eye:status', (e, x) => {
    if (!mine(e)) return;
    send({ status: x });
    if (x.stopped || x.lost) quit();
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('console-message', (e) => {
    if (e.level === 'error' && !/XNNPACK/.test(e.message)) send({ status: { log: e.message } });
  });
  win.webContents.on('render-process-gone', () => { send({ status: { lost: 'camera window stopped' } }); quit(); });
  win.loadURL('rexy://app/eye/index.html').catch((e) => { send({ status: { lost: e.message } }); quit(); });
});
