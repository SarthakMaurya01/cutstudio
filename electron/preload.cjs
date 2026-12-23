const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('CutStudioDesktop', {
  platform: process.platform,
  saveVideo: (fileName, base64) => ipcRenderer.invoke('save-video', { fileName, base64 }),
  saveFileDialog: (fileName, base64) => ipcRenderer.invoke('save-file-dialog', { fileName, base64 }),
});
