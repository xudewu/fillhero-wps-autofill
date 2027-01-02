'use strict';

/**
 * 在线表格结构解析（生成填表方案前的「解析向导」后端）。
 *
 * 目标：不是只猜一行表头 + 一列指标，而是把表格「看清楚」，把选择权交还给用户：
 *  - 读取一次工作表快照（前 N 行 × 前 M 列，含合并单元格范围），之后所有重算都在本地完成，不再请求网络；
 *  - 自动识别：标题行、表头行候选（按日期格数量打分）、表头占用行数（多行表头/星期子表头）、
 *    指标名称列候选、日期列与日期范围、数据行；
 *  - 统计表格状态：空表 / 只有表头 / 部分已填 / 已有数据，以及合并单元格数、公式格数、已填比例；
 *  - 用户可指定表头行 / 表头占用行数 / 指标列重新解析（命中快照缓存，秒回）。
 */

const { parseDateHeader, parseNumber, colLetter } = require('../shared/core');

const SNAPSHOT_MAX_ROWS = 120;
const SNAPSHOT_MAX_COLS = 60;
const SNAPSHOT_MAX_CELLS = 4000;
const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CANDIDATES = 5;

function textOf(cell) {
  if (!cell) return '';
  const t = cell.text !== undefined && cell.text !== null && cell.text !== '' ? cell.text : cell.original;
  return t === undefined || t === null ? '' : String(t).trim();
}

/** 是否像数字/金额/百分比/日期，用来区分「指标名称」与「数据」 */
function looksNumeric(text) {
  const t = String(text || '').trim();
  if (!t) return false;
  if (/^[-+]?[\d,]+(\.\d+)?\s*(万|亿|%|元|件|个|人|次|单|天|小时|分钟|秒)?$/.test(t)) return true;
  if (/^[¥￥$]\s*[-+]?[\d,]+(\.\d+)?/.test(t)) return true;
  if (/^[-+]?\d+(\.\d+)?%$/.test(t)) return true;
  try {
    if (parseNumber(t) !== null && parseNumber(t) !== undefined && parseNumber(t) !== '') return true;
  } catch (_) {
    /* ignore */
  }
  return false;
}

function isDateText(text) {
  const t = String(text || '').trim();
  if (!t || t.length > 16) return false;
  return !!parseDateHeader(t);
}

/** 从 getRange 返回的单元格数组构建网格与合并区域索引 */
function buildGrid(cells) {
  const grid = new Map();
  const merged = [];
  for (const c of cells || []) {
    if (!Number.isFinite(c.row) || !Number.isFinite(c.col)) continue;
    grid.set(`${c.row}:${c.col}`, c);
    if ((c.rowTo > c.row || c.colTo > c.col) && textOf(c)) {
      merged.push({
        rowFrom: c.row,
        rowTo: c.rowTo,
        colFrom: c.col,
        colTo: c.colTo,
        text: textOf(c),
      });
    }
  }
  return { grid, merged };
}

function cellText(grid, r, c) {
  return textOf(grid.get(`${r}:${c}`));
}

/** 合并单元格填充：空白格若被合并区域覆盖，返回合并区左上角的文本（用于纵向合并的指标名/分组名） */
function filledText(grid, merged, r, c) {
  const direct = cellText(grid, r, c);
  if (direct) return direct;
  for (const m of merged) {
    if (r >= m.rowFrom && r <= m.rowTo && c >= m.colFrom && c <= m.colTo) return m.text;
  }
  return '';
}

function dateKeyOrder(parsed) {
  return (parsed.month || 0) * 100 + (parsed.day || 0);
}

