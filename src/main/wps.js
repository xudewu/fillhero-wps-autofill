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

function describeErrorCode(code, httpStatus) {
  if (code === 401000001 || httpStatus === 401) return '授权已失效或已过期，请重新完成 WPS 授权。';
  if (code === 403000001 || httpStatus === 403) {
    return '权限不足：请确认应用已开通所需权限（如 kso.sheets.readwrite），并且当前授权账号对目标文档有读写权限。';
  }
  if (code === 429000001 || httpStatus === 429) return '请求过于频繁，已触发 WPS 接口限频，请稍后再试。';
  if (code === 400000002) return '请求参数格式有误，请检查方案配置后重试。';
  if (code === 400000003) return '请求参数取值无效，可能是工作表范围越界或文档类型不匹配。';
  if (code >= 500000000 || httpStatus >= 500) return 'WPS 服务暂时不可用，请稍后重试。';
  return '';
}

class WpsClient {
  constructor({ store, fetchImpl }) {
    this.store = store;
    this.fetchImpl = fetchImpl || ((...args) => fetch(...args));
    this._refreshPromise = null;
  }

  get apiBase() {
    const envBase = process.env.WPS_API_BASE;
    if (envBase) return envBase.replace(/\/+$/, '');
    return this.store.getSettingsInternal().apiBase.replace(/\/+$/, '');
  }

  hasCredentials() {
    const s = this.store.getSettingsInternal();
    return !!(s.appId && s.appSecret);
  }

  assertCredentials() {
    if (!this.hasCredentials()) {
      throw makeError('config', '还没有配置 WPS 应用凭证，请先到「WPS 配置」填写 AppID 和 AppSecret。');
    }
  }

  /* ---------------- OAuth ---------------- */

  buildAuthUrl(state) {
    this.assertCredentials();
    const s = this.store.getSettingsInternal();
    const url = new URL(`${this.apiBase}/oauth2/auth`);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', s.appId);
    url.searchParams.set('redirect_uri', s.redirectUri);
    url.searchParams.set('scope', s.scopes);
    url.searchParams.set('state', state);
    return url.toString();
  }

