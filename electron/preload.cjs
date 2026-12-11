const { contextBridge, ipcRenderer } = require('electron');

const verArg = process.argv.find((a) => a.startsWith('--ca-version='));
const appVersion = verArg ? verArg.slice('--ca-version='.length) : '2.0.0';

contextBridge.exposeInMainWorld('claudeArchive', {
  isDesktop: true,
  platform: process.platform,
  version: appVersion,
  pickFiles: () => ipcRenderer.invoke('dialog:pick-files'),
  pickFolder: () => ipcRenderer.invoke('dialog:pick-folder'),
  openDataDir: () => ipcRenderer.invoke('shell:open-data-dir'),
  onMenuAction: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const handler = (_event, action) => cb(action);
    ipcRenderer.on('menu:action', handler);
    return () => ipcRenderer.removeListener('menu:action', handler);
  },
});