function makeHeaderCandidates(grid, rowCount, colCount) {
  const list = [];
  const scanRows = Math.min(rowCount, 30);
  for (let r = 0; r < scanRows; r++) {
    let nonEmpty = 0;
    let dateCount = 0;
    const sample = [];
    const dates = [];
    for (let c = 0; c < colCount; c++) {
      const t = cellText(grid, r, c);
      if (!t) continue;
      nonEmpty++;
      if (sample.length < 8) sample.push(t.slice(0, 24));
      const p = isDateText(t) ? parseDateHeader(t) : null;
      if (p) {
        dateCount++;
        dates.push(p);
      }
    }
    if (!nonEmpty) continue;
    dates.sort((a, b) => dateKeyOrder(a) - dateKeyOrder(b));
    list.push({
      row: r + 1,
      nonEmpty,
      dateCount,
      sample,
      dateFrom: dates.length ? dates[0].key : '',
      dateTo: dates.length ? dates[dates.length - 1].key : '',
    });
  }
  const withDates = list.filter((x) => x.dateCount > 0).sort((a, b) => b.dateCount - a.dateCount || a.row - b.row);
  const recommended = withDates.length ? withDates[0].row : (list.slice().sort((a, b) => b.nonEmpty - a.nonEmpty || a.row - b.row)[0] || { row: 1 }).row;
  const picked = withDates.slice(0, MAX_CANDIDATES);
  if (!picked.length) {
    const byDensity = list.slice().sort((a, b) => b.nonEmpty - a.nonEmpty || a.row - b.row).slice(0, 3);
    for (const x of byDensity) picked.push(x);
  }
  return {
    candidates: picked.map((x) => ({ ...x, recommended: x.row === recommended })),
    recommended,
    hasDateHeader: withDates.length > 0,
  };
}

/** 表头行下方紧跟的子表头行（如星期行「五 六 日…」）：无数字、无日期、短文本，且主要落在日期列上 */
function isSubHeaderRow(grid, r, colCount, dateCount, dateColSet) {
  let nonEmpty = 0;
  let inDateCols = 0;
  let numeric = 0;
  let dates = 0;
  let maxLen = 0;
  for (let c = 0; c < colCount; c++) {
    const t = cellText(grid, r, c);
    if (!t) continue;
    nonEmpty++;
    if (dateColSet.has(c + 1)) inDateCols++;
    if (t.length > maxLen) maxLen = t.length;
    if (isDateText(t)) dates++;
    if (looksNumeric(t)) numeric++;
  }
  if (!nonEmpty || numeric > 0 || dates > 0) return false;
  if (maxLen > 8) return false;
  if (inDateCols < Math.ceil(nonEmpty * 0.6)) return false;
  return nonEmpty >= Math.max(2, Math.ceil(dateCount * 0.4));
}

function detectHeaderSpan(grid, headerRow, rowCount, colCount, dateCount, dateColSet) {
  let end = headerRow;
  for (let r = headerRow; r < Math.min(rowCount, headerRow + 2); r++) {
    if (isSubHeaderRow(grid, r, colCount, dateCount, dateColSet)) end = r + 1;
    else break;
  }
  return end;
}

function makeLabelCandidates(grid, merged, headerEndRow, colCount, rowCount, dateColSet) {
  const list = [];
  const scanCols = Math.min(colCount, 12);
  const fromRow = headerEndRow; // 0-based：headerEndRow 是 1-based 的表头末行，下一行下标恰好等于它
  for (let c = 0; c < scanCols; c++) {
    if (dateColSet.has(c + 1)) continue;
    let textCount = 0;
    let numericCount = 0;
    let dateCount = 0;
    const samples = [];
    const seen = new Set();
    for (let r = fromRow; r < rowCount; r++) {
      const t = cellText(grid, r, c);
      if (!t) continue;
      if (isDateText(t)) {
        dateCount++;
        continue;
      }
      if (looksNumeric(t)) {
        numericCount++;
        continue;
      }
      textCount++;
      if (t.length <= 40 && !seen.has(t)) {
        seen.add(t);
        if (samples.length < 5) samples.push(t.slice(0, 24));
      }
    }
    if (!textCount) continue;
    list.push({
      col: c + 1,
      letter: colLetter(c + 1),
      textCount,
      numericCount,
      dateCount,
      samples,
      score: textCount - numericCount * 0.6 - dateCount,
    });
  }
  list.sort((a, b) => b.score - a.score || a.col - b.col);
  const top = list.slice(0, 4);
  return top.map((x, i) => ({ ...x, recommended: i === 0 }));
}

