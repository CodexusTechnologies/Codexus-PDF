// Safe bridge between the Codexus PDF interface and the operating system.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('codexusDesktop', {
  saveFile: (name, bytes) => ipcRenderer.invoke('save-file', { name, bytes }),
  onOpenFile: (callback) => ipcRenderer.on('open-file', (_e, payload) => callback(payload)),
  platform: process.platform,
});
