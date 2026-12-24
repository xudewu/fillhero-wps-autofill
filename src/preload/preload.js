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
