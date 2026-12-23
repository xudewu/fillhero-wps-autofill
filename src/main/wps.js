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

/**
 * 从脚本编辑器复制的 webhook 链接里解析 file_id 与 script_id。
 * 常见形式：
 *   https://www.kdocs.cn/api/v3/ide/file/:file_id/script/:script_id/sync_task
 *   https://www.kdocs.cn/api/v3/ide/file/:file_id/script/:script_id/task
 * 也允许直接粘贴 file_id 与 script_id（用空白或逗号分隔）。
 */
function parseWebhook(input) {
  const raw = String(input || '').trim();
  if (!raw) return null;
  let fileId = '';
  let scriptId = '';
  try {
    const u = new URL(raw);
    const m = u.pathname.match(/\/ide\/file\/([^/]+)\/script\/([^/]+)/i);
    if (m) {
      fileId = decodeURIComponent(m[1]);
      scriptId = decodeURIComponent(m[2]);
    }
  } catch (_) {
    /* 不是完整 URL，尝试按分隔符解析 */
  }
  if (!fileId || !scriptId) {
    // 仅接受紧凑的 "fileId/scriptId" 或 "fileId,scriptId" 形式，普通文本不解析
    if (!/\s/.test(raw)) {
      const parts = raw.split(/[,，;；/]+/).filter(Boolean);
      if (parts.length >= 2 && parts[0].length >= 3 && parts[1].length >= 3) {
        fileId = fileId || parts[0];
        scriptId = scriptId || parts[1];
      }
    }
  }
  if (!fileId || !scriptId) return null;
  return { fileId, scriptId };
}

function describeHttpError(status, body) {
  if (status === 401) return '脚本令牌无效或已过期，请在金山文档脚本编辑器重新生成脚本令牌并填入「WPS 配置」。';
  if (status === 403) return '没有权限执行该脚本，请确认脚本令牌属于当前账号，且你对目标表格有编辑权限。';
  if (status === 404) return '找不到对应的脚本或文件，请重新复制 webhook 链接（进入脚本编辑器侧边栏「更多 → 复制链接」）。';
  if (status === 429) return '调用过于频繁，已触发限流，请稍后再试。';
  if (status >= 500) return '金山文档服务暂时不可用，请稍后重试。';
  const msg = body && typeof body === 'object' ? body.error || body.message || '' : '';
  return msg ? String(msg) : `AirScript 接口调用失败（HTTP ${status}）`;
}

class WpsClient {
  constructor({ store, fetchImpl }) {
    this.store = store;
    this.fetchImpl = fetchImpl || ((...args) => fetch(...args));
    this._currentLink = '';
  }

  /** 设置当前方案对应的在线表格链接，供脚本 KSDrive.openFile 打开目标文档 */
  setLink(linkUrl) {
    this._currentLink = String(linkUrl || '').trim();
  }

  get apiBase() {
    const envBase = process.env.WPS_API_BASE;
    if (envBase) return envBase.replace(/\/+$/, '');
    const s = this.store.getSettingsInternal();
    return (s.apiBase || 'https://www.kdocs.cn').replace(/\/+$/, '');
  }

  hasCredentials() {
    const s = this.store.getSettingsInternal();
    return !!(parseWebhook(s.webhookUrl) && s.scriptToken);
  }

  assertCredentials() {
    if (!parseWebhook(this.store.getSettingsInternal().webhookUrl)) {
      throw makeError('config', '还没有配置 AirScript webhook 链接，请先到「WPS 配置」粘贴从脚本编辑器复制的链接。');
    }
    if (!this.store.getSettingsInternal().scriptToken) {
      throw makeError('config', '还没有配置脚本令牌（AirScript-Token），请到「WPS 配置」填写。');
    }
  }

  async ensureAccessToken() {
    // AirScript 模式用脚本令牌鉴权，无需 OAuth access_token；此处保留接口契约供回填流程调用
    this.assertCredentials();
    return this.store.getSettingsInternal().scriptToken;
  }

  buildAuthUrl() {
    // 兼容旧调用点；AirScript 模式不再使用 OAuth
    return '';
  }

  /** 调用 AirScript 同步执行接口，返回脚本 JSON 结果里的业务数据 */
  async runScript(argv, { timeoutMs = 60000 } = {}) {
    const s = this.store.getSettingsInternal();
    const parsed = parseWebhook(s.webhookUrl);
    if (!parsed) {
      throw makeError('config', 'AirScript webhook 链接格式不正确，请从脚本编辑器侧边栏「更多 → 复制链接」重新复制。');
    }
    if (!s.scriptToken) {
      throw makeError('config', '缺少脚本令牌（AirScript-Token），请到「WPS 配置」填写。');
    }
    const url = `${this.apiBase}/api/v3/ide/file/${encodeURIComponent(parsed.fileId)}/script/${encodeURIComponent(parsed.scriptId)}/sync_task`;
    let res;
    try {
      res = await this.fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'AirScript-Token': s.scriptToken,
        },
        body: JSON.stringify({ Context: { argv } }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
        throw makeError('network', '调用 AirScript 脚本超时，请检查网络或稍后重试。');
      }
      throw makeError('network', '无法连接金山文档脚本接口，请检查网络后重试。', { detail: String(err && err.message ? err.message : err) });
    }

