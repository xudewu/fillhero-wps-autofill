'use strict';

const { parseLinkId } = require('../shared/core');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class WpsError extends Error {
  constructor(message, { kind = 'api', code = null, httpStatus = null, detail = '' } = {}) {
    super(message);
    this.name = 'WpsError';
    this.kind = kind;
    this.code = code;
    this.httpStatus = httpStatus;
    this.detail = detail;
  }
}

function makeError(kind, message, extra = {}) {
  return new WpsError(message, { kind, ...extra });
}

/** 默认会话提供者：仅用于纯 Node 单元测试，生产环境由 KdocsSession 注入 */
const NOOP_SESSION = {
  isLoggedIn: async () => true,
  getCookieHeader: async () => '',
};

/** 网页端接口候选路径；真实账号探针对齐后可覆盖存入配置，无需重新打包 */
const DEFAULT_ENDPOINTS = {
  resolve: ['/l/{linkId}'],
  sheets: ['/api/v3/office/file/{fileId}/sheets', '/api/v3/office/file/{fileId}/workbook/sheets'],
  range: ['/api/v3/office/file/{fileId}/sheets/{sheetId}/cells'],
  update: ['/api/v3/office/file/{fileId}/sheets/{sheetId}/cells'],
};

function describeHttpError(status, body) {
  if (status === 401 || status === 403) return '登录状态已失效或没有编辑权限，请重新点击「登录金山文档」并确认账号对目标表格有编辑权限。';
  if (status === 404) return '找不到这个在线表格或工作表，请确认链接正确且账号有访问权限。';
  if (status === 429) return '操作过于频繁，已触发限流，请稍后再试。';
  if (status >= 500) return '金山文档服务暂时不可用，请稍后重试。';
  const msg = body && typeof body === 'object' ? body.error || body.message || body.msg || '' : '';
  return msg ? String(msg) : `金山文档接口调用失败（HTTP ${status}）`;
}

/** 从多种可能的响应结构中取业务数据 */
function pickPayload(json) {
  if (!json || typeof json !== 'object') return json;
  if (json.data && typeof json.data === 'object') return pickPayload(json.data);
  if (json.result && typeof json.result === 'object') return pickPayload(json.result);
  return json;
}

function extractArray(obj, keys) {
  for (const k of keys) {
    const v = obj && obj[k];
    if (Array.isArray(v)) return v;
  }
  return null;
}

/**
 * 基于「个人金山文档已登录会话」的表格客户端。
 * 保持与 templateService 完全一致的方法契约：
 *   resolveLink / getSheets / getRange / batchUpdate / ensureAccessToken / setLink
 */
class WpsClient {
  constructor({ store, fetchImpl, sessionProvider, endpoints } = {}) {
    this.store = store;
    this.fetchImpl = fetchImpl || ((...args) => fetch(...args));
    this.sessionProvider = sessionProvider || NOOP_SESSION;
    this._currentLink = '';
    this._fileIdCache = new Map();
    this._endpoints = { ...DEFAULT_ENDPOINTS, ...(endpoints || {}) };
  }

  setLink(linkUrl) {
    this._currentLink = String(linkUrl || '').trim();
  }

  setEndpoints(endpoints) {
    this._endpoints = { ...DEFAULT_ENDPOINTS, ...(endpoints || {}) };
  }

  get apiBase() {
    const envBase = process.env.WPS_API_BASE;
    if (envBase) return envBase.replace(/\/+$/, '');
    const s = this.store && this.store.getSettingsInternal ? this.store.getSettingsInternal() : {};
    return (s.apiBase || 'https://www.kdocs.cn').replace(/\/+$/, '');
  }

  hasCredentials() {
    return !!this.sessionProvider;
  }

  buildAuthUrl() {
    return '';
  }

  /** 确认已登录；返回 Cookie 请求头供后续网页接口调用 */
  async ensureAccessToken() {
    let loggedIn = false;
    try {
      loggedIn = await this.sessionProvider.isLoggedIn();
    } catch (_) {
      loggedIn = false;
    }
    if (!loggedIn) {
      throw makeError('auth', '还没有登录个人金山文档，请在「WPS 配置」点「登录金山文档」扫码登录一次。');
    }
    try {
      return await this.sessionProvider.getCookieHeader(this.apiBase);
    } catch (_) {
      return '';
    }
  }

