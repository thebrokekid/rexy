'use strict';

const { contextBridge, ipcRenderer } = require('electron');

/** The camera window can send numbers and receive "stop". It never sends pictures. */
contextBridge.exposeInMainWorld('rexyEye', {
  sample: (s) => ipcRenderer.send('eye:sample', s),
  status: (s) => ipcRenderer.send('eye:status', s),
  onStop: (fn) => ipcRenderer.on('eye:stop', () => fn()),
});
