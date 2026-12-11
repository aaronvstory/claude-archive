const fs = require('node:fs');
const path = require('node:path');

function getAppParentDir({ isPackaged, platform = process.platform, exePath, devRoot }) {
  if (!isPackaged) return path.resolve(devRoot);
  const exeDir = path.dirname(path.resolve(exePath));
  // On macOS, exe lives at <parent>/Claude Archive.app/Contents/MacOS/Claude Archive.
  return platform === 'darwin' ? path.resolve(exeDir, '../../..') : exeDir;
}

function normalizeDataDir(dir) {
  const resolved = path.resolve(String(dir));
  if (path.basename(resolved).toLowerCase() === 'libraries') {
    const parent = path.dirname(resolved);
    if (parent && parent !== resolved) return parent;
  }
  return resolved;
}

function readConfiguredDataDir(configFile, baseDir) {
  try {
    if (!fs.existsSync(configFile)) return null;
    const raw = JSON.parse(fs.readFileSync(configFile, 'utf8'));
    const value = typeof raw?.dataDir === 'string' ? raw.dataDir.trim() : '';
    if (!value) return null;
    const resolved = path.isAbsolute(value) ? value : path.resolve(baseDir, value);
    return normalizeDataDir(resolved);
  } catch {
    return null;
  }
}

function resolveDataDir({ envDataDir = '', isPackaged = false, appParentDir, userDataDir }) {
  if (typeof envDataDir === 'string' && envDataDir.trim()) {
    return { dir: normalizeDataDir(envDataDir.trim()), source: 'env', configFile: null };
  }
  const portableConfig = path.join(appParentDir, 'claude-archive.json');
  const fromPortable = readConfiguredDataDir(portableConfig, appParentDir);
  if (fromPortable) {
    return { dir: fromPortable, source: 'portable-config', configFile: portableConfig };
  }
  if (isPackaged) {
    const siblingLibs = path.join(appParentDir, 'libraries');
    try {
      if (fs.existsSync(siblingLibs) && fs.statSync(siblingLibs).isDirectory()) {
        return { dir: path.resolve(appParentDir), source: 'portable-sibling', configFile: portableConfig };
      }
    } catch {}
  }
  const userConfig = path.join(userDataDir, 'config.json');
  const fromUser = readConfiguredDataDir(userConfig, userDataDir);
  if (fromUser) {
    return { dir: fromUser, source: 'user-config', configFile: userConfig };
  }
  return { dir: path.resolve(userDataDir), source: 'default', configFile: userConfig };
}

function isStorageReachable(dir, platform = process.platform, { writable = false } = {}) {
  const resolved = path.resolve(dir);
  if (fs.existsSync(resolved)) {
    try {
      if (!fs.statSync(resolved).isDirectory()) return false;
      if (writable) fs.accessSync(resolved, fs.constants.W_OK);
      return true;
    } catch {
      return false;
    }
  }
  if (platform === 'darwin' && resolved.startsWith('/Volumes/')) {
    const parts = resolved.split('/').filter(Boolean);
    if (parts.length < 2 || !fs.existsSync(`/Volumes/${parts[1]}`)) return false;
  }
  if (platform === 'win32') {
    const root = path.parse(resolved).root;
    if (!root || !fs.existsSync(root)) return false;
  }
  try {
    fs.mkdirSync(resolved, { recursive: true });
    if (writable) fs.accessSync(resolved, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function saveDataDirConfig(configFile, dataDir) {
  const normalized = normalizeDataDir(dataDir);
  const dir = path.dirname(configFile);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${configFile}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify({ dataDir: normalized }, null, 2)}\n`);
  fs.renameSync(tmp, configFile);
  return normalized;
}

module.exports = {
  getAppParentDir,
  normalizeDataDir,
  readConfiguredDataDir,
  resolveDataDir,
  isStorageReachable,
  saveDataDirConfig,
};
