'use strict';

const { WpsError } = require('./errors');

const DEFAULT_BATCH_SIZE = 2000;

/** 操作覆盖的单元格数（用于统计实际生效样式的格数） */
function opCellCount(ops) {
  return (ops || []).reduce((n, op) => n + (op.row_to - op.row_from + 1) * (op.col_to - op.col_from + 1), 0);
}

/** 鉴权/权限/额度/限流类错误：重试或换接口都不会成功，应尽快停止并交给上层提示 */
function defaultIsFatal(err) {
  return err instanceof WpsError && (err.kind === 'auth' || err.kind === 'permission' || err.kind === 'quota' || err.kind === 'rate');
}

function reasonOf(err) {
  return err && err.message ? err.message : String(err);
}

/**
 * 在线表格写入网关：把「数据操作 + 样式操作」以最少的往返安全写入在线表格。
 *
 * 策略：
 * 1. 小批量（数据 + 样式总操作数 ≤ batchSize）：合并为单次 batchCombined，1 次往返完成；
 *    若合并请求失败且不是鉴权类错误，退回只写数据（样式失败不影响数据写入）。
 * 2. 大批量：数据按 batchSize 分批写入；某批被服务端拒绝时二分重试，直到定位到具体失败操作
 *    （公式写入是幂等的，重发已成功的部分不会产生副作用）。
 * 3. 样式单独分批写入，失败只记录、不阻断数据。
 *
 * 失败归属通过 recordFailure(start, end, reason) 交还调用方（下标基于 dataOps）。
 */
class SheetGateway {
  constructor({ wps, batchSize = DEFAULT_BATCH_SIZE } = {}) {
    this.wps = wps;
    this.batchSize = batchSize;
  }

  /**
   * @param {object} p
   * @param {string} p.fileId
   * @param {number|string} p.sheetId
   * @param {Array} p.dataOps 公式/文本操作（已按 0-based snake_case 归一）
   * @param {Array} [p.formatOps] 样式操作
   * @param {(start:number,end:number,reason:string)=>void} [p.recordFailure]
   * @param {(err:Error)=>boolean} [p.isFatal]
   * @returns {Promise<{authError:Error|null, phase:'data'|'style'|'', styleAppliedCount:number, styleFailed:Array, combined:boolean}>}
   */
  async write({ fileId, sheetId, dataOps = [], formatOps = [], recordFailure, isFatal } = {}) {
    const fatal = typeof isFatal === 'function' ? isFatal : defaultIsFatal;
    const styleFailed = [];
    let styleAppliedCount = 0;
    const failFormat = (chunk, reason) => {
      if (!chunk.length) return;
      styleFailed.push({ cellRef: `样式区间${chunk[0].row_from + 1}行`, reason });
    };
    const reportData = (start, end, reason) => {
      if (typeof recordFailure === 'function' && end > start) recordFailure(start, end, reason);
    };

    /* 快路径：数据 + 样式合并为一次请求 */
    if ((dataOps.length || formatOps.length) && dataOps.length + formatOps.length <= this.batchSize) {
      try {
        await this.wps.batchCombined(fileId, sheetId, [...dataOps, ...formatOps]);
        return { authError: null, phase: '', styleAppliedCount: opCellCount(formatOps), styleFailed, combined: true };
      } catch (err) {
        const reason = reasonOf(err);
        if (fatal(err)) {
          reportData(0, dataOps.length, reason);
          failFormat(formatOps, reason);
          return { authError: err, phase: 'data', styleAppliedCount: 0, styleFailed, combined: true };
        }
        // 可能是样式操作不被支持：退回仅写数据（幂等），保证「样式失败不影响数据写入」
        try {
          if (dataOps.length) await this.wps.batchCombined(fileId, sheetId, dataOps);
          failFormat(formatOps, reason);
          return { authError: null, phase: '', styleAppliedCount: 0, styleFailed, combined: true };
        } catch (retryErr) {
          const r2 = reasonOf(retryErr);
          reportData(0, dataOps.length, r2);
          failFormat(formatOps, r2);
          return {
            authError: fatal(retryErr) ? retryErr : null,
            phase: fatal(retryErr) ? 'data' : '',
            styleAppliedCount: 0,
            styleFailed,
            combined: true,
          };
        }
      }
    }

    /* 大批量：数据分批 + 二分重试 */
    let authError = null;
    let phase = '';
    const sendRange = async (a, b) => {
      try {
        await this.wps.batchUpdate(fileId, sheetId, dataOps.slice(a, b));
      } catch (err) {
        if (fatal(err)) throw err;
        if (b - a > 1) {
          const mid = a + Math.floor((b - a) / 2);
          await sendRange(a, mid);
          await sendRange(mid, b);
        } else {
          reportData(a, b, reasonOf(err));
        }
      }
    };
    for (let i = 0; i < dataOps.length; i += this.batchSize) {
      try {
        await sendRange(i, Math.min(dataOps.length, i + this.batchSize));
      } catch (err) {
        authError = err;
        phase = 'data';
        reportData(i, dataOps.length, reasonOf(err));
        break;
      }
    }

    /* 样式分批写入（失败只记录，不影响已写入的数据） */
    if (!authError && formatOps.length) {
      for (let i = 0; i < formatOps.length; i += this.batchSize) {
        const chunk = formatOps.slice(i, i + this.batchSize);
        try {
          await this.wps.batchFormat(fileId, sheetId, chunk);
          styleAppliedCount += opCellCount(chunk);
        } catch (err) {
          failFormat(chunk, reasonOf(err));
          if (fatal(err)) {
            authError = err;
            phase = 'style';
            break;
          }
        }
      }
    }

    return { authError, phase, styleAppliedCount, styleFailed, combined: false };
  }
}

module.exports = { SheetGateway, DEFAULT_BATCH_SIZE, opCellCount, defaultIsFatal };
