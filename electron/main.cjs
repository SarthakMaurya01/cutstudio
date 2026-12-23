const { app, BrowserWindow, dialog, shell, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

let win;

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#08080c',
    title: 'CutStudio — YouTube Video Editor',
    autoHideMenuBar: true,
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http')) shell.openExternal(url);
    return { action: 'deny' };
  });

  win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// Save exported video blob (base64 from renderer) to user's Downloads / chosen location
ipcMain.handle('save-video', async (_event, { fileName, base64 }) => {
  const downloads = app.getPath('downloads');
  const target = path.join(downloads, fileName || 'cutstudio-video.mp4');
  try {
    fs.writeFileSync(target, Buffer.from(base64, 'base64'));
    return { ok: true, path: target };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
});

ipcMain.handle('save-file-dialog', async (_event, { fileName, base64 }) => {
  const result = await dialog.showSaveDialog(win, {
    defaultPath: fileName || 'cutstudio-video.mp4',
    filters: [{ name: 'Video', extensions: ['mp4', 'webm'] }],
  });
  if (result.canceled || !result.filePath) return { ok: false, canceled: true };
  try {
    fs.writeFileSync(result.filePath, Buffer.from(base64, 'base64'));
    return { ok: true, path: result.filePath };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
});