  async _tokenRequest(params) {
    const url = `${this.apiBase}/oauth2/token`;
    let res;
    try {
      res = await this.fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(params).toString(),
        signal: AbortSignal.timeout(20000),
      });
    } catch (err) {
      throw makeError('network', '无法连接 WPS 开放平台，请检查网络后重试。', { detail: String(err && err.message ? err.message : err) });
    }
    let json = null;
    try {
      json = await res.json();
    } catch (_) {
      json = null;
    }
    if (!res.ok || !json || json.error || (typeof json.code === 'number' && json.code !== 0) || !json.access_token) {
      const raw = (json && (json.error_description || json.msg || json.message || json.error)) || `HTTP ${res.status}`;
      const err = makeError('auth', `WPS 授权失败：${raw}`, {
        code: json && json.code,
        httpStatus: res.status,
        detail: raw,
      });
      err.oauthError = (json && json.error) || '';
      throw err;
    }
    return json;
  }

  async exchangeCode(code, redirectUri) {
    this.assertCredentials();
    const s = this.store.getSettingsInternal();
    const json = await this._tokenRequest({
      grant_type: 'authorization_code',
      client_id: s.appId,
      client_secret: s.appSecret,
      code,
      redirect_uri: redirectUri || s.redirectUri,
    });
    this.store.setAuthFromTokenResponse(json);
    return this.store.getAuthPublic();
  }

  async refreshAccessToken() {
    if (this._refreshPromise) return this._refreshPromise;
    this._refreshPromise = (async () => {
      this.assertCredentials();
      const s = this.store.getSettingsInternal();
      const auth = this.store.getAuthInternal();
      if (!auth.refreshToken) {
        throw makeError('auth', '授权已过期且没有刷新凭证，请重新完成 WPS 授权。');
      }
      try {
        const json = await this._tokenRequest({
          grant_type: 'refresh_token',
          refresh_token: auth.refreshToken,
          client_id: s.appId,
          client_secret: s.appSecret,
        });
        this.store.setAuthFromTokenResponse(json);
        return this.store.getAuthPublic();
      } catch (err) {
        if (err instanceof WpsError && err.kind === 'auth' && err.oauthError) {
          // refresh_token 失效（通常为 365 天到期）或被撤销：清理本地凭证，提示重新授权
          this.store.clearAuth();
          throw makeError('auth', 'WPS 授权已失效，请重新完成授权登录。', { detail: err.message });
        }
        throw err;
      }
    })();
    try {
      return await this._refreshPromise;
    } finally {
      this._refreshPromise = null;
    }
  }

  async ensureAccessToken() {
    const auth = this.store.getAuthInternal();
    if (!auth.accessToken && !auth.refreshToken) {
      throw makeError('auth', '尚未完成 WPS 授权，请先到「WPS 配置」完成授权登录。');
    }
    const stillValid = auth.accessToken && (!auth.expiresAt || auth.expiresAt - Date.now() > 120000);
    if (stillValid) return auth.accessToken;
    if (auth.refreshToken) {
      await this.refreshAccessToken();
      return this.store.getAuthInternal().accessToken;
    }
    throw makeError('auth', 'WPS 授权已过期，请重新完成授权登录。');
  }

  /* ---------------- 通用请求 ---------------- */

  async request(method, apiPath, { query, body, _authRetried = false, _rateAttempt = 0 } = {}) {
    const token = await this.ensureAccessToken();
    const url = new URL(this.apiBase + apiPath);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
      }
    }
    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    };
    let payload;
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }

    let res;
    try {
      res = await this.fetchImpl(url.toString(), {
        method,
        headers,
        body: payload,
        signal: AbortSignal.timeout(30000),
      });
    } catch (err) {
      if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
        throw makeError('network', '请求 WPS 接口超时，请检查网络后重试。');
      }
      throw makeError('network', '无法连接 WPS 开放平台，请检查网络或代理设置。', { detail: String(err && err.message ? err.message : err) });
    }

    let json = null;
    let text = '';
    try {
      text = await res.text();
      json = text ? JSON.parse(text) : null;
    } catch (_) {
      json = null;
    }
    const code = json && typeof json.code === 'number' ? json.code : null;
    const rawMsg = (json && (json.msg || json.message)) || '';

    if ((res.status === 401 || code === 401000001) && !_authRetried) {
      const auth = this.store.getAuthInternal();
      if (auth.refreshToken) {
        await this.refreshAccessToken();
        return this.request(method, apiPath, { query, body, _authRetried: true, _rateAttempt });
      }
    }

    if ((res.status === 429 || code === 429000001) && _rateAttempt < 2) {
      await sleep(1200 * (_rateAttempt + 1));
      return this.request(method, apiPath, { query, body, _authRetried, _rateAttempt: _rateAttempt + 1 });
    }

    if (!res.ok || (code !== null && code !== 0)) {
      const friendly = describeErrorCode(code, res.status);
      let kind = 'api';
      if (code === 401000001 || res.status === 401) kind = 'auth';
      else if (code === 403000001 || res.status === 403) kind = 'permission';
      else if (code === 429000001 || res.status === 429) kind = 'rate_limit';
      else if (code >= 500000000 || res.status >= 500) kind = 'server';
      let message = friendly || rawMsg || `WPS 接口调用失败（HTTP ${res.status}${code ? `，错误码 ${code}` : ''}）`;
      if (kind === 'api' && rawMsg && rawMsg !== message) message = `${message}（${rawMsg}）`;
      const err = makeError(kind, message, { code, httpStatus: res.status, detail: text.slice(0, 500) });
      if (rawMsg) err.rawMessage = rawMsg;
      throw err;
    }

    if (json && Object.prototype.hasOwnProperty.call(json, 'data')) return json.data;
    return json;
  }

  /* ---------------- 业务接口 ---------------- */

  async resolveLink(linkUrl) {
    const linkId = parseLinkId(linkUrl);
    if (!linkId) {
      throw makeError('config', '无法从链接中识别分享 ID，请粘贴形如 https://www.kdocs.cn/l/xxxx 的链接，或直接填写文件 ID。');
    }
    try {
      const data = await this.request('GET', `/v7/links/${encodeURIComponent(linkId)}/meta`);
      const fileId = data && (data.file_id || data.fileId);
      if (!fileId) throw makeError('api', '链接解析成功，但响应中没有文件 ID。');
      return { linkId, fileId, driveId: data.drive_id || data.driveId || '' };
    } catch (err) {
      if (err instanceof WpsError && err.kind === 'permission') {
        throw makeError(
          'permission',
          '解析分享链接失败：应用需要 kso.file_link.readwrite 权限，且当前账号需能访问该链接。也可以在方案中直接填写文件 ID 跳过链接解析。',
          { detail: err.message }
        );
      }
      throw err;
    }
  }

  async getSheets(fileId) {
    if (!fileId) throw makeError('config', '缺少文件 ID，无法读取工作表。');
    const data = await this.request('GET', `/v7/sheets/${encodeURIComponent(fileId)}/worksheets`);
    let arr = [];
    if (Array.isArray(data)) arr = data;
    else if (data && Array.isArray(data.sheets)) arr = data.sheets;
    else if (data && data.sheets && Array.isArray(data.sheets.items)) arr = data.sheets.items;
    else if (data && Array.isArray(data.items)) arr = data.items;
    const sheets = arr.map((s, i) => ({
      sheetId: s.sheet_id !== undefined ? s.sheet_id : s.sheetId !== undefined ? s.sheetId : s.id,
      name: s.name || s.title || `Sheet${i + 1}`,
      index: s.index !== undefined ? s.index : i,
      resourceType: s.resource_type || s.resourceType || 'et',
      hidden: !!s.hidden,
      empty: !!s.empty,
      maxRow: Number(s.max_row !== undefined ? s.max_row : s.maxRow) || 0,
      maxCol: Number(s.max_col !== undefined ? s.max_col : s.maxCol) || 0,
      activeArea: s.active_area || s.activeArea || null,
    }));
    if (!sheets.length) {
      throw makeError(
        'api',
        '没有读取到工作表。请确认该文档是传统表格（.xlsx / .et），并且应用已开通 kso.sheets.readwrite 权限。'
      );
    }
    return sheets;
  }

  async getRange(fileId, worksheetId, { rowFrom, rowTo, colFrom, colTo }) {
    const data = await this.request(
      'GET',
      `/v7/sheets/${encodeURIComponent(fileId)}/worksheets/${encodeURIComponent(worksheetId)}/range_data`,
      { query: { row_from: rowFrom, row_to: rowTo, col_from: colFrom, col_to: colTo } }
    );
    let arr = [];
    if (Array.isArray(data)) arr = data;
    else if (data && Array.isArray(data.range_data)) arr = data.range_data;
    else if (data && Array.isArray(data.rangeData)) arr = data.rangeData;
    else if (data && Array.isArray(data.items)) arr = data.items;
    return arr.map((c) => {
      const text = c.cell_text !== undefined ? c.cell_text : c.cellText !== undefined ? c.cellText : c.value !== undefined ? c.value : '';
      const original =
        c.original_cell_value !== undefined
          ? c.original_cell_value
          : c.originalCellValue !== undefined
            ? c.originalCellValue
            : text;
      return {
        row: Number(c.row_from !== undefined ? c.row_from : c.row !== undefined ? c.row : c.rowFrom),
        col: Number(c.col_from !== undefined ? c.col_from : c.col !== undefined ? c.col : c.colFrom),
        rowTo: Number(c.row_to !== undefined ? c.row_to : c.row_from !== undefined ? c.row_from : c.rowTo),
        colTo: Number(c.col_to !== undefined ? c.col_to : c.col_from !== undefined ? c.col_from : c.colTo),
        text: text === null || text === undefined ? '' : String(text),
        original: original === null || original === undefined ? '' : String(original),
      };
    });
  }

  async batchUpdate(fileId, worksheetId, rangeData) {
    return this.request(
      'POST',
      `/v7/sheets/${encodeURIComponent(fileId)}/worksheets/${encodeURIComponent(worksheetId)}/range_data/batch_update`,
      { body: { range_data: rangeData } }
    );
  }
}

module.exports = { WpsClient, WpsError, makeError, sleep };
