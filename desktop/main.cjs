// Codexus PDF desktop shell for Windows, macOS and Linux.
const { app, BrowserWindow, dialog, ipcMain, Menu, shell, protocol, net } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');

const DIST = path.join(__dirname, '..', 'dist');
let win = null;
const pendingFiles = [];

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

function pdfArgs(argv) {
  return argv.filter((a) => /\.pdf$/i.test(a) && fs.existsSync(a));
}

function sendFile(filePath) {
  if (!win || win.webContents.isLoading()) { pendingFiles.push(filePath); return; }
  const data = fs.readFileSync(filePath);
  win.webContents.send('open-file', { name: path.basename(filePath), data });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 900,
    minHeight: 600,
    title: 'Codexus PDF',
    backgroundColor: '#f6f6f9',
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: process.platform !== 'darwin',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadURL('app://codexus/index.html');
  win.webContents.on('did-finish-load', () => { while (pendingFiles.length) sendFile(pendingFiles.shift()); });
  // Links to the web open in the default browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://')) { e.preventDefault(); shell.openExternal(url); } });
}

function buildMenu() {
  const openPdf = async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'PDF', extensions: ['pdf'] }] });
    if (!r.canceled && r.filePaths[0]) sendFile(r.filePaths[0]);
  };
  const template = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    { label: 'File', submenu: [{ label: 'Open PDF', accelerator: 'CmdOrCtrl+O', click: openPdf }, { type: 'separator' }, process.platform === 'darwin' ? { role: 'close' } : { role: 'quit' }] },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
    { role: 'help', submenu: [{ label: 'Codexus PDF on GitHub', click: () => shell.openExternal('https://github.com/CodexusTechnologies/Codexus-PDF') }] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// One running instance: further launches pass their file to the open window.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    pdfArgs(argv).forEach(sendFile);
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });
  // macOS delivers files through this event.
  app.on('open-file', (e, filePath) => { e.preventDefault(); sendFile(filePath); });

  app.whenReady().then(() => {
    protocol.handle('app', (req) => {
      const { pathname } = new URL(req.url);
      const file = path.normalize(path.join(DIST, decodeURIComponent(pathname)));
      if (!file.startsWith(DIST)) return new Response('Not found', { status: 404 });
      return net.fetch(pathToFileURL(file).toString());
    });
    ipcMain.handle('save-file', async (_e, { name, bytes }) => {
      const ext = path.extname(name).slice(1) || 'pdf';
      const r = await dialog.showSaveDialog(win, { defaultPath: name, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
      if (r.canceled || !r.filePath) return null;
      fs.writeFileSync(r.filePath, Buffer.from(bytes));
      return r.filePath;
    });
    buildMenu();
    createWindow();
    pdfArgs(process.argv).forEach(sendFile);
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
