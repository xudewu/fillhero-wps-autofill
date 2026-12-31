'use strict';

const { parseLinkId } = require('../shared/core');
const { WpsError, makeError, sleep } = require('./errors');

const XF_KEY_CAMEL = {
  dy_height: 'dyHeight',
  alc_h: 'alcH',
  alc_v: 'alcV',
  shrink_to_fit: 'shrinkToFit',
  reading_order: 'readingOrder',
  theme_font: 'themeFont',
  char_set: 'charSet',
  mask_cats_font: 'maskCatsFont',
};

function camelizeXf(xf) {
  if (!xf || typeof xf !== 'object') return {};
  const out = {};
  for (const [k, v] of Object.entries(xf)) {
    const nk = XF_KEY_CAMEL[k] || k;
    out[nk] = v && typeof v === 'object' && !Array.isArray(v) ? camelizeXf(v) : v;
  }
  return out;
}

/**
 * 基于金山文档官方工具接口（kdocs-cli）的表格客户端。
 * 保持与 templateService 一致的契约：
 *   resolveLink / getSheets / getRange / batchUpdate / ensureAccessToken / setLink
 *
 * 行列坐标约定（与 templateService 对齐）：
 * - getRange 入参 { rowFrom, rowTo, colFrom, colTo } 为 0-based 闭区间；
 * - getRange 返回 [{ row, col, rowTo, colTo, text, original }]，row/col 为 0-based 起始坐标；
 * - batchUpdate 接收上游 snake_case { op_type, row_from, row_to, col_from, col_to, formula }（0-based），
 *   优先调用官方首选工具 sheet.range_data_batch_update，必要时回退 sheet.update_range_data。
 */
class WpsClient {
  constructor({ store, cliBridge, transport } = {}) {
    this.store = store;
    this.cliBridge = cliBridge || null;
    // 测试可直接注入 transport(tool, params) 模拟官方工具返回
    const rawTransport = transport || (cliBridge ? (tool, params, opts) => cliBridge.callTool(tool, params, opts) : null);
    if (!rawTransport) {
      throw new Error('WpsClient 需要 cliBridge 或 transport');
    }
    this._callCount = 0;
    // 统计实际发起的官方工具调用次数（用于可观测性与性能回归测试）
    this._transport = async (tool, params, opts) => {
      this._callCount++;
      return rawTransport(tool, params, opts);
    };
    this._currentLink = '';
    this._fileIdCache = new Map();
  }

  getCallCount() {
    return this._callCount;
  }

  resetCallCount() {
    this._callCount = 0;
  }

  setLink(linkUrl) {
    this._currentLink = String(linkUrl || '').trim();
  }

  setEndpoints() {
    /* 官方工具接口固定，无需自定义路径映射；保留空实现兼容旧调用 */
  }

  hasCredentials() {
    return true;
  }

  async _ensureFileId(fileId) {
    const fid = String(fileId || '').trim();
    // 若传入的是链接或分享 ID（未缓存映射），先解析成真实 file_id
    if (/^https?:\/\//i.test(fid)) {
      const meta = await this.resolveLink(fid);
      return meta.fileId;
    }
    const linkId = parseLinkId(this._currentLink);
    if (linkId && (!fid || fid === linkId)) {
      const meta = await this.resolveLink(this._currentLink);
      return meta.fileId;
    }
    if (!fid) {
      if (this._currentLink) return (await this.resolveLink(this._currentLink)).fileId;
      throw makeError('config', '缺少在线表格文件 ID 或分享链接。');
    }
    return fid;
  }

  async ensureAccessToken() {
    if (!this.cliBridge) return 'ok';
    let st;
    try {
      st = await this.cliBridge.getAuthStatus({ verify: false });
    } catch (err) {
      throw makeError('auth', '检查金山文档登录状态失败，请在「WPS 配置」重新登录。', { detail: String(err && err.message) });
    }
    if (!st || !st.loggedIn) {
      throw makeError('auth', '还没有登录个人金山文档，请在「WPS 配置」点「登录金山文档」完成一次授权。');
    }
    return 'ok';
  }

