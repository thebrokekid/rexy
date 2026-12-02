'use strict';

const { contextBridge, ipcRenderer } = require('electron');

/**
 * The only bridge between the dino windows and the main process.
 * Renderers get a fixed, named API -- no ipcRenderer, no node, no remote.
 */
const on = (channel) => (handler) => {
  const wrapped = (_event, payload) => handler(payload);
  ipcRenderer.on(channel, wrapped);
  return () => ipcRenderer.removeListener(channel, wrapped);
};

contextBridge.exposeInMainWorld('eyeplus', {
  // pushed from main
  onCue: on('cue:show'),
  onNudge: on('nudge:show'),
  onBreakTick: on('break:tick'),
  onBreakEnd: on('break:end'),
  onFocusTick: on('focus:tick'),
  onFocusEnd: on('focus:end'),
  onState: on('state:update'),
  onDismiss: on('window:dismiss'),

  // sent to main
  respond: (outcome) => ipcRenderer.send('nudge:respond', outcome),
  startBreakNow: () => ipcRenderer.send('break:start'),
  skipBreak: () => ipcRenderer.send('break:skip'),
  startFocus: (minutes) => ipcRenderer.send('focus:start', minutes),
  stopFocus: () => ipcRenderer.send('focus:stop'),
  extendFocus: (minutes) => ipcRenderer.send('focus:extend', minutes),
  pause: (minutes) => ipcRenderer.send('app:pause', minutes),
  resume: () => ipcRenderer.send('app:resume'),
  setPower: (on) => ipcRenderer.send('app:power', on),
  setHover: (isOver) => ipcRenderer.send('window:hover', isOver),
  openControl: () => ipcRenderer.send('window:control'),
  closeControl: () => ipcRenderer.send('window:close-control'),
  minimizeControl: () => ipcRenderer.send('window:minimize-control'),
  quit: () => ipcRenderer.send('app:quit'),

  // request/response
  getState: () => ipcRenderer.invoke('state:get'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (patch) => ipcRenderer.invoke('settings:save', patch),
  calibrateEye: () => ipcRenderer.invoke('eye:calibrate'),
  previewCue: () => ipcRenderer.invoke('preview:cue'),
  previewNudge: (level) => ipcRenderer.invoke('preview:nudge', level),
});
