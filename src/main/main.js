'use strict';

// Rexy's eye runs in its own short-lived copy of the app (see eye-host.js), so turning the
// camera off gives every byte it used back to Windows.
if (process.argv.includes('--rexy-eye-host')) {
  require('./eye-host');
  return;
}

const path = require('path');
const {
  app, Tray, Menu, ipcMain, powerMonitor, globalShortcut, nativeImage, Notification, session,
} = require('electron');

const TimerEngine = require('./core/timer-engine');
const { CueDeck, BREAK_LINES } = require('./core/cues');
const { StrikeTracker, decideNudge, LEVEL } = require('./core/escalation');
const { FocusSession } = require('./core/focus-session');
const { toEngineConfig, withinWorkHours } = require('./core/settings');
const { Store } = require('./store');
const PresenceGuard = require('./presence-guard');
const WindowManager = require('./window-manager');
const EyeManager = require('./eye-manager');
const { EYE_CUES } = require('./core/eye-monitor');
const { offReminderDue, offFor } = require('./core/off-reminder');

const TICK_MS = 1000;
const NUDGE_TIMEOUT_MS = { [LEVEL.TOAST]: 20_000, [LEVEL.BIG]: 30_000 };
const SHORTCUT_ARM_MS = 800;
const ASSETS = path.join(__dirname, '..', '..', 'assets');
// Windows launches us with this flag at login, so we can start quietly in the
// tray instead of throwing a window at someone who just turned their PC on.
const STARTED_AT_LOGIN = process.argv.includes('--autostart');

if (!app.requestSingleInstanceLock()) {
  app.quit();
  return;
}

// This is a tray utility that sits idle almost all the time, and its only
// graphics are small SVG animations. Dropping hardware acceleration removes an
// entire GPU process (~90MB) and noticeably cuts idle power draw on a laptop.
app.disableHardwareAcceleration();

let store;
let engine;
let deck;
let strikes;
let guard;
let focus;
let wm;
let tray;
let eye;

const runtime = {
  pausedUntil: 0,
  wasIdle: false,
  peakIdleMs: 0,
  nudgeOpen: null,     // { level, shownAt }
  nudgeTimer: null,
  armTimer: null,
  shortcutsHeld: false,
  lastTick: Date.now(),
};

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

const isOff = () => !store.settings.rexyEnabled;
// Switched off counts as paused everywhere: no cues, no breaks, no camera.
const isPaused = () => isOff() || Date.now() < runtime.pausedUntil;

function idleMs() {
  try {
    return powerMonitor.getSystemIdleTime() * 1000;
  } catch {
    return 0;
  }
}

function snapshot() {
  const s = store.settings;
  return {
    settings: s,
    stats: store.stats,
    phase: engine.phase,
    msUntilBreak: engine.msUntilBreak,
    breakRemainingMs: engine.breakRemainingMs,
    strikes: strikes.strikes,
    snoozesLeft: strikes.snoozesLeft,
    eye: { ...eye.info, calibrated: s.eyeBaseSize > 0, calibrating: Boolean(eye.monitor.calib) },
    off: isOff(),
    paused: isPaused(),
    pausedUntil: runtime.pausedUntil,
    focus: {
      active: focus.active,
      remainingMs: focus.remainingMs,
      totalMs: focus.totalMs,
      progress: focus.progress,
    },
  };
}

const pushState = () => wm.broadcastState(snapshot());

/* ------------------------------------------------------------------ */
/* keyboard: Esc = ignored, Space = acknowledged                       */
/* ------------------------------------------------------------------ */

/**
 * Held only while a toast is actually on screen, and armed a beat late so a
 * space you were already typing does not get eaten by a dino that just
 * appeared. The takeover does not use these at all -- it has focus, so it
 * listens for real key events in the renderer instead.
 */