function detectRows(grid, merged, headerEndRow, labelCol, rowCount, maxRow) {
  const lCol = labelCol - 1;
  const rows = [];
  const limit = Math.min(rowCount, maxRow + 1);
  for (let r = headerEndRow; r < limit; r++) {
    const label = filledText(grid, merged, r, lCol);
    if (!label) continue;
    if (isDateText(label) || looksNumeric(label)) continue;
    rows.push({ row: r + 1, label: label.slice(0, 80) });
    if (rows.length >= 500) break;
  }
  return rows;
}

function buildHeaderCells(grid, merged, headerRow, headerEndRow, colCount, lastCol) {
  const cells = [];
  const maxCol = Math.min(colCount - 1, Math.max(lastCol, colCount - 1));
  for (let c = 0; c <= maxCol; c++) {
    const primary = cellText(grid, headerRow - 1, c);
    const subTexts = [];
    for (let r = headerRow; r < headerEndRow; r++) {
      const t = cellText(grid, r, c);
      if (t) subTexts.push(t);
    }
    // 表头行上方的合并分组（如合并多列的「旗舰店」「年货节」）作为分组名展示
    let group = '';
    if (headerRow > 1) {
      const above = headerRow - 2;
      for (const m of merged) {
        if (above >= m.rowFrom && above <= m.rowTo && c >= m.colFrom && c <= m.colTo && (m.colTo > m.colFrom || m.rowTo > m.rowFrom)) {
          group = m.text;
          break;
        }
      }
      if (!group) group = cellText(grid, above, c);
    }
    const anyText = [primary, ...subTexts].find((t) => t) || '';
    if (!primary && !subTexts.length && !group) continue;
    const dateSource = [primary, ...subTexts].find((t) => isDateText(t)) || '';
    const parsed = dateSource ? parseDateHeader(dateSource) : null;
    cells.push({
      col: c + 1,
      letter: colLetter(c + 1),
      text: primary || subTexts[0] || group,
      subTexts,
      group,
      combined: [group, primary, ...subTexts].filter(Boolean).join(' '),
      kind: parsed ? 'date' : 'text',
      parsed: parsed ? { year: parsed.year, month: parsed.month, day: parsed.day, key: parsed.key } : null,
    });
  }
  return cells;
}

function computeTableState({ grid, merged, rows, headerRow, headerEndRow, labelCol, colCount, lastCol, lastRow, snapshotRows, snapshotCols, allCells }) {
  const lCol = labelCol - 1;
  const dataCols = Math.max(0, Math.min(colCount - 1, lastCol) - lCol);
  let filledCells = 0;
  let totalCells = 0;
  let formulaCount = 0;
  const rowSet = new Set(rows.map((r) => r.row - 1));
  const maxColIdx = Math.min(colCount - 1, lastCol);
  for (const r of rowSet) {
    for (let c = lCol + 1; c <= maxColIdx; c++) {
      totalCells++;
      const cell = grid.get(`${r}:${c}`);
      if (cell && textOf(cell)) filledCells++;
    }
  }
  for (const c of allCells || []) {
    const orig = c && c.original !== undefined && c.original !== null ? String(c.original) : '';
    if (orig.trim().startsWith('=')) formulaCount++;
  }
  const fillRatio = totalCells ? Math.round((filledCells / totalCells) * 100) / 100 : 0;
  let state = 'empty';
  if (headerRow && rows.length === 0 && filledCells === 0) state = 'header_only';
  else if (filledCells === 0) state = 'header_only';
  else if (fillRatio >= 0.85) state = 'filled';
  else state = 'partial';
  const stateLabel = {
    empty: '空表',
    header_only: '只有表头，还没有数据',
    partial: '已有部分数据',
    filled: '已有大量数据',
  }[state];
  return {
    state,
    stateLabel,
    dataStartRow: headerEndRow + 1,
    dataRows: rows.length,
    filledCells,
    totalCells,
    fillRatio,
    mergedCount: merged.length,
    formulaCount,
    lastRow,
    lastCol,
    snapshotRows,
    snapshotCols,
    truncated: lastRow + 1 > snapshotRows || lastCol + 1 > snapshotCols,
  };
}

