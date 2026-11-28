// Folio PDF — Electron main process
const { app, BrowserWindow, ipcMain, dialog, Menu, protocol, shell } = require('electron');
const path = require('path');
const fs = require('fs/promises');

const isMac = process.platform === 'darwin';
const SRC = path.join(__dirname, 'src');
const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.wasm': 'application/wasm', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.bcmap': 'application/octet-stream', '.pfb': 'application/octet-stream', '.ttf': 'font/ttf', '.icc': 'application/octet-stream',
};

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

let win = null;
let dirty = false;
let lastDir = null;
let pending = [];
const approvedWrites = new Set();

const isOpenable = f => /\.(pdf|png|jpe?g|webp)$/i.test(f);
const mimeOf = f => (/\.pdf$/i.test(f) ? 'application/pdf' : /\.jpe?g$/i.test(f) ? 'image/jpeg' : /\.webp$/i.test(f) ? 'image/webp' : 'image/png');

async function readFiles(paths) {
  const out = [];
  for (const p of paths) {
    try {
      const buf = await fs.readFile(p);
      out.push({ name: path.basename(p), path: p, type: mimeOf(p), data: new Uint8Array(buf) });
    } catch (e) { /* unreadable file: skip */ }
  }
  return out;
}

function sendFiles(paths) {
  paths = paths.filter(isOpenable);
  if (!paths.length) return;
  if (win && !win.webContents.isLoading()) {
    readFiles(paths).then(files => files.length && win.webContents.send('open-files', files));
    if (win.isMinimized()) win.restore();
    win.focus();
  } else pending.push(...paths);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1320, height: 880, minWidth: 760, minHeight: 520,
    title: 'Folio PDF',
    backgroundColor: '#e6e7eb',
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 14, y: 18 },
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true },
  });
  win.loadURL('app://local/index.html');
  win.webContents.on('did-finish-load', () => { const p = pending; pending = []; sendFiles(p); });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://')) e.preventDefault(); });
  win.on('close', e => {
    if (!dirty) return;
    const r = dialog.showMessageBoxSync(win, {
      type: 'warning', buttons: ['Cancel', 'Close without saving'], defaultId: 0, cancelId: 0,
      message: 'You have unsaved changes', detail: 'Your edits will be lost if you close without saving.',
    });
    if (r === 0) e.preventDefault();
  });
  win.on('closed', () => { win = null; });
}

function buildMenu() {
  const send = cmd => () => win && win.webContents.send('menu', cmd);
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'Open…', accelerator: 'CmdOrCtrl+O', click: send('open') },
        { label: 'Add PDFs or Images…', accelerator: 'CmdOrCtrl+Shift+O', click: send('addpdf') },
        { label: 'New Blank Document', accelerator: 'CmdOrCtrl+N', click: send('new') },
        { type: 'separator' },
        { label: 'Save', accelerator: 'CmdOrCtrl+S', click: send('save') },
        { label: 'Save As…', accelerator: 'CmdOrCtrl+Shift+S', click: send('saveas') },
        { label: 'Compress…', accelerator: 'CmdOrCtrl+Alt+C', click: send('compress') },
        { label: 'Extract Selected Pages…', accelerator: 'CmdOrCtrl+E', click: send('extract') },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { label: 'Undo', accelerator: 'CmdOrCtrl+Z', click: send('undo') },
        { label: 'Redo', accelerator: isMac ? 'Cmd+Shift+Z' : 'Ctrl+Y', click: send('redo') },
        { type: 'separator' },
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' },
        { label: 'Select All', accelerator: 'CmdOrCtrl+A', click: send('selectall') },
      ],
    },
    {
      label: 'View',
      submenu: [
        { label: 'Zoom In', accelerator: 'CmdOrCtrl+=', click: send('zoomin') },
        { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: send('zoomout') },
        { label: 'Fit Width', accelerator: 'CmdOrCtrl+0', click: send('fit') },
        { type: 'separator' },
        { label: 'Organise Pages', accelerator: 'CmdOrCtrl+G', click: send('organise') },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { role: 'toggleDevTools' },
      ],
    },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// --- IPC -------------------------------------------------------------------
ipcMain.handle('open', async (e, kind, multi) => {
  const filters = kind === 'image'
    ? [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
    : kind === 'any'
      ? [{ name: 'PDFs and images', extensions: ['pdf', 'png', 'jpg', 'jpeg', 'webp'] }]
      : [{ name: 'PDF documents', extensions: ['pdf'] }];
  const r = await dialog.showOpenDialog(win, {
    properties: ['openFile', ...(multi ? ['multiSelections'] : [])], filters,
    ...(lastDir ? { defaultPath: lastDir } : {}),
  });
  if (r.canceled || !r.filePaths.length) return [];
  lastDir = path.dirname(r.filePaths[0]);
  return readFiles(r.filePaths);
});

ipcMain.handle('save-dialog', async (e, name) => {
  const r = await dialog.showSaveDialog(win, {
    defaultPath: path.join(lastDir || app.getPath('documents'), name || 'document.pdf'),
    filters: [{ name: 'PDF document', extensions: ['pdf'] }],
  });
  if (r.canceled || !r.filePath) return null;
  let p = r.filePath;
  if (!/\.pdf$/i.test(p)) p += '.pdf';
  lastDir = path.dirname(p);
  approvedWrites.add(p);
  return p;
});

ipcMain.handle('write', async (e, p, data) => {
  if (!approvedWrites.has(p)) throw new Error('Choose where to save first.');
  await fs.writeFile(p, Buffer.from(data));
  return true;
});

ipcMain.on('dirty', (e, d) => { dirty = !!d; if (win && isMac) win.setDocumentEdited(dirty); });
ipcMain.on('title', (e, t) => { if (win) win.setTitle(String(t)); });

// --- App lifecycle ---------------------------------------------------------
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (e, argv) => sendFiles(argv.slice(1)));
  app.on('open-file', (e, file) => { e.preventDefault(); sendFiles([file]); }); // macOS: Finder "Open with"

  app.whenReady().then(() => {
    protocol.handle('app', async req => {
      const u = new URL(req.url);
      const file = path.normalize(path.join(SRC, decodeURIComponent(u.pathname)));
      if (!file.startsWith(SRC)) return new Response('Not found', { status: 404 });
      try {
        const body = await fs.readFile(file);
        return new Response(body, { headers: { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' } });
      } catch { return new Response('Not found', { status: 404 }); }
    });
    buildMenu();
    pending.push(...process.argv.slice(app.isPackaged ? 1 : 2).filter(isOpenable));
    createWindow();
    app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
  });

  app.on('window-all-closed', () => { if (!isMac) app.quit(); });
}
