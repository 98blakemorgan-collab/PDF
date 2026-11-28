// Bridge between the sandboxed UI and the main process (file dialogs, saving).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  platform: process.platform,
  open: (kind, multi) => ipcRenderer.invoke('open', kind, multi),
  saveDialog: name => ipcRenderer.invoke('save-dialog', name),
  write: (path, data) => ipcRenderer.invoke('write', path, data),
  setDirty: d => ipcRenderer.send('dirty', d),
  setTitle: t => ipcRenderer.send('title', t),
  onFiles: cb => ipcRenderer.on('open-files', (e, files) => cb(files)),
  onMenu: cb => ipcRenderer.on('menu', (e, cmd) => cb(cmd)),
});
