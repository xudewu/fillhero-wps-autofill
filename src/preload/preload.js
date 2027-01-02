'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

async function call(channel, payload) {
  const res = await ipcRenderer.invoke(channel, payload);
  if (!res || !res.ok) {
    const info = (res && res.error) || { message: '操作失败，请重试。', kind: 'error', code: null };
    const err = new Error(info.message);
    err.kind = info.kind;
    err.code = info.code;
    throw err;
  }
  return res.data;
}

contextBridge.exposeInMainWorld('api', {
  getState: () => call('app:getState'),

  saveSettings: (payload) => call('settings:save', payload),
  getCliStatus: () => call('cli:getStatus'),
  reloadCliSpec: () => call('cli:reloadSpec'),
  retryCliDownload: () => call('cli:retryDownload'),
  onCliStatus: (cb) => {
    const listener = (_event, st) => {
      try {
        cb(st);
      } catch (_) {
        /* ignore */
      }
    };
    ipcRenderer.on('cli:status', listener);
    return () => ipcRenderer.removeListener('cli:status', listener);
  },
  getWatchStatus: () => call('folderwatch:getState'),
  pickWatchFolder: () => call('folderwatch:pickFolder'),
  setWatchConfig: (payload) => call('folderwatch:setConfig', payload),
  scanWatchNow: () => call('folderwatch:scanNow'),
  onWatchStatus: (cb) => {
    const listener = (_event, st) => {
      try {
        cb(st);
      } catch (_) {
        /* ignore */
      }
    };
    ipcRenderer.on('watch:status', listener);
    return () => ipcRenderer.removeListener('watch:status', listener);
  },
  testConnection: () => call('auth:test'),

  getLoginState: () => call('login:getState'),
  startLogin: () => call('login:start'),
  cancelLogin: () => call('login:cancel'),
  openLoginExternal: () => call('login:openExternal'),
  openLoginEmbedded: () => call('login:openEmbedded'),
  refreshLogin: () => call('login:refresh'),
  logout: () => call('login:logout'),
  onLoginStatus: (cb) => {
    const listener = (_event, st) => {
      try {
        cb(st);
      } catch (_) {
        /* ignore */
      }
    };
    ipcRenderer.on('auth:status', listener);
    return () => ipcRenderer.removeListener('auth:status', listener);
  },

  analyzeScheme: (payload) => call('scheme:analyze', payload),
  inspectScheme: (payload) => call('scheme:inspect', payload),
  saveScheme: (scheme) => call('scheme:save', scheme),
  deleteScheme: (id) => call('scheme:delete', { id }),
  duplicateScheme: (id) => call('scheme:duplicate', { id }),

  generateTemplate: (payload) => call('template:generate', payload),
  pickTemplateFile: () => call('template:pickFile'),
  previewImport: (payload) => call('template:previewImport', payload),
  executeImport: (payload) => call('template:executeImport', payload),

  clearHistory: () => call('history:clear'),

  getUpdateState: () => call('update:getState'),
  checkForUpdates: () => call('update:check'),
  downloadUpdate: () => call('update:download'),
  installUpdate: () => call('update:install'),
  setAutoCheckUpdates: (enabled) => call('update:setAutoCheck', { enabled: !!enabled }),
  setUpdateNet: (net) => call('update:setNet', { net }),
  probeUpdateSources: () => call('update:probeSources'),
  onUpdateStatus: (cb) => {
    const listener = (_event, st) => {
      try {
        cb(st);
      } catch (_) {
        /* ignore */
      }
    };
    ipcRenderer.on('update:status', listener);
    return () => ipcRenderer.removeListener('update:status', listener);
  },

  openExternal: (url) => call('shell:openExternal', { url }),
  showItemInFolder: (path) => call('shell:showItemInFolder', { path }),
  openPath: (path) => call('shell:openPath', { path }),

  getFilePath: (file) => {
    try {
      if (webUtils && typeof webUtils.getPathForFile === 'function') return webUtils.getPathForFile(file);
    } catch (_) {
      /* ignore */
    }
    return (file && file.path) || '';
  },
});