function armShortcuts() {
  clearTimeout(runtime.armTimer);
  runtime.armTimer = setTimeout(() => {
    if (!runtime.nudgeOpen) return;
    const { ackKey, ignoreKey, keyboardShortcuts } = store.settings;
    if (!keyboardShortcuts) return;
    try {
      globalShortcut.register(ignoreKey, () => resolveNudge('dismissed'));
      globalShortcut.register(ackKey, () => resolveNudge('accepted'));
      runtime.shortcutsHeld = true;
    } catch (err) {
      console.error('[eyeplus] could not grab keys:', err.message);
    }
  }, SHORTCUT_ARM_MS);
}

function releaseShortcuts() {
  clearTimeout(runtime.armTimer);
  if (!runtime.shortcutsHeld) return;
  globalShortcut.unregisterAll();
  runtime.shortcutsHeld = false;
}

/* ------------------------------------------------------------------ */
/* nudges                                                              */
/* ------------------------------------------------------------------ */

async function offerBreak() {
  if (runtime.nudgeOpen || wm.takeoverOpen) return;

  const s = store.settings;
  const presence = s.respectPresence ? await guard.probe() : 'free';
  const decision = decideNudge({
    strikes: s.escalationEnabled ? strikes.strikes : 0,
    focusActive: focus.active,
    presence,
    config: { focusMaxLevel: s.focusMaxLevel, firstLevel: s.firstNudgeLevel },
  });

  if (decision.level === LEVEL.SILENT) {
    console.log('[eyeplus] holding off:', decision.reason);
    return; // the engine will re-offer on its own schedule
  }

  const payload = {
    level: decision.level,
    reason: decision.reason,
    dinoName: s.dinoName,
    breakSeconds: s.breakDurationSec,
    snoozesLeft: strikes.snoozesLeft,
    strikes: strikes.strikes,
    line: BREAK_LINES[Math.floor(Math.random() * BREAK_LINES.length)],
    soundEnabled: s.soundEnabled,
    volume: s.volume,
  };

  if (decision.level === LEVEL.TAKEOVER) {
    console.log(`[eyeplus] break due -> TAKEOVER (${decision.reason})`);
    beginBreak(payload);
    return;
  }

  console.log(`[eyeplus] break due -> level ${decision.level} (${decision.reason})`);
  runtime.nudgeOpen = { level: decision.level, shownAt: Date.now() };
  wm.showNudge(payload, s);
  armShortcuts();

  clearTimeout(runtime.nudgeTimer);
  runtime.nudgeTimer = setTimeout(
    // Timing out only counts against you if you were actually at the keyboard.
    () => resolveNudge(idleMs() > 8000 ? 'away' : 'ignored'),
    NUDGE_TIMEOUT_MS[decision.level] || 20_000,
  );
}

function resolveNudge(outcome) {
  if (!runtime.nudgeOpen) return;
  clearTimeout(runtime.nudgeTimer);
  releaseShortcuts();
  const level = runtime.nudgeOpen.level;
  runtime.nudgeOpen = null;
  wm.hideToast();

  if (outcome === 'accepted') {
    beginBreak({
      level: LEVEL.TAKEOVER,
      accepted: true,
      dinoName: store.settings.dinoName,
      breakSeconds: store.settings.breakDurationSec,
      line: BREAK_LINES[Math.floor(Math.random() * BREAK_LINES.length)],
      soundEnabled: store.settings.soundEnabled,
      volume: store.settings.volume,
    });
    return;
  }

  if (outcome === 'snoozed') {
    strikes.record('snoozed');
    engine.snooze(5 * 60_000);
  } else if (outcome === 'ignored' || outcome === 'dismissed') {
    strikes.record(outcome);
    console.log(`[eyeplus] level ${level} ${outcome} -> strike ${strikes.strikes}`);
  }
  // 'away' is deliberately not recorded: you were not there to ignore it.
  pushState();
}