/**
 * 纯函数：根据快照网格识别表格结构。
 * @param {object} p
 * @param {Map} p.grid 快照网格（key: "r:c"，0-based）
 * @param {Array} p.merged 合并区域
 * @param {Array} p.allCells 原始单元格（用于统计公式格）
 * @param {number} p.rowCount 快照行数
 * @param {number} p.colCount 快照列数
 * @param {number} p.lastRow 工作表实际末行（0-based）
 * @param {number} p.lastCol 工作表实际末列（0-based）
 * @param {number} [p.headerRow] 用户指定的表头行（1-based）；不传则自动推荐
 * @param {number} [p.headerEndRow] 用户指定的表头占用末行（1-based）
 * @param {number} [p.labelCol] 用户指定的指标列（1-based）
 */
function detectStructure({ grid, merged = [], allCells = [], rowCount, colCount, lastRow, lastCol, headerRow, headerEndRow, labelCol }) {
  const warnings = [];
  const hc = makeHeaderCandidates(grid, rowCount, colCount);
  const autoHeaderRow = hc.recommended;
  const useHeaderRow = Number.isInteger(headerRow) && headerRow >= 1 && headerRow <= rowCount ? headerRow : autoHeaderRow;
  const autoDateCols = (() => {
    const set = new Set();
    for (let c = 0; c < colCount; c++) if (isDateText(cellText(grid, useHeaderRow - 1, c))) set.add(c + 1);
    return set;
  })();
  const autoDateCount = autoDateCols.size;
  const autoEnd = detectHeaderSpan(grid, useHeaderRow, rowCount, colCount, autoDateCount, autoDateCols);
  const useHeaderEnd = Number.isInteger(headerEndRow) && headerEndRow >= useHeaderRow && headerEndRow <= Math.min(rowCount, useHeaderRow + 2)
    ? headerEndRow
    : autoEnd;

  const headerCells = buildHeaderCells(grid, merged, useHeaderRow, useHeaderEnd, colCount, lastCol);
  const dateColumns = headerCells
    .filter((c) => c.kind === 'date')
    .map((c) => ({
      col: c.col,
      header: c.text,
      parsed: c.parsed,
    }));
  const dateColSet = new Set(dateColumns.map((d) => d.col));
  const headerSample = headerCells.map((c) => c.text).filter(Boolean).slice(0, 12);

  const lc = makeLabelCandidates(grid, merged, useHeaderEnd, colCount, rowCount, dateColSet);
  const autoLabelCol = lc.length ? lc[0].col : 1;
  const useLabelCol = Number.isInteger(labelCol) && labelCol >= 1 && labelCol <= Math.max(1, colCount) ? labelCol : autoLabelCol;

  const rows = detectRows(grid, merged, useHeaderEnd, useLabelCol, rowCount, lastRow);

  const titleRows = [];
  for (let r = 0; r < useHeaderRow - 1 && r < rowCount; r++) {
    const texts = [];
    for (let c = 0; c < colCount && texts.length < 3; c++) {
      const t = cellText(grid, r, c);
      if (t) texts.push(t.slice(0, 30));
    }
    if (texts.length) titleRows.push({ row: r + 1, texts });
  }

  if (!hc.hasDateHeader) {
    warnings.push('没有识别到日期表头（支持 1/1、12月22日、2026-12-22、12/22 等）。如果这张表不是按日期分列的，可能不适合用「模板回填」；可以在下方手动指定表头行再试。');
  } else if (!dateColumns.length) {
    warnings.push(`第 ${useHeaderRow} 行没有识别到日期列，请换一行表头，或检查表头格式。`);
  }
  if (!rows.length) {
    warnings.push('没有识别到指标行，请确认「指标名称列」是否正确。');
  }

  const tableState = computeTableState({
    grid, merged, rows, headerRow: useHeaderRow, headerEndRow: useHeaderEnd, labelCol: useLabelCol,
    colCount, lastCol, lastRow, snapshotRows: rowCount, snapshotCols: colCount, allCells,
  });
  if (tableState.truncated) {
    warnings.push(`状态统计基于前 ${rowCount} 行 × 前 ${colCount} 列的快照，工作表实际为 ${lastRow + 1} 行 × ${lastCol + 1} 列。`);
  }

  const spanOptions = [];
  for (let n = 1; n <= 3; n++) {
    const end = useHeaderRow + n - 1;
    if (end > rowCount) break;
    spanOptions.push({
      headerRow: useHeaderRow,
      headerEndRow: end,
      rows: n,
      recommended: end === autoEnd,
    });
  }

  return {
    headerRow: useHeaderRow,
    headerEndRow: useHeaderEnd,
    labelCol: useLabelCol,
    auto: {
      headerRow: autoHeaderRow,
      headerEndRow: autoEnd,
      labelCol: autoLabelCol,
    },
    dateColumns,
    headerCells,
    headerSample,
    rows,
    titleRows,
    headerCandidates: hc.candidates,
    headerSpanOptions: spanOptions,
    labelCandidates: lc,
    tableState,
    warnings,
  };
}