    let json = null;
    let text = '';
    try {
      text = await res.text();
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
    if (json && json.error) {
      const raw = typeof json.error === 'string' ? json.error : (json.error.msg || json.error.message || JSON.stringify(json.error));
      throw makeError('api', `脚本执行失败：${raw}`, { detail: text.slice(0, 500) });
    }
    if (json && json.status && json.status !== 'finished') {
      throw makeError('api', `脚本未正常结束（status=${json.status}），请稍后重试。`, { detail: text.slice(0, 500) });
    }

    const resultRaw = json && json.data ? json.data.result : undefined;
    if (resultRaw === undefined || resultRaw === null) {
      throw makeError('api', '脚本没有返回执行结果，请确认粘贴的是「填表侠」提供的脚本代码。', { detail: text.slice(0, 500) });
    }
    let data;
    try {
      data = typeof resultRaw === 'string' ? JSON.parse(resultRaw) : resultRaw;
    } catch (_) {
      throw makeError('api', '脚本返回格式无法解析，请确认粘贴的是「填表侠」提供的完整脚本代码。', {
        detail: String(resultRaw).slice(0, 500),
      });
    }
    if (!data || data.ok === false) {
      const errMsg = (data && data.error) || '脚本执行出错，请在脚本编辑器里查看运行日志。';
      throw makeError('api', errMsg, { detail: text.slice(0, 500) });
    }
    return data;
  }

  resolveLink(linkUrl) {
    const linkId = parseLinkId(linkUrl);
    if (!linkId) {
      throw makeError('config', '无法从链接中识别分享 ID，请粘贴形如 https://www.kdocs.cn/l/xxxx 的在线表格链接。');
    }
    this.setLink(linkUrl);
    // AirScript 通过 link 打开目标文档，无需先解析 file_id；file_id 以 webhook 中的值为准
    return Promise.resolve({ linkId, fileId: linkId, driveId: '' });
  }

  _linkFor(fileId, linkUrl) {
    if (linkUrl) return linkUrl;
    if (fileId && /^https?:\/\//i.test(fileId)) return fileId;
    return this._currentLink || '';
  }

  async getSheets(fileId, linkUrl) {
    const argv = { cmd: 'sheets' };
    const link = this._linkFor(fileId, linkUrl);
    if (link) argv.link = link;
    const data = await this.runScript(argv);
    const arr = Array.isArray(data.sheets) ? data.sheets : [];
    const sheets = arr.map((s, i) => ({
      sheetId: s.sheetId !== undefined ? s.sheetId : s.sheetId !== undefined ? s.sheetId : s.index !== undefined ? s.index : i + 1,
      name: s.name || s.title || `Sheet${i + 1}`,
      index: s.index !== undefined ? s.index : i,
      resourceType: s.resourceType || 'et',
      hidden: !!s.hidden,
      empty: !!s.empty,
      maxRow: Number(s.maxRow) || 0,
      maxCol: Number(s.maxCol) || 0,
      activeArea: s.activeArea || null,
    }));
    if (!sheets.length) {
      throw makeError('api', '没有读取到工作表，请确认链接指向的是金山文档在线表格（.xlsx / .ksheet），且账号有访问权限。');
    }
    return sheets;
  }

  async getRange(fileId, worksheetId, { rowFrom, rowTo, colFrom, colTo }, linkUrl) {
    const argv = {
      cmd: 'range',
      sheetId: worksheetId,
      rowFrom,
      rowTo,
      colFrom,
      colTo,
    };
    const link = this._linkFor(fileId, linkUrl);
    if (link) argv.link = link;
    const data = await this.runScript(argv);
    const arr = Array.isArray(data.cells) ? data.cells : [];
    return arr.map((c) => ({
      row: Number(c.row !== undefined ? c.row : c.row_from),
      col: Number(c.col !== undefined ? c.col : c.col_from),
      rowTo: Number(c.rowTo !== undefined ? c.rowTo : c.row !== undefined ? c.row : c.row_from),
      colTo: Number(c.colTo !== undefined ? c.colTo : c.col !== undefined ? c.col : c.col_from),
      text: c.text === null || c.text === undefined ? '' : String(c.text),
      original: c.original === null || c.original === undefined ? '' : String(c.original),
    }));
  }

  async batchUpdate(fileId, worksheetId, rangeData, linkUrl) {
    const cells = (rangeData || []).map((it) => ({
      row: it.row_from,
      col: it.col_from,
      value: it.formula,
    }));
    const argv = { cmd: 'update', sheetId: worksheetId, cells };
    const link = this._linkFor(fileId, linkUrl);
    if (link) argv.link = link;
    return this.runScript(argv, { timeoutMs: 120000 });
  }
}

module.exports = { WpsClient, WpsError, makeError, sleep, parseWebhook };