function beginBreak(payload) {
  engine.startBreak();
  wm.showTakeover(
    { ...payload, totalMs: store.settings.breakDurationSec * 1000 },
    store.settings,
  );
  pushState();
}

/* ------------------------------------------------------------------ */
/* Rexy's eye                                                          */
/* ------------------------------------------------------------------ */

const EYE_AWAY_MS = 5 * 60_000; // reading without touching anything is normal

function eyeWanted() {
  const s = store.settings;
  return s.eyeEnabled && !isPaused() && withinWorkHours(s) && idleMs() < EYE_AWAY_MS;
}

function applyEye() {
  const s = store.settings;
  eye.monitor.setEnabled({ lean: s.eyeLean, jaw: s.eyeJaw, shoulders: s.eyeShoulders, blink: s.eyeBlink });
  eye.monitor.baseline = s.eyeBaseSize > 0
    ? { size: s.eyeBaseSize, pitch: s.eyeBasePitch, shoulderY: s.eyeBaseShoulderY, shoulderW: s.eyeBaseShoulderW }
    : null;
  eye.want(eyeWanted());
}

/** Shows a camera alert unless it would be rude. Resolves to whether it was shown. */
async function eyeAlert(kind) {
  const busy = () => !eyeWanted() || runtime.nudgeOpen || wm.takeoverOpen;
  if (busy()) return false;
  if (store.settings.respectPresence && await guard.probe() !== 'free') return false;
  if (busy()) return false;
  const cue = EYE_CUES[kind];
  console.log(`[eyeplus] eye (${kind}): ${cue.text}`);
  wm.showCue(cue, store.settings.ambientVisibleSec * 1000, store.settings);
  store.bump('cuesShown');
  return true;
}

function toggleEye() {
  store.update({ eyeEnabled: !store.settings.eyeEnabled });
  applyEye();
  buildTray();
  pushState();
}

/* ------------------------------------------------------------------ */
/* master on/off                                                       */
/* ------------------------------------------------------------------ */

function setPower(on) {
  if (on === store.settings.rexyEnabled) return;
  store.update({ rexyEnabled: on, offSince: on ? 0 : Date.now(), offReminderAt: 0 });
  if (!on) {
    if (runtime.nudgeOpen) resolveNudge('away');
    if (wm.takeoverOpen) { engine.skipBreak(); wm.closeTakeover(); }
    wm.hidePeek();
    stopFocus();
    eye.want(false);
  }
  console.log(`[eyeplus] switched ${on ? 'on' : 'off'}`);
  buildTray();
  pushState();
}

let lastOffCheck = 0;
function checkOffReminder() {
  const now = Date.now(), s = store.settings;
  if (now - lastOffCheck < 60_000) return;
  lastOffCheck = now;
  if (!offReminderDue({ enabled: s.rexyEnabled, offSince: s.offSince, lastReminder: s.offReminderAt, now })) return;
  store.update({ offReminderAt: now });
  if (!Notification.isSupported()) { wm.openControl(); return; }
  const n = new Notification({
    title: `${s.dinoName} has been off for ${offFor(s.offSince, now)}`,
    body: 'Click to switch Rexy back on.',
    icon: path.join(ASSETS, 'icon.png'),
  });
  n.on('click', () => { setPower(true); wm.openControl(); });
  n.show();
}

/* ------------------------------------------------------------------ */
/* the master tick                                                     */
/* ------------------------------------------------------------------ */

