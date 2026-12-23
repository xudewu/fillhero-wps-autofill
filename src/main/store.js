'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { buildSeedScheme } = require('../shared/seed');

const DEFAULT_SETTINGS = {
  webhookUrl: '',
  apiBase: 'https://www.kdocs.cn',
  autoCheckUpdates: true,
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
      settings: {
        webhookUrl: '',
        scriptTokenEnc: '',
        apiBase: DEFAULT_SETTINGS.apiBase,
        autoCheckUpdates: true,
      },
      auth: {
        accessTokenEnc: '',
        refreshTokenEnc: '',
        expiresAt: 0,
        refreshExpiresAt: 0,
        authorizedAt: 0,
        tokenType: 'bearer',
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
        this.data = {
          ...def,
          ...parsed,
          settings: { ...def.settings, ...(parsed.settings || {}) },
          auth: { ...def.auth, ...(parsed.auth || {}) },
          schemes: Array.isArray(parsed.schemes) ? parsed.schemes : def.schemes,
          history: Array.isArray(parsed.history) ? parsed.history : [],
        };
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
      webhookUrl: s.webhookUrl || '',
      apiBase: s.apiBase || DEFAULT_SETTINGS.apiBase,
      hasScriptToken: !!s.scriptTokenEnc,
      autoCheckUpdates: s.autoCheckUpdates !== false,
    };
  }

  getSettingsInternal() {
    const s = this.data.settings;
    return {
      webhookUrl: (s.webhookUrl || '').trim(),
      scriptToken: this.cipher.decrypt(s.scriptTokenEnc),
      apiBase: (s.apiBase || DEFAULT_SETTINGS.apiBase).trim().replace(/\/+$/, ''),
      autoCheckUpdates: s.autoCheckUpdates !== false,
    };
  }

  updateSettings(patch = {}) {
    const s = this.data.settings;
    if (typeof patch.webhookUrl === 'string') s.webhookUrl = patch.webhookUrl.trim();
    if (typeof patch.apiBase === 'string') s.apiBase = (patch.apiBase.trim() || DEFAULT_SETTINGS.apiBase).replace(/\/+$/, '');
    if (typeof patch.scriptToken === 'string' && patch.scriptToken.trim() !== '') {
      s.scriptTokenEnc = this.cipher.encrypt(patch.scriptToken.trim());
    }
    if (patch.clearScriptToken === true) s.scriptTokenEnc = '';
    if (typeof patch.autoCheckUpdates === 'boolean') s.autoCheckUpdates = patch.autoCheckUpdates;
    this.save();
    return this.getSettingsPublic();
  }

  /* ---------------- 授权 ---------------- */

  getAuthInternal() {
    const a = this.data.auth;
    return {
      accessToken: this.cipher.decrypt(a.accessTokenEnc),
      refreshToken: this.cipher.decrypt(a.refreshTokenEnc),
      expiresAt: Number(a.expiresAt) || 0,
      refreshExpiresAt: Number(a.refreshExpiresAt) || 0,
      authorizedAt: Number(a.authorizedAt) || 0,
      tokenType: a.tokenType || 'bearer',
    };
  }

  getAuthPublic() {
    const s = this.data.settings;
    const authorized = !!(s.webhookUrl && s.scriptTokenEnc);
    return {
      authorized,
      configured: authorized,
    };
  }

  setAuthFromTokenResponse(res) {
    const now = Date.now();
    const a = this.data.auth;
    if (res.access_token) {
      a.accessTokenEnc = this.cipher.encrypt(res.access_token);
      a.expiresAt = now + (Number(res.expires_in) || 7200) * 1000;
    }
    if (res.refresh_token) {
      a.refreshTokenEnc = this.cipher.encrypt(res.refresh_token);
      if (res.refresh_expires_in) {
        a.refreshExpiresAt = now + (Number(res.refresh_expires_in) || 0) * 1000;
      } else if (!a.refreshExpiresAt) {
        a.refreshExpiresAt = now + 365 * 86400 * 1000;
      }
    }
    a.authorizedAt = now;
    a.tokenType = res.token_type || 'bearer';
    this.save();
  }

  setManualToken(token) {
    const now = Date.now();
    const a = this.data.auth;
    a.accessTokenEnc = this.cipher.encrypt(String(token || '').trim());
    a.expiresAt = now + 7200 * 1000;
    a.authorizedAt = now;
    this.save();
  }

  clearAuth(save = true) {
    this.data.auth = {
      accessTokenEnc: '',
      refreshTokenEnc: '',
      expiresAt: 0,
      refreshExpiresAt: 0,
      authorizedAt: 0,
      tokenType: 'bearer',
    };
    if (save) this.save();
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
    const rows = Array.isArray(input.rows)
      ? input.rows
          .map((r) => ({
            row: Math.max(1, parseInt(r.row, 10) || 0),
            label: String(r.label || '').trim(),
            type: r.type === 'text' ? 'text' : 'number',
            enabled: r.enabled !== false,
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
      labelCol,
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
