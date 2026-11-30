'use strict';

const path = require('path');
const { BrowserWindow, screen } = require('electron');

const RENDERER = path.join(__dirname, '..', 'renderer');
const PRELOAD = path.join(__dirname, '..', 'preload', 'preload.js');

const webPrefs = () => ({
  preload: PRELOAD,
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: false,
  // Hidden windows are genuinely idle here -- nothing needs to keep animating
  // off-screen -- so let Chromium throttle them and save the power.
  backgroundThrottling: true,
});

/** Shared shape for the floating, non-interfering dino windows. */
const overlayOpts = (extra) => ({
  frame: false,
  transparent: true,
  backgroundColor: '#00000000',
  resizable: false,
  movable: false,
  minimizable: false,
  maximizable: false,
  skipTaskbar: true,
  hasShadow: false,
  alwaysOnTop: true,
  show: false,
  webPreferences: webPrefs(),
  ...extra,
});

const PEEK = { width: 430, height: 300 };
const TOAST = { 1: { width: 430, height: 250 }, 2: { width: 600, height: 330 } };
const DRAGON = { width: 300, height: 108 };

class WindowManager {
  constructor() {
    this.peek = null;
    this.toast = null;
    this.dragon = null;
    this.control = null;
    this.takeovers = [];
    this.peekHideTimer = null;
  }

  /* ---------------- ambient peek ---------------- */

  ensurePeek() {
    if (this.peek && !this.peek.isDestroyed()) return this.peek;
    this.peek = new BrowserWindow(overlayOpts({ ...PEEK, focusable: false }));
    this.peek.setAlwaysOnTop(true, 'screen-saver');
    this.peek.setIgnoreMouseEvents(true); // never in the way of a click
    this.peek.loadFile(path.join(RENDERER, 'peek', 'index.html'));
    return this.peek;
  }

  positionAtEdge(win, size, edge, margin = 26) {
    const { workArea } = screen.getPrimaryDisplay();
    const right = workArea.x + workArea.width - size.width - margin;
    const left = workArea.x + margin;
    const bottom = workArea.y + workArea.height - size.height - margin;
    const top = workArea.y + margin;
    const spot = {
      'bottom-right': [right, bottom],
      'bottom-left': [left, bottom],
      'top-right': [right, top],
      'top-left': [left, top],
    }[edge] || [right, bottom];
    win.setBounds({ x: Math.round(spot[0]), y: Math.round(spot[1]), ...size });
  }

  showCue(cue, visibleMs, settings) {
    const win = this.ensurePeek();
    this.positionAtEdge(win, PEEK, settings.peekEdge);
    win.webContents.send('cue:show', { ...cue, visibleMs, dinoName: settings.dinoName });
    win.showInactive();
    clearTimeout(this.peekHideTimer);
    // Wait out the exit animation before actually hiding.
    this.peekHideTimer = setTimeout(() => this.hidePeek(), visibleMs + 500);
  }

  hidePeek() {
    clearTimeout(this.peekHideTimer);
    if (this.peek && !this.peek.isDestroyed() && this.peek.isVisible()) this.peek.hide();
  }

  /* ---------------- break nudge (levels 1 and 2) ---------------- */

  ensureToast() {
    if (this.toast && !this.toast.isDestroyed()) return this.toast;
    // Focusable so clicks register, but only ever shown with showInactive() so
    // it never steals a keystroke mid-sentence.
    this.toast = new BrowserWindow(overlayOpts({ ...TOAST[1], focusable: true }));
    this.toast.setAlwaysOnTop(true, 'screen-saver');
    this.toast.loadFile(path.join(RENDERER, 'toast', 'index.html'));
    this.toast.on('close', (e) => { e.preventDefault(); this.toast.hide(); });
    return this.toast;
  }

  showNudge(payload, settings) {
    const win = this.ensureToast();
    const size = TOAST[payload.level] || TOAST[1];
    if (payload.level >= 2) {
      const { workArea } = screen.getPrimaryDisplay();
      win.setBounds({
        x: Math.round(workArea.x + (workArea.width - size.width) / 2),
        y: Math.round(workArea.y + workArea.height - size.height - 70),
        ...size,
      });
    } else {
      this.positionAtEdge(win, size, settings.peekEdge);
    }
    win.webContents.send('nudge:show', payload);
    win.showInactive();
  }

  hideToast() {
    if (this.toast && !this.toast.isDestroyed() && this.toast.isVisible()) {
      this.toast.webContents.send('window:dismiss');
      setTimeout(() => {
        if (this.toast && !this.toast.isDestroyed()) this.toast.hide();
      }, 380);
    }
  }

  /* ---------------- takeover (level 3) ---------------- */

