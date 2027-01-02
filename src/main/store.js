'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { buildSeedScheme } = require('../shared/seed');
const { normalizeStyleSpec } = require('../shared/styleSpec');
const { normalizeUpdateNet, DEFAULT_UPDATE_NET } = require('./fastDownload');

const DEFAULT_SETTINGS = {
  apiBase: 'https://www.kdocs.cn',
  autoCheckUpdates: true,
  endpoints: null,
  watchFolder: '',
  watchEnabled: false,
  watchSkipExisting: true,
  updateNet: { ...DEFAULT_UPDATE_NET },
};

function createCipher(safeStorage) {
  let strong = false;
  try {
    strong = !!(safeStorage && safeStorage.isEncryptionAvailable());
  } catch (_) {
    strong = false;
  }
  return {
    strong,
    encrypt(plain) {
      if (!plain) return '';
      if (strong) {
        return 'enc:' + safeStorage.encryptString(String(plain)).toString('base64');
      }
      return 'b64:' + Buffer.from(String(plain), 'utf8').toString('base64');
    },
    decrypt(value) {
      if (!value) return '';
      try {
        if (value.startsWith('enc:')) {
          if (!strong) return '';
          return safeStorage.decryptString(Buffer.from(value.slice(4), 'base64'));
        }
        if (value.startsWith('b64:')) {
          return Buffer.from(value.slice(4), 'base64').toString('utf8');
        }
      } catch (_) {
        return '';
      }
      return '';
    },
  };
}

class Store {
  constructor({ dir, cipher }) {
    this.dir = dir;
    this.file = path.join(dir, 'config.json');
    this.cipher = cipher || createCipher(null);
    this.data = null;
    this.load();
  }

  defaults() {
    const now = Date.now();
    return {
      version: 1,
      settings: { ...DEFAULT_SETTINGS },
      auth: {
        loggedIn: false,
        loggedInAt: 0,
      },
      schemes: [buildSeedScheme()],
      history: [],
      createdAt: now,
      updatedAt: now,
    };
  }

  load() {
    try {
      if (fs.existsSync(this.file)) {
        const raw = fs.readFileSync(this.file, 'utf8');
        const parsed = JSON.parse(raw);
        const def = this.defaults();
        const rawS = parsed.settings || {};
        // 白名单合并：只保留有效设置，清理旧版企业版字段（appId/appSecretEnc/redirectUri/scopes）、
        // AirScript 字段（webhookUrl/scriptTokenEnc）及残留的 openapi.wps.cn 接口地址。
        const settings = {
          apiBase: DEFAULT_SETTINGS.apiBase,
          autoCheckUpdates: rawS.autoCheckUpdates !== false,
          endpoints: null,
          watchFolder: typeof rawS.watchFolder === 'string' ? rawS.watchFolder.trim() : '',
          watchEnabled: rawS.watchEnabled === true,
          watchSkipExisting: rawS.watchSkipExisting !== false,
          updateNet: normalizeUpdateNet(rawS.updateNet),
        };
        this.data = {
          ...def,
          ...parsed,
          settings,
          auth: { ...def.auth, ...(parsed.auth || {}) },
          schemes: Array.isArray(parsed.schemes) ? parsed.schemes : def.schemes,
          history: Array.isArray(parsed.history) ? parsed.history : [],
        };
        const keysChanged = Object.keys(rawS).some((k) => !Object.prototype.hasOwnProperty.call(settings, k)) || rawS.apiBase !== DEFAULT_SETTINGS.apiBase;
        if (keysChanged) this.save();
        return;
      }
    } catch (err) {
      // 配置损坏时备份后重新初始化，避免应用无法启动
      try {
        if (fs.existsSync(this.file)) {
          fs.copyFileSync(this.file, `${this.file}.broken-${Date.now()}`);
        }
      } catch (_) {
        /* ignore */
      }
    }
    this.data = this.defaults();
    this.save();
  }