function tick() {
  const now = Date.now();
  const dt = Math.min(5000, now - runtime.lastTick); // survive sleep/resume gaps
  runtime.lastTick = now;

  store.rollDay();
  checkOffReminder();
  const s = store.settings;

  // Focus runs on wall-clock time: it is a commitment, not an activity meter.
  if (focus.active) {
    const result = focus.tick(dt);
    if (result && result.done) {
      store.bump('focusMinutes', Math.round(result.totalMs / 60_000));
      wm.endDragon({ totalMs: result.totalMs, dinoName: s.dinoName });
    } else if (result) {
      wm.updateDragon({
        remainingMs: result.remainingMs,
        totalMs: focus.totalMs,
        progress: focus.progress,
      });
    }
  }

  const idle = idleMs();
  const idleThreshold = s.idleThresholdSec * 1000;

  if (idle >= idleThreshold) {
    runtime.wasIdle = true;
    runtime.peakIdleMs = idle;
  } else if (runtime.wasIdle) {
    // Just came back. Long enough away counts as a break already taken.
    if (engine.creditIdle(runtime.peakIdleMs)) {
      console.log(`[eyeplus] away ${Math.round(runtime.peakIdleMs / 1000)}s -> counted as a break`);
      if (runtime.nudgeOpen) resolveNudge('away');
    }
    runtime.wasIdle = false;
    runtime.peakIdleMs = 0;
  }

  eye.want(eyeWanted());
  if (eye.info.status !== runtime.eyeStatus) { runtime.eyeStatus = eye.info.status; buildTray(); }

  engine.setActive(!isPaused() && withinWorkHours(s) && idle < idleThreshold);

  for (const event of engine.tick(dt)) {
    switch (event.type) {
      case 'ambient-due':
        if (!isPaused() && !wm.takeoverOpen && !runtime.nudgeOpen) {
          const cue = deck.next();
          console.log(`[eyeplus] cue (${cue.pose}): ${cue.text}`);
          wm.showCue(cue, s.ambientVisibleSec * 1000, s);
          store.bump('cuesShown');
          eye.monitor.noteCue(Date.now()); // never two dinos in a row
        }
        break;
      case 'break-due':
        offerBreak();
        break;
      case 'break-progress':
        wm.tickTakeover({
          remainingMs: event.remainingMs,
          totalMs: s.breakDurationSec * 1000,
        });
        break;
      case 'break-complete':
        console.log('[eyeplus] break complete');
        strikes.record('completed');
        store.bump('breaksTaken');
        wm.endTakeover({ dinoName: s.dinoName, streak: store.stats.streak, taken: store.stats.breaksTaken });
        break;
      default:
        break;
    }
  }

  pushState();
}

/* ------------------------------------------------------------------ */
/* tray                                                                */
/* ------------------------------------------------------------------ */

function pauseFor(minutes) {
  runtime.pausedUntil = minutes ? Date.now() + minutes * 60_000 : Number.MAX_SAFE_INTEGER;
  if (runtime.nudgeOpen) resolveNudge('away');
  wm.hidePeek();
  eye.want(false);
  buildTray();
  pushState();
}

function resumeNow() {
  runtime.pausedUntil = 0;
  buildTray();
  pushState();
}

function startFocus(minutes) {
  focus.start(minutes * 60_000);
  wm.showDragon(store.settings);
  wm.updateDragon({ remainingMs: focus.remainingMs, totalMs: focus.totalMs, progress: 0 });
  buildTray();
  pushState();
}

function stopFocus() {
  if (!focus.active) return;
  const elapsed = focus.stop();
  store.bump('focusMinutes', Math.round(elapsed / 60_000));
  wm.hideDragon();
  buildTray();
  pushState();
}

