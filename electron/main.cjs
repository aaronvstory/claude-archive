const { app, BrowserWindow, shell, dialog } = require('electron');
const { spawn } = require('node:child_process');
const path = require('node:path');

let win = null;
let server = null;
let serverUrl = null;

function startServer() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.CLAUDE_ARCHIVE_NODE || 'node', ['--experimental-sqlite', 'server.mjs', '--port', '4173'], {
      cwd: path.join(__dirname, '..'),
      env: { ...process.env, PORT: '4173' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    server = child;
    let output = '';
    const onData = (buf) => {
      output += buf.toString();
      const m = output.match(/https?:\/\/127\.0\.0\.1:(\d+)\//);
      if (m && !serverUrl) {
        serverUrl = `http://127.0.0.1:${m[1]}/`;
        resolve(serverUrl);
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', (buf) => { output += buf.toString(); });
    child.once('error', (err) => {
      if (!serverUrl) reject(new Error(`Could not start the archive server. Is Node installed?\n\n${err.message}`));
    });
    child.once('exit', (code) => {
      if (!serverUrl) reject(new Error(`The archive server exited (code ${code}).\n\n${output.slice(-800)}`));
      server = null;
    });
    setTimeout(() => {
      if (!serverUrl) reject(new Error(`Timed out starting the archive server.\n\n${output.slice(-800)}`));
    }, 15000);
  });
}

async function createWindow(url) {
  win = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 900,
    minHeight: 620,
    backgroundColor: '#121110',
    titleBarStyle: 'default',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.loadURL(url);
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:/.test(target)) shell.openExternal(target);
    return { action: 'deny' };
  });
  win.on('closed', () => { win = null; });
}

app.whenReady().then(async () => {
  try {
    const url = await startServer();
    await createWindow(url);
  } catch (err) {
    dialog.showErrorBox('Claude Archive', err.message);
    app.quit();
  }
  app.on('activate', () => {
    if (!win && serverUrl) createWindow(serverUrl);
  });
});

app.on('window-all-closed', () => {
  if (server) server.kill('SIGTERM');
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  if (server) server.kill('SIGTERM');
});