  save() {
    fs.mkdirSync(this.dir, { recursive: true });
    this.data.updatedAt = Date.now();
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
    fs.renameSync(tmp, this.file);
  }

  /* ---------------- 设置 ---------------- */

  getSettingsPublic() {
    const s = this.data.settings;
    return {
      apiBase: s.apiBase || DEFAULT_SETTINGS.apiBase,
      autoCheckUpdates: s.autoCheckUpdates !== false,
      hasCustomEndpoints: !!(s.endpoints && typeof s.endpoints === 'object'),
      watchFolder: typeof s.watchFolder === 'string' ? s.watchFolder : '',
      watchEnabled: s.watchEnabled === true,
      watchSkipExisting: s.watchSkipExisting !== false,
      updateNet: normalizeUpdateNet(s.updateNet),
    };
  }

  getSettingsInternal() {
    const s = this.data.settings;
    return {
      apiBase: (s.apiBase || DEFAULT_SETTINGS.apiBase).trim().replace(/\/+$/, ''),
      autoCheckUpdates: s.autoCheckUpdates !== false,
      endpoints: s.endpoints && typeof s.endpoints === 'object' ? s.endpoints : null,
      watchFolder: typeof s.watchFolder === 'string' ? s.watchFolder : '',
      watchEnabled: s.watchEnabled === true,
      watchSkipExisting: s.watchSkipExisting !== false,
      updateNet: normalizeUpdateNet(s.updateNet),
    };
  }

  updateSettings(patch = {}) {
    const s = this.data.settings;
    if (typeof patch.autoCheckUpdates === 'boolean') s.autoCheckUpdates = patch.autoCheckUpdates;
    if (typeof patch.watchFolder === 'string') s.watchFolder = patch.watchFolder.trim();
    if (typeof patch.watchEnabled === 'boolean') s.watchEnabled = patch.watchEnabled;
    if (typeof patch.watchSkipExisting === 'boolean') s.watchSkipExisting = patch.watchSkipExisting;
    if (patch.updateNet && typeof patch.updateNet === 'object') {
      s.updateNet = normalizeUpdateNet({ ...s.updateNet, ...patch.updateNet });
    }
    s.apiBase = DEFAULT_SETTINGS.apiBase;
    s.endpoints = null;
    this.save();
    return this.getSettingsPublic();
  }

  /* ---------------- 登录态 ---------------- */

  getAuthPublic() {
    const a = this.data.auth || {};
    const loggedIn = !!a.loggedIn;
    return {
      loggedIn,
      authorized: loggedIn,
      configured: loggedIn,
      loggedInAt: Number(a.loggedInAt) || 0,
    };
  }

  setLoginState(loggedIn) {
    this.data.auth = {
      loggedIn: !!loggedIn,
      loggedInAt: loggedIn ? Date.now() : 0,
    };
    this.save();
    return this.getAuthPublic();
  }

  /* ---------------- 方案 ---------------- */

  listSchemes() {
    return this.data.schemes.slice();
  }

  getScheme(id) {
    return this.data.schemes.find((s) => s.id === id) || null;
  }

  saveScheme(input) {
    const now = Date.now();
    const id = input.id || `scheme-${crypto.randomUUID()}`;
    const existing = this.getScheme(id);
    const clean = this.sanitizeScheme({ ...input, id });
    clean.createdAt = existing ? existing.createdAt || now : now;
    clean.updatedAt = now;
    if (existing) {
      const idx = this.data.schemes.findIndex((s) => s.id === id);
      this.data.schemes[idx] = clean;
    } else {
      this.data.schemes.push(clean);
    }
    this.save();
    return clean;
  }

