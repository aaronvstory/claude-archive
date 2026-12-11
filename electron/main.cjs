const { app, BrowserWindow, Menu, shell, dialog, ipcMain, screen } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

app.setName('Claude Archive');
process.env.CLAUDE_ARCHIVE_VERSION = app.getVersion();

let win = null;
let serverHandle = null;
let serverUrl = null;
let closeAllLibrariesFn = null;

const stateFile = () => path.join(app.getPath('userData'), 'window-state.json');

function loadWindowState() {
  const defaults = { width: 1440, height: 920, maximized: false };
  try {
    const raw = JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
    const width = Math.max(960, Math.min(3840, Number(raw.width) || defaults.width));
    const height = Math.max(640, Math.min(2160, Number(raw.height) || defaults.height));
    const out = { width, height, maximized: !!raw.maximized };
    if (Number.isFinite(raw.x) && Number.isFinite(raw.y)) {
      const visible = screen.getAllDisplays().some((d) => {
        const b = d.workArea;
        return raw.x + 80 >= b.x && raw.x <= b.x + b.width - 80
          && raw.y + 80 >= b.y && raw.y <= b.y + b.height - 80;
      });
      if (visible) { out.x = raw.x; out.y = raw.y; }
    }
    return out;
  } catch {
    return defaults;
  }
}

let saveStateTimer = null;
function saveWindowState(targetWin) {
  if (!targetWin || targetWin.isDestroyed()) return;
  try {
    const maximized = targetWin.isMaximized();
    const bounds = maximized ? targetWin.getNormalBounds() : targetWin.getBounds();
    const file = stateFile();
    const tmp = `${file}.tmp`;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify({ ...bounds, maximized }));
    fs.renameSync(tmp, file);
  } catch {}
}

function scheduleSaveWindowState(targetWin) {
  clearTimeout(saveStateTimer);
  saveStateTimer = setTimeout(() => saveWindowState(targetWin), 400);
}

function sendMenu(action) {
  if (win && !win.isDestroyed()) win.webContents.send('menu:action', action);
}

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const revealLabel = isMac ? 'Open Libraries Folder in Finder' : 'Open Libraries Folder in Explorer';
  const template = [
    ...(isMac ? [{
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'Import Archive…', accelerator: 'CmdOrCtrl+I', click: () => sendMenu('import') },
        { label: 'Switch Archive…', accelerator: 'CmdOrCtrl+Shift+A', click: () => sendMenu('switch-archive') },
        { type: 'separator' },
        { label: revealLabel, click: () => sendMenu('open-data-dir') },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
        { type: 'separator' },
        { label: 'Search Archives', accelerator: 'CmdOrCtrl+Shift+F', click: () => sendMenu('search') },
        { label: 'Command Palette', accelerator: 'CmdOrCtrl+K', click: () => sendMenu('palette') },
      ],
    },
    {
      label: 'View',
      submenu: [
        { label: 'Toggle Sidebar', accelerator: 'CmdOrCtrl+\\', click: () => sendMenu('toggle-sidebar') },
        { label: 'Toggle Theme', accelerator: 'CmdOrCtrl+Shift+T', click: () => sendMenu('toggle-theme') },
        { type: 'separator' },
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        ...(isMac ? [{ type: 'separator' }, { role: 'front' }] : [{ role: 'close' }]),
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function bootServer() {
  const modUrl = pathToFileURL(path.join(__dirname, '..', 'server.mjs')).href;
  const mod = await import(modUrl);
  closeAllLibrariesFn = mod.closeAllLibraries;
  const dataDir = process.env.CLAUDE_ARCHIVE_DATA_DIR || app.getPath('userData');
  const res = await mod.startServer({
    port: Number(process.env.PORT || 4173),
    host: '127.0.0.1',
    open: false,
    dataDir,
    onReveal: (targetPath, { openFolder } = {}) => {
      if (openFolder) shell.openPath(targetPath);
      else shell.showItemInFolder(targetPath);
    },
  });
  serverHandle = res.server;
  serverUrl = res.url;
  return res.url;
}

async function createWindow(url) {
  const st = loadWindowState();
  const iconPath = path.join(__dirname, '..', 'build', 'icon.png');
  win = new BrowserWindow({
    width: st.width,
    height: st.height,
    ...(Number.isFinite(st.x) ? { x: st.x, y: st.y } : {}),
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#121110',
    title: 'Claude Archive',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: process.platform === 'darwin' ? { x: 14, y: 14 } : undefined,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      additionalArguments: [`--ca-version=${app.getVersion()}`],
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  if (st.maximized) win.maximize();
  win.once('ready-to-show', () => win?.show());
  win.on('resize', () => scheduleSaveWindowState(win));
  win.on('move', () => scheduleSaveWindowState(win));
  win.on('close', () => { clearTimeout(saveStateTimer); saveWindowState(win); });
  win.on('closed', () => { win = null; });
  win.webContents.on('will-navigate', (event, target) => {
    if (serverUrl && target.startsWith(serverUrl)) return;
    event.preventDefault();
    if (/^https?:/.test(target)) shell.openExternal(target);
  });
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:/.test(target)) shell.openExternal(target);
    return { action: 'deny' };
  });
  await win.loadURL(url);
}

function assertLocalSender(event) {
  const url = event?.senderFrame?.url || '';
  if (!serverUrl || !url.startsWith(serverUrl)) {
    throw new Error('Blocked IPC from untrusted origin');
  }
}

function registerIpc() {
  ipcMain.handle('dialog:pick-files', async (event) => {
    assertLocalSender(event);
    const res = await dialog.showOpenDialog(win, {
      title: 'Choose Claude Export Files',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Claude Export Files', extensions: ['zip', 'json'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    return res.canceled ? [] : res.filePaths;
  });
  ipcMain.handle('dialog:pick-folder', async (event) => {
    assertLocalSender(event);
    const res = await dialog.showOpenDialog(win, {
      title: 'Choose Export or Library Folder',
      properties: ['openDirectory'],
    });
    return res.canceled ? null : (res.filePaths[0] || null);
  });
  ipcMain.handle('shell:open-data-dir', async (event) => {
    assertLocalSender(event);
    const dataDir = process.env.CLAUDE_ARCHIVE_DATA_DIR || app.getPath('userData');
    const libsDir = path.join(dataDir, 'libraries');
    fs.mkdirSync(libsDir, { recursive: true });
    await shell.openPath(libsDir);
    return libsDir;
  });
}

function shutdownServer() {
  try { closeAllLibrariesFn?.(); } catch {}
  try { serverHandle?.close(); } catch {}
  serverHandle = null;
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });

  app.whenReady().then(async () => {
    try {
      buildMenu();
      registerIpc();
      const url = await bootServer();
      await createWindow(url);
    } catch (err) {
      dialog.showErrorBox('Claude Archive', err.message || String(err));
      app.quit();
    }
    app.on('activate', () => {
      if (!win && serverUrl) createWindow(serverUrl);
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      shutdownServer();
      app.quit();
    }
  });

  app.on('before-quit', () => {
    shutdownServer();
  });
}