/* ============================================================
 * 带快照缓存的解析服务
 * ============================================================ */

async function readSnapshot(wps, fileId, sheetId, lastRow, lastCol) {
  const rowTo = Math.min(lastRow, SNAPSHOT_MAX_ROWS - 1);
  const colTo = Math.min(lastCol, SNAPSHOT_MAX_COLS - 1);
  const cols = colTo + 1;
  const rows = rowTo + 1;
  const cells = [];
  const maxCells = SNAPSHOT_MAX_CELLS;
  if (rows * cols <= maxCells) {
    const list = await wps.getRange(fileId, sheetId, { rowFrom: 0, rowTo, colFrom: 0, colTo });
    cells.push(...(list || []));
  } else {
    const rowsPerChunk = Math.max(1, Math.floor(maxCells / cols));
    const chunks = [];
    for (let r = 0; r <= rowTo; r += rowsPerChunk) {
      chunks.push({ rowFrom: r, rowTo: Math.min(rowTo, r + rowsPerChunk - 1), colFrom: 0, colTo });
    }
    let next = 0;
    const worker = async () => {
      while (next < chunks.length) {
        const ch = chunks[next++];
        const list = await wps.getRange(fileId, sheetId, ch);
        cells.push(...(list || []));
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, chunks.length) }, () => worker()));
  }
  const { grid, merged } = buildGrid(cells);
  return { grid, merged, allCells: cells, rowCount: rows, colCount: cols };
}

class SheetInspector {
  constructor({ cacheTtlMs = CACHE_TTL_MS } = {}) {
    this.cacheTtlMs = cacheTtlMs;
    this.snapshotCache = new Map();
  }

  clearCache() {
    this.snapshotCache.clear();
  }

