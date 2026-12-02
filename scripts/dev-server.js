'use strict';
/**
 * Static server for eyeballing the renderer windows in a normal browser.
 * Add ?mock=1 to any page and a fake window.eyeplus bridge is injected, so the
 * UI can be checked without launching Electron. Development only.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.PORT) || 5178;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
};

const MOCK = `<script>
(function () {
  const state = {
    settings: {
      ambientIntervalMin: 5, ambientVisibleSec: 6, cueMode: 'both', peekEdge: 'bottom-right',
      breakIntervalMin: 15, breakDurationSec: 30, renagMin: 5,
      escalationEnabled: true, firstNudgeLevel: 1, focusMaxLevel: 2,
      takeoverAllDisplays: true, respectPresence: true,
      focusDefaultMin: 50, idleThresholdSec: 60,
      workHoursEnabled: false, workStart: '09:00', workEnd: '18:00',
      soundEnabled: false, volume: 0.4, startWithWindows: true, dinoName: 'Rexy',
      keyboardShortcuts: true, ackKey: 'Space', ignoreKey: 'Escape',
    },
    stats: { day: '2026-09-12', breaksTaken: 4, breaksSkipped: 1, cuesShown: 23,
             focusMinutes: 95, streak: 6, stickers: [] },
    phase: 'working', msUntilBreak: 7 * 60000 + 12000, breakRemainingMs: 0,
    eye: { status: 'watching', face: true, fps: 29, message: '', calibrated: false, calibrating: false },
    strikes: 0, snoozesLeft: 2, off: false, paused: false, pausedUntil: 0,
    focus: { active: false, remainingMs: 0, totalMs: 0, progress: 0 },
  };
  const noop = () => {};
  // Capture the renderer's handlers so a test can fire IPC events by hand:
  //   window.__fire('cue:show', {...})
  const handlers = {};
  const cap = (ch) => (fn) => { (handlers[ch] = handlers[ch] || []).push(fn); return noop; };
  window.__fire = (ch, payload) => (handlers[ch] || []).forEach((fn) => fn(payload));
  window.eyeplus = {
    onCue: cap('cue:show'), onNudge: cap('nudge:show'),
    onBreakTick: cap('break:tick'), onBreakEnd: cap('break:end'),
    onFocusTick: cap('focus:tick'), onFocusEnd: cap('focus:end'),
    onState: cap('state:update'), onDismiss: cap('window:dismiss'),
    respond: noop, startBreakNow: noop, skipBreak: noop,
    startFocus: noop, stopFocus: noop, extendFocus: noop,
    pause: noop, resume: noop, setPower: noop, setHover: noop,
    openControl: noop, closeControl: noop, minimizeControl: noop, quit: noop,
    getState: () => Promise.resolve(state),
    getSettings: () => Promise.resolve(state.settings),
    saveSettings: (p) => Promise.resolve(Object.assign(state.settings, p)),
    calibrateEye: () => Promise.resolve(true),
    previewCue: () => Promise.resolve(true),
    previewNudge: () => Promise.resolve(true),
  };
  window.__mockState = state;
})();
</script>`;

/**
 * /frame?src=...&w=600&h=330 renders a page inside an iframe of exactly the
 * size of the real Electron window, scaled down to fit if necessary. The
 * browser preview pane will not emulate a viewport smaller than itself, so
 * this is the only way to see an overlay window at its true dimensions.
 */
function framePage(src, w, h) {
  return `<!doctype html><meta charset="utf-8"><title>frame ${w}x${h}</title>
<style>
  html,body{margin:0;height:100%;background:#DDE6F0;display:grid;place-items:center;overflow:hidden}
  #box{width:${w}px;height:${h}px;transform-origin:center;box-shadow:0 0 0 1px #9aa8bd}
  iframe{width:100%;height:100%;border:0;background:transparent}
</style>
<div id="box"><iframe id="f" src="${src}"></iframe></div>
<script>
  const box = document.getElementById('box');
  function fit() {
    const s = Math.min(1, (innerWidth - 24) / ${w}, (innerHeight - 24) / ${h});
    box.style.transform = 'scale(' + s + ')';
  }
  fit(); addEventListener('resize', fit);
  // Reach through to the framed document so tests can fire IPC events.
  window.fire = (ch, payload) => document.getElementById('f').contentWindow.__fire(ch, payload);
  window.doc = () => document.getElementById('f').contentDocument;
</script>`;
}

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html';

  if (rel === 'frame') {
    const src = url.searchParams.get('src') || '/';
    const w = Number(url.searchParams.get('w')) || 430;
    const h = Number(url.searchParams.get('h')) || 300;
    res.writeHead(200, { 'Content-Type': TYPES['.html'] });
    res.end(framePage(src, w, h));
    return;
  }

  const file = path.join(ROOT, rel);

  // Never serve anything outside the project.
  if (!file.startsWith(ROOT)) {
    res.writeHead(403).end('nope');
    return;
  }

  fs.readFile(file, (err, buf) => {
    if (err) {
      res.writeHead(404).end('not found: ' + rel);
      return;
    }
    const ext = path.extname(file).toLowerCase();
    let body = buf;
    if (ext === '.html' && url.searchParams.get('mock') === '1') {
      body = Buffer.from(buf.toString('utf8').replace('</head>', MOCK + '</head>'));
    }
    res.writeHead(200, { 'Content-Type': TYPES[ext] || 'application/octet-stream' });
    res.end(body);
  });
}).listen(PORT, () => console.log(`dev server on http://localhost:${PORT}`));