  async resolveLink(linkUrl) {
    const link = String(linkUrl || '').trim();
    const linkId = parseLinkId(link);
    if (!linkId) {
      throw makeError('config', '无法从链接中识别分享 ID，请粘贴形如 https://www.kdocs.cn/l/xxxx 的在线表格链接。');
    }
    this.setLink(link);
    await this.ensureAccessToken();
    const cached = this._fileIdCache.get(linkId);
    if (cached && cached.fileId) return { ...cached, linkId };

    let info;
    try {
      info = await this._transport('drive.get_share_info', { link_id: linkId });
    } catch (err) {
      if (err instanceof WpsError && err.kind === 'notfound') {
        throw makeError('notfound', '这个分享链接不存在、已取消分享或已被删除，请检查表格链接。', { detail: err.detail });
      }
      throw err;
    }
    const data = info && info.data && typeof info.data === 'object' ? info.data : info || {};
    if (data.status && data.status !== 'open') {
      throw makeError('permission', `该分享链接当前未开启（状态：${data.status}），请在金山文档中开启分享后重试。`);
    }
    const fileId = data.file_id || data.fileId || '';
    if (!fileId) {
      throw makeError('api', '解析分享链接未返回文件 ID，请确认链接指向金山文档在线表格。');
    }
    const meta = { linkId, fileId, driveId: String(data.drive_id || data.driveId || ''), url: data.url || link };
    this._fileIdCache.set(linkId, meta);
    return meta;
  }

  async getSheets(fileId, linkUrl) {
    await this.ensureAccessToken();
    if (linkUrl) this.setLink(linkUrl);
    const realFileId = await this._ensureFileId(fileId);
    const payload = await this._transport('sheet.get_sheets_info', { file_id: realFileId });
    const list =
      (payload && payload.detail && payload.detail.sheetsInfo) ||
      (payload && payload.sheetsInfo) ||
      (payload && payload.data && payload.data.detail && payload.data.detail.sheetsInfo) ||
      (payload && payload.data && payload.data.sheetsInfo) ||
      null;
    if (!Array.isArray(list)) {
      throw makeError('api', '读取工作表列表失败，请确认链接指向的是金山文档在线表格（.xlsx 或 .ksheet）。');
    }
    const sheets = list.map((s, i) => {
      const rowTo = Number.isFinite(Number(s.rowTo)) ? Number(s.rowTo) : 0;
      const colTo = Number.isFinite(Number(s.colTo)) ? Number(s.colTo) : 0;
      const rowFrom = Number.isFinite(Number(s.rowFrom)) ? Number(s.rowFrom) : 0;
      const colFrom = Number.isFinite(Number(s.colFrom)) ? Number(s.colFrom) : 0;
      return {
        sheetId: Number(s.sheetId),
        name: s.sheetName || s.name || `Sheet${i + 1}`,
        index: Number.isFinite(Number(s.sheetIdx)) ? Number(s.sheetIdx) : i,
        resourceType: s.sheetType || 'et',
        hidden: s.isVisible === false || s.hidden === true,
        empty: s.isEmpty === true,
        // maxRow/maxCol 传实际数据区末行末列 +1，避免把整张表 104 万行当作数据区
        maxRow: rowTo + 1,
        maxCol: colTo + 1,
        activeArea: { row_from: rowFrom, row_to: rowTo, col_from: colFrom, col_to: colTo },
      };
    });
    if (!sheets.length) {
      throw makeError('api', '没有读取到任何工作表，请确认文件是金山文档在线表格且有访问权限。');
    }
    return sheets;
  }

  async getRange(fileId, worksheetId, { rowFrom, rowTo, colFrom, colTo }, linkUrl) {
    await this.ensureAccessToken();
    if (linkUrl) this.setLink(linkUrl);
    const realFileId = await this._ensureFileId(fileId);
    const payload = await this._transport('sheet.get_range_data', {
      file_id: realFileId,
      worksheet_id: Number(worksheetId),
      range: { rowFrom: Number(rowFrom), rowTo: Number(rowTo), colFrom: Number(colFrom), colTo: Number(colTo) },
      response_mode: 'structured',
    });
    const arr =
      (payload && payload.detail && payload.detail.rangeData) ||
      (payload && payload.rangeData) ||
      (payload && payload.data && payload.data.detail && payload.data.detail.rangeData) ||
      (payload && payload.data && payload.data.rangeData) ||
      [];
    if (!Array.isArray(arr)) return [];
    return arr.map((c) => {
      const r = Number(c.rowFrom !== undefined ? c.rowFrom : c.row !== undefined ? c.row : rowFrom);
      const col = Number(c.colFrom !== undefined ? c.colFrom : c.col !== undefined ? c.col : colFrom);
      const cellText = c.cellText !== undefined && c.cellText !== null ? String(c.cellText) : '';
      const orig =
        c.originalCellValue !== undefined && c.originalCellValue !== null && c.originalCellValue !== ''
          ? String(c.originalCellValue)
          : cellText;
      return {
        row: Number.isFinite(r) ? r : Number(rowFrom),
        col: Number.isFinite(col) ? col : Number(colFrom),
        rowTo: Number(c.rowTo !== undefined ? c.rowTo : r),
        colTo: Number(c.colTo !== undefined ? c.colTo : col),
        text: cellText !== '' ? cellText : orig,
        original: orig,
      };
    });
  }