  async inspect(wps, payload = {}) {
    const linkUrl = String(payload.linkUrl || '').trim();
    let fileId = String(payload.fileId || '').trim();
    let driveId = String(payload.driveId || '').trim();
    let resolvedFromLink = false;
    if (typeof wps.setLink === 'function') wps.setLink(linkUrl);
    if (!fileId) {
      if (!linkUrl) throw new Error('请先填写在线表格链接，或填写文件 ID。');
      const meta = await wps.resolveLink(linkUrl);
      fileId = meta.fileId;
      driveId = meta.driveId || driveId;
      resolvedFromLink = true;
    }
    const sheets = await wps.getSheets(fileId);
    const warnings = [];
    let selected = null;
    if (payload.worksheetName) {
      selected = sheets.find((s) => s.name === payload.worksheetName) || null;
      if (!selected) warnings.push(`没有找到工作表「${payload.worksheetName}」，已改为「${(sheets.find((s) => !s.hidden) || sheets[0]).name}」。`);
    }
    if (!selected) selected = sheets.find((s) => !s.hidden) || sheets[0];
    const area = selected.activeArea || {};
    let lastCol = area.col_to !== undefined && area.col_to !== null ? Number(area.col_to) : selected.maxCol - 1;
    let lastRow = area.row_to !== undefined && area.row_to !== null ? Number(area.row_to) : selected.maxRow - 1;
    if (!Number.isFinite(lastCol) || lastCol < 0) lastCol = 0;
    if (!Number.isFinite(lastRow) || lastRow < 0) lastRow = 0;
    lastCol = Math.min(lastCol, 199);
    lastRow = Math.min(lastRow, 5000);

    const base = {
      fileId,
      driveId,
      resolvedFromLink,
      sheets: sheets.map((s) => ({
        sheetId: s.sheetId,
        name: s.name,
        index: s.index,
        hidden: !!s.hidden,
        empty: !!s.empty,
        maxRow: s.maxRow,
        maxCol: s.maxCol,
      })),
      worksheetName: selected.name,
      sheetId: selected.sheetId,
      lastRow,
      lastCol,
      loadedAt: Date.now(),
      cached: false,
    };

    if (selected.empty) {
      const structure = detectStructure({ grid: new Map(), merged: [], allCells: [], rowCount: 1, colCount: 1, lastRow, lastCol });
      structure.warnings = [...warnings, '这个工作表目前是空的，没有可识别的表头和数据行。'];
      return { ...base, structure };
    }

    const key = `${fileId}:${selected.sheetId}`;
    let snap = this.snapshotCache.get(key);
    const fresh = snap && Date.now() - snap.at < this.cacheTtlMs;
    if (!fresh || payload.refresh) {
      try {
        const data = await readSnapshot(wps, fileId, selected.sheetId, lastRow, lastCol);
        snap = { ...data, at: Date.now(), lastRow, lastCol };
        this.snapshotCache.set(key, snap);
      } catch (err) {
        // 空表/越界类错误：当作空快照处理
        snap = { grid: new Map(), merged: [], allCells: [], rowCount: 1, colCount: 1, at: Date.now(), lastRow, lastCol };
        this.snapshotCache.set(key, snap);
      }
    } else {
      base.cached = true;
      base.loadedAt = snap.at;
    }

    const structure = detectStructure({
      grid: snap.grid,
      merged: snap.merged,
      allCells: snap.allCells,
      rowCount: snap.rowCount,
      colCount: snap.colCount,
      lastRow: snap.lastRow !== undefined ? snap.lastRow : lastRow,
      lastCol: snap.lastCol !== undefined ? snap.lastCol : lastCol,
      headerRow: Number.isInteger(payload.headerRow) ? payload.headerRow : undefined,
      headerEndRow: Number.isInteger(payload.headerEndRow) ? payload.headerEndRow : undefined,
      labelCol: Number.isInteger(payload.labelCol) ? payload.labelCol : undefined,
    });
    structure.warnings = [...warnings, ...structure.warnings];
    return { ...base, structure };
  }
}

module.exports = {
  SheetInspector,
  detectStructure,
  buildGrid,
  filledText,
  looksNumeric,
  isDateText,
  SNAPSHOT_MAX_ROWS,
  SNAPSHOT_MAX_COLS,
};