  sanitizeScheme(input) {
    const headerRow = Math.max(1, parseInt(input.headerRow, 10) || 1);
    const labelCol = Math.max(1, parseInt(input.labelCol, 10) || 1);
    const headerEndRow = Math.max(headerRow, Math.min(headerRow + 2, parseInt(input.headerEndRow, 10) || headerRow));
    const rows = Array.isArray(input.rows)
      ? input.rows
          .map((r) => ({
            row: Math.max(1, parseInt(r.row, 10) || 0),
            label: String(r.label || '').trim(),
            type: r.type === 'text' ? 'text' : 'number',
            enabled: r.enabled !== false,
            aliases: Array.isArray(r.aliases)
              ? r.aliases.map((a) => String(a || '').trim()).filter(Boolean).slice(0, 8)
              : String(r.aliases || '').split(/[|,，;；]/).map((a) => a.trim()).filter(Boolean).slice(0, 8),
            formula: String(r.formula || '').trim().slice(0, 300),
            writeFormula: String(r.writeFormula || '').trim().slice(0, 300),
          }))
          .filter((r) => r.row >= 1 && r.label)
      : [];
    const dateColumns = Array.isArray(input.dateColumns)
      ? input.dateColumns
          .map((d) => ({
            col: Math.max(1, parseInt(d.col, 10) || 0),
            header: String(d.header || '').trim(),
            parsed: d.parsed || undefined,
          }))
          .filter((d) => d.col >= 1)
      : [];
    const sheets = Array.isArray(input.sheets)
      ? input.sheets.map((s) => ({
          sheetId: Number(s.sheetId) || 0,
          name: String(s.name || ''),
          index: Number(s.index) || 0,
          hidden: !!s.hidden,
          maxRow: s.maxRow,
          maxCol: s.maxCol,
        }))
      : [];
    return {
      id: input.id,
      name: String(input.name || '未命名方案').trim() || '未命名方案',
      linkUrl: String(input.linkUrl || '').trim(),
      fileId: String(input.fileId || '').trim(),
      driveId: String(input.driveId || '').trim(),
      worksheetName: String(input.worksheetName || '').trim(),
      headerRow,
      headerEndRow,
      labelCol,
      matchMode: input.matchMode === 'row' ? 'row' : 'label',
      writeMode: ['overwrite', 'skipExisting', 'onlyChanged'].includes(input.writeMode) ? input.writeMode : 'overwrite',
      autoAddDateColumn: input.autoAddDateColumn !== false,
      styleSpec: normalizeStyleSpec(input.styleSpec),
      dateColumns,
      rows,
      sheets,
      headerSample: Array.isArray(input.headerSample) ? input.headerSample.map(String) : [],
      lastRow: Number(input.lastRow) || 0,
      lastCol: Number(input.lastCol) || 0,
      loadedAt: Number(input.loadedAt) || 0,
      isSeed: !!input.isSeed,
      createdAt: input.createdAt,
      updatedAt: input.updatedAt,
    };
  }

  deleteScheme(id) {
    const before = this.data.schemes.length;
    this.data.schemes = this.data.schemes.filter((s) => s.id !== id);
    if (this.data.schemes.length !== before) this.save();
    return this.data.schemes.length !== before;
  }

  duplicateScheme(id) {
    const src = this.getScheme(id);
    if (!src) return null;
    const now = Date.now();
    const copy = JSON.parse(JSON.stringify(src));
    copy.id = `scheme-${crypto.randomUUID()}`;
    copy.name = `${src.name}（副本）`;
    copy.isSeed = false;
    copy.createdAt = now;
    copy.updatedAt = now;
    this.data.schemes.push(copy);
    this.save();
    return copy;
  }

  /* ---------------- 历史 ---------------- */

  addHistory(entry) {
    const item = {
      id: `h-${crypto.randomUUID()}`,
      time: Date.now(),
      ...entry,
    };
    this.data.history.unshift(item);
    if (this.data.history.length > 100) this.data.history.length = 100;
    this.save();
    return item;
  }

  listHistory() {
    return this.data.history.slice();
  }

  clearHistory() {
    this.data.history = [];
    this.save();
  }

  getPublicState() {
    return {
      settings: this.getSettingsPublic(),
      auth: this.getAuthPublic(),
      schemes: this.listSchemes(),
      history: this.listHistory(),
    };
  }
}

module.exports = { Store, createCipher, DEFAULT_SETTINGS };