function buildTray() {
  if (!tray) return;
  const paused = isPaused();
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: `EyePlus — ${store.settings.dinoName} is watching`, enabled: false },
    { type: 'separator' },
    { label: isOff() ? 'Turn Rexy on' : 'Turn Rexy off', click: () => setPower(isOff()) },
    { type: 'separator' },
    { label: 'Open EyePlus', click: () => wm.openControl() },
    { label: `Rexy's eye (camera): ${eye.info.status}`, type: 'checkbox', checked: store.settings.eyeEnabled, click: toggleEye },
    { label: 'Take a break now', click: () => beginBreak({
      level: LEVEL.TAKEOVER,
      accepted: true,
      dinoName: store.settings.dinoName,
      breakSeconds: store.settings.breakDurationSec,
      line: BREAK_LINES[0],
      soundEnabled: store.settings.soundEnabled,
      volume: store.settings.volume,
    }) },
    { type: 'separator' },
    focus.active
      ? { label: `Stop focus (${Math.ceil(focus.remainingMs / 60_000)} min left)`, click: stopFocus }
      : {
        label: 'Start focus session',
        submenu: [25, 50, 90, 120, 180, 360].map((m) => ({
          label: m >= 60 ? `${m / 60} hour${m > 60 ? 's' : ''}` : `${m} minutes`,
          click: () => startFocus(m),
        })),
      },
    { type: 'separator' },
    paused
      ? { label: 'Resume reminders', click: resumeNow }
      : {
        label: 'Pause reminders',
        submenu: [
          { label: 'for 15 minutes', click: () => pauseFor(15) },
          { label: 'for 30 minutes', click: () => pauseFor(30) },
          { label: 'for 1 hour', click: () => pauseFor(60) },
          { label: 'until I restart', click: () => pauseFor(0) },
        ],
      },
    { type: 'separator' },
    { label: 'Quit EyePlus', click: () => app.quit() },
  ]));
  tray.setToolTip(isOff() ? 'EyePlus — switched off' : paused ? 'EyePlus — paused' : eye.info.status === 'watching' ? 'EyePlus — camera on, watching posture' : 'EyePlus — looking after your eyes');
}

/**
 * Only a packaged build may touch the login item. In development process.execPath
 * is electron.exe, so registering it would leave a broken startup entry behind
 * on the developer's machine.
 */
function applyLoginItem(enabled) {
  if (!app.isPackaged) return;
  app.setLoginItemSettings({
    openAtLogin: Boolean(enabled),
    // Without an explicit name Electron registers this as
    // "electron.app.EyePlus", which reads like junk in Task Manager's Startup
    // tab -- the exact place the user goes to switch it off.
    name: 'EyePlus',
    path: process.execPath,
    args: ['--autostart'],
  });
}

/* ------------------------------------------------------------------ */
/* ipc                                                                 */
/* ------------------------------------------------------------------ */

function wireIpc() {
  ipcMain.on('nudge:respond', (_e, outcome) => {
    if (outcome === 'accept') return resolveNudge('accepted');
    if (outcome === 'snooze') return resolveNudge('snoozed');
    return resolveNudge('dismissed');
  });

  ipcMain.on('break:start', () => beginBreak({
    level: LEVEL.TAKEOVER,
    accepted: true,
    dinoName: store.settings.dinoName,
    breakSeconds: store.settings.breakDurationSec,
    line: BREAK_LINES[0],
    soundEnabled: store.settings.soundEnabled,
    volume: store.settings.volume,
  }));

  ipcMain.on('break:skip', () => {
    engine.skipBreak();
    strikes.record('dismissed');
    store.bump('breaksSkipped');
    wm.closeTakeover();
    pushState();
  });

  ipcMain.on('focus:start', (_e, minutes) => startFocus(Number(minutes) || 50));
  ipcMain.on('focus:stop', stopFocus);
  ipcMain.on('focus:extend', (_e, minutes) => {
    focus.extend((Number(minutes) || 10) * 60_000);
    pushState();
  });

  ipcMain.on('app:pause', (_e, minutes) => pauseFor(Number(minutes) || 15));
  ipcMain.on('app:resume', resumeNow);
  ipcMain.on('app:power', (_e, on) => setPower(Boolean(on)));
  ipcMain.on('window:hover', (_e, isOver) => wm.setDragonInteractive(Boolean(isOver)));
  ipcMain.on('window:control', () => wm.openControl());
  ipcMain.on('window:close-control', () => wm.control && wm.control.close());
  ipcMain.on('window:minimize-control', () => wm.control && wm.control.minimize());
  ipcMain.on('app:quit', () => app.quit());

  ipcMain.handle('state:get', () => snapshot());
  ipcMain.handle('settings:get', () => store.settings);
  ipcMain.handle('settings:save', (_e, patch) => {
    const next = store.update(patch || {});
    engine.configure(toEngineConfig(next));
    deck.setMode(next.cueMode);
    applyLoginItem(next.startWithWindows);
    applyEye();
    buildTray();
    pushState();
    return next;
  });

  ipcMain.handle('eye:calibrate', () => { const ok = eye.calibrate(); pushState(); return ok; });
  ipcMain.handle('preview:cue', () => {
    wm.showCue(deck.next(), store.settings.ambientVisibleSec * 1000, store.settings);
    return true;
  });
  ipcMain.handle('preview:nudge', (_e, level) => {
    runtime.nudgeOpen = { level: Number(level) || 1, shownAt: Date.now() };
    wm.showNudge({
      level: Number(level) || 1,
      dinoName: store.settings.dinoName,
      breakSeconds: store.settings.breakDurationSec,
      snoozesLeft: strikes.snoozesLeft,
      strikes: strikes.strikes,
      line: BREAK_LINES[0],
      preview: true,
      soundEnabled: store.settings.soundEnabled,
      volume: store.settings.volume,
    }, store.settings);
    clearTimeout(runtime.nudgeTimer);
    runtime.nudgeTimer = setTimeout(() => resolveNudge('away'), 12_000);
    return true;
  });
}