  showTakeover(payload, settings) {
    this.closeTakeover();
    const displays = settings.takeoverAllDisplays
      ? screen.getAllDisplays()
      : [screen.getPrimaryDisplay()];

    this.takeovers = displays.map((display, index) => {
      const win = new BrowserWindow({
        ...display.bounds,
        frame: false,
        transparent: false,
        backgroundColor: '#FFF6E5',
        resizable: false,
        movable: false,
        skipTaskbar: true,
        alwaysOnTop: true,
        show: false,
        fullscreenable: false,
        webPreferences: webPrefs(),
      });
      win.setAlwaysOnTop(true, 'screen-saver');
      win.loadFile(path.join(RENDERER, 'takeover', 'index.html'));
      win.webContents.once('did-finish-load', () => {
        win.webContents.send('nudge:show', { ...payload, isPrimary: index === 0 });
        win.show();
        // Only the primary takes focus, so Esc and Space land somewhere sensible.
        if (index === 0) win.focus();
      });
      return win;
    });
  }

  tickTakeover(payload) {
    for (const win of this.takeovers) {
      if (!win.isDestroyed()) win.webContents.send('break:tick', payload);
    }
  }

  endTakeover(payload) {
    for (const win of this.takeovers) {
      if (!win.isDestroyed()) win.webContents.send('break:end', payload);
    }
    setTimeout(() => this.closeTakeover(), 1400); // let the celebration play
  }

  closeTakeover() {
    for (const win of this.takeovers) if (!win.isDestroyed()) win.destroy();
    this.takeovers = [];
  }

  get takeoverOpen() {
    return this.takeovers.length > 0;
  }

  /* ---------------- focus dragon ---------------- */

  showDragon(settings) {
    if (!this.dragon || this.dragon.isDestroyed()) {
      this.dragon = new BrowserWindow(overlayOpts({ ...DRAGON, focusable: false }));
      this.dragon.setAlwaysOnTop(true, 'screen-saver');
      // forward:true keeps mouse move events flowing so the renderer can tell
      // us when the pointer is over the dragon itself and make it clickable.
      this.dragon.setIgnoreMouseEvents(true, { forward: true });
      this.dragon.loadFile(path.join(RENDERER, 'dragon', 'index.html'));
    }
    const { workArea } = screen.getPrimaryDisplay();
    this.dragon.setBounds({
      x: Math.round(workArea.x + (workArea.width - DRAGON.width) / 2),
      y: Math.round(workArea.y + 8),
      ...DRAGON,
    });
    this.dragon.showInactive();
  }

  setDragonInteractive(isOver) {
    if (!this.dragon || this.dragon.isDestroyed()) return;
    this.dragon.setIgnoreMouseEvents(!isOver, { forward: true });
  }

  updateDragon(payload) {
    if (this.dragon && !this.dragon.isDestroyed()) {
      this.dragon.webContents.send('focus:tick', payload);
    }
  }

  endDragon(payload) {
    if (!this.dragon || this.dragon.isDestroyed()) return;
    this.dragon.webContents.send('focus:end', payload);
    setTimeout(() => this.hideDragon(), 2600);
  }

  hideDragon() {
    if (this.dragon && !this.dragon.isDestroyed()) {
      this.dragon.setIgnoreMouseEvents(true, { forward: true });
      this.dragon.hide();
    }
  }

  /* ---------------- control room ---------------- */

  openControl() {
    if (this.control && !this.control.isDestroyed()) {
      if (this.control.isMinimized()) this.control.restore();
      this.control.show();
      this.control.focus();
      return this.control;
    }
    this.control = new BrowserWindow({
      width: 1060,
      height: 780,
      minWidth: 900,
      minHeight: 660,
      frame: false,
      backgroundColor: '#FFF6E5',
      show: false,
      webPreferences: webPrefs(),
    });
    this.control.loadFile(path.join(RENDERER, 'control', 'index.html'));
    this.control.once('ready-to-show', () => this.control.show());
    // Closing frees the renderer entirely rather than parking it hidden. The
    // control room is open for seconds a day; keeping it resident costs ~90MB
    // around the clock. Reopening from the tray takes a moment instead.
    this.control.on('closed', () => { this.control = null; });
    return this.control;
  }

  broadcastState(state) {
    for (const win of [this.control, this.dragon]) {
      if (win && !win.isDestroyed()) win.webContents.send('state:update', state);
    }
  }

  destroyAll() {
    this.closeTakeover();
    for (const win of [this.peek, this.toast, this.dragon, this.control]) {
      if (win && !win.isDestroyed()) win.destroy();
    }
  }
}

module.exports = WindowManager;