  /** 统一带登录态的请求 */
  async _request(pathOrUrl, { method = 'GET', headers = {}, body, timeoutMs = 45000, redirect = 'follow' } = {}) {
    const cookie = await this.ensureAccessToken();
    const url = /^https?:\/\//i.test(pathOrUrl) ? pathOrUrl : `${this.apiBase}${pathOrUrl}`;
    const finalHeaders = {
      Accept: 'application/json, text/plain, */*',
      'X-Requested-With': 'XMLHttpRequest',
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers,
    };
    if (body !== undefined && typeof body !== 'string' && !(typeof FormData !== 'undefined' && body instanceof FormData)) {
      finalHeaders['Content-Type'] = finalHeaders['Content-Type'] || 'application/json';
      body = JSON.stringify(body);
    }
    let res;
    try {
      res = await this.fetchImpl(url, {
        method,
        headers: finalHeaders,
        body,
        redirect,
        credentials: 'omit',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
        throw makeError('network', '连接金山文档超时，请检查网络后重试。');
      }
      throw makeError('network', '无法连接金山文档，请检查网络后重试。', {
        detail: String(err && err.message ? err.message : err),
      });
    }

    const text = await res.text().catch(() => '');
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch (_) {
      json = null;
    }
    if (!res.ok) {
      throw makeError(res.status === 401 || res.status === 403 ? 'auth' : 'api', describeHttpError(res.status, json), {
        httpStatus: res.status,
        detail: text.slice(0, 500),
      });
    }
    return { res, text, json, url };
  }

  _templates(kind) {
    const list = this._endpoints[kind] || DEFAULT_ENDPOINTS[kind] || [];
    return Array.isArray(list) ? list : [list];
  }

  _fill(template, vars) {
    return String(template).replace(/\{(\w+)\}/g, (_, k) => (vars[k] !== undefined ? encodeURIComponent(String(vars[k])) : ''));
  }

  /** 依次尝试候选接口，直到返回可解析的业务数据 */
  async _tryEndpoints(kind, vars, { method = 'GET', body, parse }) {
    const templates = this._templates(kind);
    const errors = [];
    let httpError = null;
    for (const tpl of templates) {
      const p = this._fill(tpl, vars);
      try {
        const out = await this._request(p, { method, body });
        const parsed = parse(out);
        if (parsed !== undefined && parsed !== null) return parsed;
        errors.push(`${method} ${p}：响应中未找到预期数据`);
      } catch (err) {
        errors.push(`${method} ${p}：${err.message}`);
        if (err.kind === 'auth' || err.kind === 'network') throw err;
        if (err.httpStatus && err.httpStatus !== 404 && !httpError) httpError = err;
      }
    }
    if (httpError) throw httpError;
    throw makeError('api', `金山文档接口尚未对齐（${kind}），请点击「采集接口日志」并把日志发给开发者适配。`, {
      detail: errors.join('\n').slice(0, 1200),
    });
  }

  resolveLink(linkUrl) {
    const linkId = parseLinkId(linkUrl);
    if (!linkId) {
      throw makeError('config', '无法从链接中识别分享 ID，请粘贴形如 https://www.kdocs.cn/l/xxxx 的在线表格链接。');
    }
    this.setLink(linkUrl);
    // 个人在线表格以分享链接作为定位依据；真实 fileId 由探针对齐后缓存
    const cached = this._fileIdCache.get(linkId) || linkId;
    return Promise.resolve({ linkId, fileId: cached, driveId: '' });
  }

  _linkFor(fileId, linkUrl) {
    if (linkUrl) return linkUrl;
    if (fileId && /^https?:\/\//i.test(fileId)) return fileId;
    return this._currentLink || '';
  }

  async getSheets(fileId, linkUrl) {
    const link = this._linkFor(fileId, linkUrl);
    const arr = await this._tryEndpoints('sheets', { fileId, link }, {
      parse: ({ json, text }) => {
        if (!json && !text) return null;
        const payload = pickPayload(json);
        const list = extractArray(payload, ['sheets', 'worksheets', 'sheet_list', 'sheetList', 'items', 'list']);
        if (!list) return null;
        return list;
      },
    });
    const sheets = arr.map((s, i) => {
      const area = s.activeArea || s.active_area || s.range || null;
      const maxRow = Number(s.maxRow !== undefined ? s.maxRow : s.max_row !== undefined ? s.max_row : s.rowCount !== undefined ? s.rowCount : s.rows) || 0;
      const maxCol = Number(s.maxCol !== undefined ? s.maxCol : s.max_col !== undefined ? s.max_col : s.colCount !== undefined ? s.colCount : s.cols) || 0;
      return {
        sheetId: s.sheetId !== undefined ? s.sheetId : s.sheet_id !== undefined ? s.sheet_id : s.id !== undefined ? s.id : s.index !== undefined ? s.index : i + 1,
        name: s.name || s.title || s.sheetName || `Sheet${i + 1}`,
        index: s.index !== undefined ? s.index : i,
        resourceType: s.resourceType || 'et',
        hidden: s.hidden === true || s.visible === false,
        empty: !!(s.empty || (maxRow <= 0 && maxCol <= 0)),
        maxRow,
        maxCol,
        activeArea: area,
      };
    });
    if (!sheets.length) {
      throw makeError('api', '没有读取到工作表，请确认链接指向的是金山文档在线表格，且账号有访问权限。');
    }
    return sheets;
  }

  async getRange(fileId, worksheetId, { rowFrom, rowTo, colFrom, colTo }, linkUrl) {
    const link = this._linkFor(fileId, linkUrl);
    const arr = await this._tryEndpoints('range', { fileId, sheetId: worksheetId, link }, {
      method: 'POST',
      body: { rowFrom, rowTo, colFrom, colTo, sheetId: worksheetId },
      parse: ({ json, text }) => {
        if (!json && !text) return null;
        const payload = pickPayload(json);
        return extractArray(payload, ['cells', 'values', 'data', 'items', 'list', 'rangeData']);
      },
    });
    return arr.map((c) => {
      if (Array.isArray(c)) return { row: rowFrom, col: colFrom + c.length, text: String(c[0] ?? ''), original: String(c[0] ?? '') };
      const row = Number(c.row !== undefined ? c.row : c.row_from !== undefined ? c.row_from : c.r);
      const col = Number(c.col !== undefined ? c.col : c.col_from !== undefined ? c.col_from : c.c);
      const text = c.text !== undefined && c.text !== null ? String(c.text) : '';
      const original = c.original !== undefined && c.original !== null ? String(c.original) : text;
      return {
        row: Number.isFinite(row) ? row : rowFrom,
        col: Number.isFinite(col) ? col : colFrom,
        rowTo: Number(c.rowTo !== undefined ? c.rowTo : c.row_to !== undefined ? c.row_to : row),
        colTo: Number(c.colTo !== undefined ? c.colTo : c.col_to !== undefined ? c.col_to : col),
        text,
        original,
      };
    });
  }

  async batchUpdate(fileId, worksheetId, rangeData, linkUrl) {
    const link = this._linkFor(fileId, linkUrl);
    const cells = (rangeData || []).map((it) => ({
      row: it.row_from,
      col: it.col_from,
      value: it.formula,
    }));
    return this._tryEndpoints('update', { fileId, sheetId: worksheetId, link }, {
      method: 'POST',
      body: { sheetId: worksheetId, cells, rangeData },
      parse: ({ json, text }) => {
        if (json === null && !text) return null;
        if (json && json.error) throw makeError('api', String(json.error.msg || json.error.message || json.error));
        return { ok: true, written: cells.length };
      },
    });
  }
}

module.exports = {
  WpsClient,
  WebSessionClient: WpsClient,
  WpsError,
  makeError,
  sleep,
  DEFAULT_ENDPOINTS,
};
