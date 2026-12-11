const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('claudeArchive', {
  isDesktop: true,
  platform: process.platform,
  version: process.env.CLAUDE_ARCHIVE_VERSION || '2.0.0',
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