/* ------------------------------------------------------------------ */
/* boot                                                                */
/* ------------------------------------------------------------------ */

app.on('second-instance', () => wm && wm.openControl());
app.on('window-all-closed', () => { /* tray app: stay alive */ });

app.whenReady().then(() => {
  // Nothing in Rexy needs the internet, so nothing is allowed out: every page is a local file.
  session.defaultSession.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !/^(file|devtools|data|blob):/.test(d.url) }));
  session.defaultSession.setSpellCheckerEnabled(false); // it would download dictionaries
  app.setAppUserModelId('com.eyeplus.app');

  store = new Store(app.getPath('userData'));
  engine = new TimerEngine(toEngineConfig(store.settings));
  deck = new CueDeck(store.settings.cueMode);
  strikes = new StrikeTracker();
  guard = new PresenceGuard({ enabled: store.settings.respectPresence });
  focus = new FocusSession();
  wm = new WindowManager();
  eye = new EyeManager({
    onAlert: eyeAlert,
    onCalibrated: (r) => {
      if (r.ok) {
        const b = r.baseline;
        store.update({ eyeBaseSize: b.size, eyeBasePitch: b.pitch, eyeBaseShoulderY: b.shoulderY, eyeBaseShoulderW: b.shoulderW });
      }
      pushState();
    },
  });

  wireIpc();

  const icon = nativeImage.createFromPath(path.join(ASSETS, 'tray.png'));
  tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon);
  tray.on('click', () => wm.openControl());
  buildTray();

  applyLoginItem(store.settings.startWithWindows);
  applyEye();

  // Sleeping, locking, or switching users should never bank work time.
  for (const event of ['suspend', 'lock-screen']) {
    powerMonitor.on(event, () => { runtime.wasIdle = true; runtime.peakIdleMs = 60 * 60_000; });
  }
  for (const event of ['resume', 'unlock-screen']) {
    powerMonitor.on(event, () => { runtime.lastTick = Date.now(); });
  }

  runtime.lastTick = Date.now();
  setInterval(tick, TICK_MS);

  // The peek window is built on first use rather than at boot, so starting with
  // Windows costs nothing until the first cue is actually due.
  if (!STARTED_AT_LOGIN) wm.openControl();
});

app.on('will-quit', () => {
  releaseShortcuts();
  if (eye) eye.destroy();
  if (wm) wm.destroyAll();
});