  /** 统一发送 snake_case 批次操作；主接口不可用时回退驼峰接口（鉴权/权限/额度/限流类错误不换接口重试） */
  async _batchSend(realFileId, wsId, snakeOps) {
    try {
      await this._transport('sheet.range_data_batch_update', {
        file_id: realFileId,
        worksheet_id: wsId,
        range_data: snakeOps,
      });
      return { ok: true, sent: snakeOps.length };
    } catch (err) {
      if (err && (err.kind === 'auth' || err.kind === 'permission' || err.kind === 'quota' || err.kind === 'rate')) throw err;
      const camelOps = snakeOps.map((o) => {
        const isFmt = o.op_type === 'cell_operation_type_format';
        const base = {
          opType: isFmt ? 'format' : 'formula',
          rowFrom: o.row_from,
          rowTo: o.row_to,
          colFrom: o.col_from,
          colTo: o.col_to,
        };
        if (isFmt) base.xf = camelizeXf(o.xf || {});
        else base.formula = o.formula;
        return base;
      });
      try {
        await this._transport('sheet.update_range_data', {
          file_id: realFileId,
          worksheet_id: wsId,
          rangeData: camelOps,
        });
        return { ok: true, sent: camelOps.length };
      } catch (fallbackErr) {
        throw fallbackErr || err;
      }
    }
  }

  _normalizeOp(it, defaultType = 'formula') {
    const isFmt = it && (it.op_type === 'cell_operation_type_format' || it.opType === 'format' || defaultType === 'format');
    const rowFrom = Number(it.row_from !== undefined ? it.row_from : it.rowFrom !== undefined ? it.rowFrom : it.row);
    const rowTo = Number(it.row_to !== undefined ? it.row_to : it.rowTo !== undefined ? it.rowTo : rowFrom);
    const colFrom = Number(it.col_from !== undefined ? it.col_from : it.colFrom !== undefined ? it.colFrom : it.col);
    const colTo = Number(it.col_to !== undefined ? it.col_to : it.colTo !== undefined ? it.colTo : colFrom);
    if (isFmt) {
      return {
        op_type: 'cell_operation_type_format',
        row_from: rowFrom,
        row_to: rowTo,
        col_from: colFrom,
        col_to: colTo,
        xf: it.xf || {},
      };
    }
    return {
      op_type: 'cell_operation_type_formula',
      row_from: rowFrom,
      row_to: rowTo,
      col_from: colFrom,
      col_to: colTo,
      formula: it.formula !== undefined && it.formula !== null ? String(it.formula) : '',
    };
  }

  /** 批量设置单元格样式/数字格式：官方 cell_operation_type_format + xf，必要时回退 update_range_data */
  async batchFormat(fileId, worksheetId, formatOps, linkUrl) {
    await this.ensureAccessToken();
    if (linkUrl) this.setLink(linkUrl);
    const realFileId = await this._ensureFileId(fileId);
    const wsId = Number(worksheetId);
    const list = Array.isArray(formatOps) ? formatOps : [];
    if (!list.length) return { ok: true, formatted: 0 };
    const snakeOps = list.map((it) => this._normalizeOp(it, 'format'));
    await this._batchSend(realFileId, wsId, snakeOps);
    return { ok: true, formatted: snakeOps.length };
  }

  async batchUpdate(fileId, worksheetId, rangeData, linkUrl) {
    await this.ensureAccessToken();
    if (linkUrl) this.setLink(linkUrl);
    const realFileId = await this._ensureFileId(fileId);
    const wsId = Number(worksheetId);
    const list = Array.isArray(rangeData) ? rangeData : [];
    if (!list.length) return { ok: true, written: 0 };
    const snakeOps = list.map((it) => this._normalizeOp(it, 'formula'));
    await this._batchSend(realFileId, wsId, snakeOps);
    return { ok: true, written: snakeOps.length };
  }

  /** 单次请求同时提交数据（公式）与样式（format）操作，减少往返与等待 */
  async batchCombined(fileId, worksheetId, ops, linkUrl) {
    await this.ensureAccessToken();
    if (linkUrl) this.setLink(linkUrl);
    const realFileId = await this._ensureFileId(fileId);
    const wsId = Number(worksheetId);
    const list = Array.isArray(ops) ? ops : [];
    if (!list.length) return { ok: true, written: 0 };
    const snakeOps = list.map((it) => this._normalizeOp(it, 'formula'));
    await this._batchSend(realFileId, wsId, snakeOps);
    return { ok: true, written: snakeOps.length };
  }
}

module.exports = {
  WpsClient,
  WebSessionClient: WpsClient,
  WpsError,
  makeError,
  sleep,
};
