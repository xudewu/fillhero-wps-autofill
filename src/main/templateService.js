'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ExcelJS = require('exceljs');
const {
  parseDateHeader,
  parseTemplateDate,
  parseNumber,
  buildDateMap,
  matchDateColumns,
  buildWritePlan,
  colLetter,
  cellRef,
  normalizeText,
  normalizeLabel,
  dateKey,
  valuesEqual,
} = require('../shared/core');
const { makeError, WpsError, sleep } = require('./wps');

const TEMPLATE_SHEET = '填报数据';
const GUIDE_SHEET = '填写说明';
const MAX_TEMPLATE_ROWS = 5000;
const MAX_TEMPLATE_DAYS = 366;
const BATCH_SIZE = 500;

/* ============================================================
 * 基础工具
 * ============================================================ */

function plainValue(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v;
  if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') return v;
  if (typeof v === 'object') {
    if (Array.isArray(v.richText)) return v.richText.map((t) => t.text || '').join('');
    if (Object.prototype.hasOwnProperty.call(v, 'result')) return plainValue(v.result);
    if (Object.prototype.hasOwnProperty.call(v, 'text')) return plainValue(v.text);
    if (Object.prototype.hasOwnProperty.call(v, 'error')) return '';
  }
  return String(v);
}

function isEmptyValue(v) {
  return v === '' || v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
}

function toGrid(cells) {
  const map = new Map();
  for (const c of cells || []) {
    if (!Number.isFinite(c.row) || !Number.isFinite(c.col)) continue;
    map.set(`${c.row}:${c.col}`, c);
  }
  return map;
}

function gridText(grid, row, col) {
  const c = grid.get(`${row}:${col}`);
  if (!c) return '';
  const text = c.text !== undefined && c.text !== '' ? c.text : c.original;
  return text === undefined || text === null ? '' : String(text).trim();
}

function safeFileName(name) {
  return String(name || '填表方案')
    .replace(/[\\/:*?"<>|\r\n\t]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60) || '填表方案';
}

function buildTemplateFileName(scheme, startDate, endDate) {
  const base = safeFileName(scheme && scheme.name);
  const range = startDate === endDate ? startDate : `${startDate}_至_${endDate}`;
  return `填报表_${base}_${range}.xlsx`;
}

function parseStrictDate(str) {
  if (typeof str !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(str)) return null;
  const p = parseTemplateDate(str, new Date().getFullYear());
  return p ? p.key : null;
}

function enumerateDates(startKey, endKey) {
  const sp = parseStrictDate(startKey);
  const ep = parseStrictDate(endKey || startKey);
  if (!sp || !ep) throw makeError('config', '日期格式不正确，请使用 YYYY-MM-DD（例如 2026-12-23）。');
  if (sp > ep) throw makeError('config', '结束日期不能早于开始日期。');
  const [sy, sm, sd] = sp.split('-').map(Number);
  const [ey, em, ed] = ep.split('-').map(Number);
  const start = Date.UTC(sy, sm - 1, sd);
  const end = Date.UTC(ey, em - 1, ed);
  const days = Math.round((end - start) / 86400000) + 1;
  if (days > MAX_TEMPLATE_DAYS) throw makeError('config', `一次最多生成 ${MAX_TEMPLATE_DAYS} 天的模板，请缩小日期范围。`);
  const out = [];
  for (let t = start; t <= end; t += 86400000) {
    const d = new Date(t);
    out.push({ key: dateKey(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()), y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() });
  }
  return out;
}

/* ============================================================
 * 模板生成
 * ============================================================ */

async function generateTemplateFile({ scheme, startDate, endDate, filePath }) {
  const enabledRows = (scheme.rows || []).filter((r) => r.enabled !== false);
  if (!enabledRows.length) {
    throw makeError('scheme', '这个方案还没有勾选要填的行，请先在「填表方案」里设置。');
  }
  const dates = enumerateDates(startDate, endDate || startDate);
  const total = dates.length * enabledRows.length;
  if (total > MAX_TEMPLATE_ROWS) {
    throw makeError('config', `模板共有 ${total} 行数据，超过单次上限 ${MAX_TEMPLATE_ROWS} 行，请减少日期范围或勾选行数。`);
  }

  const wb = new ExcelJS.Workbook();
  wb.creator = '填表侠 · WPS 自动填表助手';
  wb.title = `${scheme.name} 填报模板`;
  wb.created = new Date();

  const ws = wb.addWorksheet(TEMPLATE_SHEET, {
    views: [{ state: 'frozen', ySplit: 1 }],
    properties: { defaultRowHeight: 22 },
  });
  ws.columns = [
    { key: 'date', width: 16 },
    { key: 'label', width: 30 },
    { key: 'value', width: 20 },
  ];

  const headerRow = ws.getRow(1);
  headerRow.height = 32;
  const headers = ['日期', '指标', '数值'];
  headers.forEach((h, i) => {
    const cell = headerRow.getCell(i + 1);
    cell.value = h;
    cell.font = { name: '微软雅黑', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF16294A' } };
    cell.alignment = { horizontal: i === 2 ? 'right' : 'left', vertical: 'middle', indent: i === 2 ? 0 : 1 };
    cell.border = { bottom: { style: 'thin', color: { argb: 'FF0E1E38' } } };
  });
  headerRow.commit();

  let rowNo = 2;
  for (const d of dates) {
    let firstOfDate = true;
    for (const r of enabledRows) {
      const isGroupStart = firstOfDate;
      firstOfDate = false;
      const row = ws.getRow(rowNo);
      row.height = 23;

      const dateCell = row.getCell(1);
      dateCell.value = new Date(d.y, d.m - 1, d.d);
      dateCell.numFmt = 'yyyy-mm-dd';
      dateCell.font = { name: '微软雅黑', size: 10.5, color: { argb: 'FF33415C' } };
      dateCell.alignment = { horizontal: 'left', vertical: 'middle', indent: 1 };

      const labelCell = row.getCell(2);
      labelCell.value = r.label;
      labelCell.font = { name: '微软雅黑', size: 10.5, color: { argb: 'FF1F2937' } };
      labelCell.alignment = { horizontal: 'left', vertical: 'middle', indent: 1 };

      const valueCell = row.getCell(3);
      valueCell.value = null;
      valueCell.numFmt = r.type === 'text' ? '@' : 'General';
      valueCell.font = { name: '微软雅黑', size: 10.5, color: { argb: 'FF1D4ED8' }, bold: true };
      valueCell.alignment = { horizontal: 'right', vertical: 'middle', indent: 1 };
      valueCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF9E6' } };
      valueCell.border = {
        left: { style: 'thin', color: { argb: 'FFE8C97A' } },
        right: { style: 'thin', color: { argb: 'FFE8C97A' } },
        top: { style: 'thin', color: { argb: 'FFF1DDA8' } },
        bottom: { style: 'thin', color: { argb: 'FFF1DDA8' } },
      };

      const borderColor = isGroupStart && rowNo > 2 ? 'FFB8C6E0' : 'FFE7ECF6';
      for (let c = 1; c <= 3; c++) {
        const cell = row.getCell(c);
        cell.border = {
          ...(cell.border || {}),
          bottom: { style: isGroupStart && rowNo > 2 ? 'medium' : 'thin', color: { argb: borderColor } },
        };
      }
      row.commit();
      rowNo++;
    }
  }
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 3 } };

  // 填写说明
  const gs = wb.addWorksheet(GUIDE_SHEET, { properties: { defaultRowHeight: 22 } });
  gs.columns = [{ width: 20 }, { width: 96 }];
  gs.mergeCells('A1:B1');
  const title = gs.getCell('A1');
  title.value = '填表侠 · 填报模板使用说明';
  title.font = { name: '微软雅黑', size: 16, bold: true, color: { argb: 'FFFFFFFF' } };
  title.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF16294A' } };
  title.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  gs.getRow(1).height = 38;

  const meta = [
    ['方案名称', scheme.name],
    ['在线表格', scheme.linkUrl || scheme.fileId || '—'],
    ['工作表', scheme.worksheetName || '—'],
    ['填报日期', dates.length === 1 ? dates[0].key : `${dates[0].key} 至 ${dates[dates.length - 1].key}（共 ${dates.length} 天）`],
    ['包含指标', enabledRows.map((r) => r.label).join('、')],
    ['数据行数', `${total} 行（${dates.length} 天 × ${enabledRows.length} 个指标）`],
    ['生成时间', new Date().toLocaleString('zh-CN', { hour12: false })],
  ];
  let gr = 3;
  for (const [k, v] of meta) {
    const kc = gs.getCell(`A${gr}`);
    kc.value = k;
    kc.font = { name: '微软雅黑', size: 10.5, bold: true, color: { argb: 'FF475569' } };
    kc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3F6FC' } };
    kc.alignment = { vertical: 'middle', indent: 1 };
    const vc = gs.getCell(`B${gr}`);
    vc.value = v;
    vc.font = { name: '微软雅黑', size: 10.5, color: { argb: 'FF1F2937' } };
    vc.alignment = { vertical: 'middle', wrapText: true, indent: 1 };
    gs.getRow(gr).height = 24;
    gr++;
  }

  gr += 1;
  gs.mergeCells(`A${gr}:B${gr}`);
  const sec = gs.getCell(`A${gr}`);
  sec.value = '填写规则';
  sec.font = { name: '微软雅黑', size: 11.5, bold: true, color: { argb: 'FF1D4ED8' } };
  sec.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEAF1FF' } };
  sec.alignment = { vertical: 'middle', indent: 1 };
  gs.getRow(gr).height = 28;
  gr++;

  const rules = [
    '1. 只需在「填报数据」工作表的 C 列「数值」中填写数据。日期与指标已预填，请勿修改表头名称。',
    '2. 日期决定写入位置：例如日期为 2026-12-23，数据会写入在线表格中表头为「12月23日」的那一列；修改日期即可改填到其他日期。',
    '3. 指标名称必须与方案中勾选的行名称一致，否则导入时会提示错误，不会写入在线表格。',
    '4. 数值为空的整行会被自动跳过；同一日期、同一指标不要重复填写，重复会提示错误。',
    '5. 数值支持千分位（1,234.56）、货币符号（¥1234）和百分号（12% 会写成 0.12）。',
    '6. 导入时软件会先读取在线表头、核对日期列并生成写入预览；确认后才会真正写入。',
    '7. 如果在线表格里还没有对应日期的列，请先在线添加该日期列，或把模板里的日期改成已有日期。',
  ];
  for (const text of rules) {
    gs.mergeCells(`A${gr}:B${gr}`);
    const c = gs.getCell(`A${gr}`);
    c.value = text;
    c.font = { name: '微软雅黑', size: 10.5, color: { argb: 'FF334155' } };
    c.alignment = { vertical: 'middle', wrapText: true, indent: 1 };
    gs.getRow(gr).height = 30;
    gr++;
  }

  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  await wb.xlsx.writeFile(filePath);

  return {
    filePath,
    fileName: path.basename(filePath),
    totalRows: total,
    days: dates.length,
    metrics: enabledRows.length,
    startDate: dates[0].key,
    endDate: dates[dates.length - 1].key,
  };
}

/* ============================================================
 * 模板解析
 * ============================================================ */

const HEADER_ALIASES = {
  date: ['日期', '填报日期', 'date'],
  label: ['指标', '指标名称', '项目', '行名称', '名称', 'label'],
  value: ['数值', '值', '数据', '内容', 'value'],
};

function matchHeaderKey(text) {
  const t = normalizeText(text).replace(/\s+/g, '').toLowerCase();
  for (const [key, aliases] of Object.entries(HEADER_ALIASES)) {
    if (aliases.some((a) => a.toLowerCase() === t)) return key;
  }
  return null;
}

async function parseTemplateFile(filePath, { defaultYear } = {}) {
  if (!filePath || !fs.existsSync(filePath)) {
    throw makeError('template', '找不到模板文件，请重新选择。');
  }
  const ext = path.extname(filePath).toLowerCase();
  if (ext !== '.xlsx') {
    throw makeError('template', '仅支持 .xlsx 格式的模板，请使用软件生成的模板填写数据。');
  }
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.readFile(filePath);
  } catch (err) {
    throw makeError('template', '无法读取这个 Excel 文件，请确认文件未损坏且不是加密文件。');
  }
  const ws = wb.getWorksheet(TEMPLATE_SHEET) || wb.worksheets.find((w) => w && w.name && w.name.includes('填报')) || wb.worksheets[0];
  if (!ws) throw makeError('template', '模板里没有工作表，请使用软件重新生成模板。');

  const colMap = {};
  const headerRow = ws.getRow(1);
  for (let c = 1; c <= 20; c++) {
    const key = matchHeaderKey(plainValue(headerRow.getCell(c).value));
    if (key && colMap[key] === undefined) colMap[key] = c;
  }
  const missing = ['date', 'label', 'value'].filter((k) => !colMap[k]);
  if (missing.length) {
    const names = missing.map((k) => ({ date: '日期', label: '指标', value: '数值' })[k]).join('、');
    throw makeError('template', `模板格式不正确：第 1 行缺少「${names}」列。请使用软件生成的模板，不要修改表头。`);
  }

  const issues = [];
  const entries = [];
  const skipped = [];
  let totalRows = 0;
  const maxRow = Math.min(ws.rowCount || 1, 6000);
  if ((ws.rowCount || 0) > 6000) {
    issues.push({ type: 'too_many_rows', message: '模板行数超过 6000 行，请拆分后分批导入。' });
  }
  const year = defaultYear || new Date().getFullYear();

  for (let r = 2; r <= maxRow; r++) {
    const row = ws.getRow(r);
    const dateRaw = plainValue(row.getCell(colMap.date).value);
    const labelRaw = plainValue(row.getCell(colMap.label).value);
    const valueRaw = plainValue(row.getCell(colMap.value).value);
    if (isEmptyValue(dateRaw) && isEmptyValue(labelRaw) && isEmptyValue(valueRaw)) continue;
    totalRows++;
    if (isEmptyValue(dateRaw)) {
      issues.push({ type: 'date_missing', templateRow: r, message: `模板第 ${r} 行缺少日期` });
      continue;
    }
    const dateParsed = parseTemplateDate(dateRaw, year);
    if (!dateParsed) {
      issues.push({ type: 'date_invalid', templateRow: r, message: `模板第 ${r} 行的日期「${String(dateRaw)}」无法识别，请使用 2026-12-23 这样的格式` });
      continue;
    }
    if (isEmptyValue(labelRaw)) {
      issues.push({ type: 'label_missing', templateRow: r, message: `模板第 ${r} 行缺少指标名称` });
      continue;
    }
    const label = normalizeText(labelRaw).replace(/\s+/g, ' ');
    if (isEmptyValue(valueRaw)) {
      skipped.push({ templateRow: r, date: dateParsed.key, label });
      continue;
    }
    entries.push({
      templateRow: r,
      dateKey: dateParsed.key,
      dateText: dateParsed.key,
      label,
      rawValue: valueRaw,
    });
  }

  return { entries, issues, skipped, skippedBlank: skipped.length, totalRows };
}

/** 读取模板「填写说明」里记录的方案名称、在线链接等工作簿元信息（用于自动识别模板属于哪个方案） */
async function readTemplateMeta(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return {};
  try {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(filePath);
    const gs = wb.getWorksheet(GUIDE_SHEET);
    if (!gs) return {};
    const meta = {};
    for (let r = 1; r <= Math.min(gs.rowCount || 20, 40); r++) {
      const k = String(plainValue(gs.getCell(`A${r}`).value) || '').trim();
      const v = plainValue(gs.getCell(`B${r}`).value);
      if (k === '方案名称' || k === '在线表格' || k === '工作表') {
        meta[k] = v === undefined || v === null ? '' : String(v).trim();
      }
    }
    return meta;
  } catch (_) {
    return {};
  }
}

/* ============================================================
 * 方案解析（读取在线表格结构）
 * ============================================================ */

function sheetBounds(sheet) {
  const area = sheet.activeArea || {};
  let lastCol = area.col_to !== undefined && area.col_to !== null ? Number(area.col_to) : sheet.maxCol - 1;
  let lastRow = area.row_to !== undefined && area.row_to !== null ? Number(area.row_to) : sheet.maxRow - 1;
  if (!Number.isFinite(lastCol) || lastCol < 0) lastCol = 0;
  if (!Number.isFinite(lastRow) || lastRow < 0) lastRow = 0;
  lastCol = Math.min(lastCol, 199);
  lastRow = Math.min(lastRow, 5000);
  return { lastCol, lastRow };
}

async function analyzeScheme(wps, payload) {
  const headerRow = Math.max(1, parseInt(payload.headerRow, 10) || 1);
  const labelCol = Math.max(1, parseInt(payload.labelCol, 10) || 1);
  const linkUrl = String(payload.linkUrl || '').trim();
  let fileId = String(payload.fileId || '').trim();
  let driveId = String(payload.driveId || '').trim();
  let resolvedFromLink = false;
  if (typeof wps.setLink === 'function') wps.setLink(linkUrl);

  if (!fileId || linkUrl) {
    if (!linkUrl && fileId) {
      // 仅传了文件 ID 时直接使用
    } else if (!linkUrl) {
      throw makeError('config', '请先填写在线表格链接，或直接填写文件 ID。');
    } else {
      const meta = await wps.resolveLink(linkUrl);
      fileId = meta.fileId;
      driveId = meta.driveId || driveId;
      resolvedFromLink = true;
    }
  }

  const sheets = await wps.getSheets(fileId);
  let selected = null;
  const warnings = [];
  if (payload.worksheetName) {
    selected = sheets.find((s) => s.name === payload.worksheetName) || null;
    if (!selected) warnings.push(`没有找到工作表「${payload.worksheetName}」，已改为「${(sheets.find((s) => !s.hidden) || sheets[0]).name}」。`);
  }
  if (!selected) selected = sheets.find((s) => !s.hidden) || sheets[0];

  const { lastCol, lastRow } = sheetBounds(selected);
  const result = {
    fileId,
    driveId,
    resolvedFromLink,
    sheets,
    worksheetName: selected.name,
    sheetId: selected.sheetId,
    headerRow,
    labelCol,
    dateColumns: [],
    rows: [],
    headerSample: [],
    lastRow,
    lastCol,
    loadedAt: Date.now(),
    warnings,
  };

  if (selected.empty) {
    warnings.push('这个工作表目前是空的，没有可识别的表头和数据行。');
    return result;
  }

  const hRow = headerRow - 1;
  const lCol = labelCol - 1;
  const labelLastRow = Math.min(lastRow, hRow + 200);
  const [headerCells, labelCells] = await Promise.all([
    hRow <= lastRow && lastCol >= 0
      ? wps.getRange(fileId, selected.sheetId, { rowFrom: hRow, rowTo: hRow, colFrom: 0, colTo: lastCol }).catch((err) => {
          if (err instanceof WpsError && (err.code === 400000003 || err.code === 400000002)) return [];
          throw err;
        })
      : Promise.resolve([]),
    lCol <= lastCol && labelLastRow >= hRow
      ? wps.getRange(fileId, selected.sheetId, { rowFrom: hRow, rowTo: labelLastRow, colFrom: lCol, colTo: lCol }).catch((err) => {
          if (err instanceof WpsError && (err.code === 400000003 || err.code === 400000002)) return [];
          throw err;
        })
      : Promise.resolve([]),
  ]);

  const hGrid = toGrid(headerCells);
  const sample = [];
  for (let c = 0; c <= lastCol; c++) {
    const text = gridText(hGrid, hRow, c);
    if (!text) continue;
    if (sample.length < 12) sample.push(text);
    const parsed = parseDateHeader(text);
    if (parsed) {
      result.dateColumns.push({
        col: c + 1,
        header: text,
        parsed: { year: parsed.year, month: parsed.month, day: parsed.day, key: parsed.key },
      });
    }
  }
  result.headerSample = sample;

  const lGrid = toGrid(labelCells);
  for (let r = hRow + 1; r <= labelLastRow; r++) {
    const label = gridText(lGrid, r, lCol);
    if (!label) continue;
    result.rows.push({ row: r + 1, label });
  }

  if (!result.dateColumns.length) {
    warnings.push('没有在表头行识别到日期列（支持 12月22日、2026-12-22、12/22 等格式）。请确认表头行是否正确。');
  }
  if (!result.rows.length) {
    warnings.push('没有在指标名称列识别到数据行，请确认表头行和指标名称列是否正确。');
  }
  return result;
}

/* ============================================================
 * 回填服务
 * ============================================================ */

class FillService {
  constructor({ wps, store }) {
    this.wps = wps;
    this.store = store;
    this.previewCache = new Map();
  }

  async generateTemplate({ schemeId, scheme, startDate, endDate, filePath }) {
    const target = scheme || (schemeId ? this.store.getScheme(schemeId) : null);
    if (!target) throw makeError('scheme', '找不到这个填表方案。');
    const result = await generateTemplateFile({ scheme: target, startDate, endDate, filePath });
    this.store.addHistory({
      type: 'template',
      status: 'success',
      schemeId: target.id,
      schemeName: target.name,
      summary: `生成 ${result.days} 天 × ${result.metrics} 个指标，共 ${result.totalRows} 行模板`,
      detail: result.fileName,
    });
    return result;
  }

  async _loadOnlineContext(scheme) {
    const linkUrl = scheme.linkUrl || '';
    if (typeof this.wps.setLink === 'function') this.wps.setLink(linkUrl);
    let fileId = scheme.fileId || '';
    if (linkUrl) {
      try {
        const meta = await this.wps.resolveLink(linkUrl);
        fileId = meta.fileId;
      } catch (err) {
        if (!fileId) throw err;
      }
    }
    if (!fileId) {
      if (!linkUrl) throw makeError('scheme', '方案里还没有在线表格链接或文件 ID，请先到「填表方案」解析表格。');
      const meta = await this.wps.resolveLink(linkUrl);
      fileId = meta.fileId;
    }
    const sheets = await this.wps.getSheets(fileId);
    const sheet = sheets.find((s) => s.name === scheme.worksheetName) || sheets.find((s) => !s.hidden) || sheets[0];
    const { lastCol, lastRow } = sheetBounds(sheet);
    const headerRow = Math.max(1, parseInt(scheme.headerRow, 10) || 1);
    const labelCol = Math.max(1, parseInt(scheme.labelCol, 10) || 1);
    const hRow = headerRow - 1;
    let dateColumns = [];
    let headerSample = [];
    if (!sheet.empty && hRow <= lastRow) {
      const cells = await this.wps.getRange(fileId, sheet.sheetId, { rowFrom: hRow, rowTo: hRow, colFrom: 0, colTo: lastCol });
      const grid = toGrid(cells);
      for (let c = 0; c <= lastCol; c++) {
        const text = gridText(grid, hRow, c);
        if (!text) continue;
        if (headerSample.length < 12) headerSample.push(text);
        const parsed = parseDateHeader(text);
        if (parsed) {
          dateColumns.push({
            col: c + 1,
            header: text,
            parsed: { year: parsed.year, month: parsed.month, day: parsed.day, key: parsed.key },
          });
        }
      }
    }
    return { fileId, sheets, sheet, lastCol, lastRow, headerRow, labelCol, dateColumns, headerSample };
  }

  async _readCellMap(fileId, sheetId, cells) {
    const map = new Map();
    if (!cells.length) return map;
    const rows = [...new Set(cells.map((c) => c.row))].sort((a, b) => a - b);
    const cols = [...new Set(cells.map((c) => c.col))].sort((a, b) => a - b);
    const minRow = rows[0];
    const maxRow = rows[rows.length - 1];
    const minCol = cols[0];
    const maxCol = cols[cols.length - 1];
    const area = (maxRow - minRow + 1) * (maxCol - minCol + 1);
    const collect = (list) => {
      const g = toGrid(list);
      for (const c of cells) {
        const ref = cellRef(c.row, c.col);
        if (map.has(ref)) continue;
        const cell = g.get(`${c.row - 1}:${c.col - 1}`);
        map.set(ref, cell ? (cell.text !== '' ? cell.text : cell.original) : '');
      }
    };
    if (area <= 30000) {
      const list = await this.wps.getRange(fileId, sheetId, {
        rowFrom: minRow - 1,
        rowTo: maxRow - 1,
        colFrom: minCol - 1,
        colTo: maxCol - 1,
      });
      collect(list);
    } else {
      // 范围过大时按行读取
      for (const row of rows) {
        const rowCells = cells.filter((c) => c.row === row);
        const rMin = Math.min(...rowCells.map((c) => c.col));
        const rMax = Math.max(...rowCells.map((c) => c.col));
        const list = await this.wps.getRange(fileId, sheetId, {
          rowFrom: row - 1,
          rowTo: row - 1,
          colFrom: rMin - 1,
          colTo: rMax - 1,
        });
        const g = toGrid(list);
        for (const c of rowCells) {
          const cell = g.get(`${c.row - 1}:${c.col - 1}`);
          map.set(cellRef(c.row, c.col), cell ? (cell.text !== '' ? cell.text : cell.original) : '');
        }
        await sleep(120);
      }
    }
    return map;
  }

  async previewImport({ schemeId, filePath, skipExisting = false }) {
    const scheme = this.store.getScheme(schemeId);
    if (!scheme) throw makeError('scheme', '找不到这个填表方案，请重新选择。');
    const enabledRows = (scheme.rows || []).filter((r) => r.enabled !== false);
    if (!enabledRows.length) throw makeError('scheme', '这个方案还没有勾选要填的行，请先到「填表方案」设置。');

    const online = await this._loadOnlineContext(scheme);
    const parsed = await parseTemplateFile(filePath, { defaultYear: new Date().getFullYear() });
    const dateMap = buildDateMap(online.dateColumns);
    const plan = buildWritePlan(parsed.entries, scheme, dateMap);

    const issues = [...parsed.issues, ...plan.issues];
    // 同一日期缺失/歧义只保留一条
    const seenIssue = new Set();
    const dedupedIssues = [];
    for (const it of issues) {
      const k = `${it.type}|${it.date || ''}|${it.templateRow || ''}|${it.message}`;
      if (seenIssue.has(k)) continue;
      seenIssue.add(k);
      dedupedIssues.push(it);
    }

    // 日期映射汇总（按模板中出现的日期排序）
    const dateKeys = [...new Set(parsed.entries.map((e) => e.dateKey))].sort();
    const dateMappings = dateKeys.map((dk) => {
      const matches = matchDateColumns(dk, dateMap);
      return {
        date: dk,
        status: matches.length === 1 ? 'ok' : matches.length === 0 ? 'missing' : 'ambiguous',
        cols: matches.map((m) => ({ col: m.col, letter: colLetter(m.col), header: m.header })),
      };
    });

    const cells = plan.cells;
    const currentMap = cells.length ? await this._readCellMap(online.fileId, online.sheet.sheetId, cells) : new Map();
    let overwriteCount = 0;
    let sameCount = 0;
    let skipExistingCount = 0;
    for (const c of cells) {
      const cur = currentMap.get(c.cellRef) || '';
      c.currentValue = cur;
      const same = cur !== '' && valuesEqual(c.value, cur, c.type);
      c.same = same;
      // 「只填空白格」模式：在线单元格只要已有内容（无论是否相同），一律跳过不写入
      c.skippedExisting = !!(skipExisting && cur.trim() !== '');
      c.overwrite = !c.skippedExisting && cur.trim() !== '' && !same;
      if (c.skippedExisting) skipExistingCount++;
      if (c.overwrite) overwriteCount++;
      if (c.same && !c.skippedExisting) sameCount++;
    }
    const writeCells = cells.filter((c) => !c.skippedExisting);
    const canWrite = dedupedIssues.length === 0 && writeCells.length > 0;
    const cannotReason = dedupedIssues.length ? 'issues' : writeCells.length ? '' : (skipExistingCount > 0 && cells.length > 0 ? 'all_skipped' : 'no_data');

    // 行标签核对（仅提示，不阻止写入）
    const labelWarnings = [];
    if (cells.length) {
      const rows = [...new Set(cells.map((c) => c.row))].sort((a, b) => a - b);
      const lCol = Math.max(1, parseInt(scheme.labelCol, 10) || 1);
      try {
        const list = await this.wps.getRange(online.fileId, online.sheet.sheetId, {
          rowFrom: rows[0] - 1,
          rowTo: rows[rows.length - 1] - 1,
          colFrom: lCol - 1,
          colTo: lCol - 1,
        });
        const g = toGrid(list);
        for (const r of rows) {
          const def = enabledRows.find((x) => x.row === r);
          if (!def) continue;
          const actual = gridText(g, r - 1, lCol - 1);
          if (normalizeLabel(actual) !== normalizeLabel(def.label)) {
            labelWarnings.push(
              actual
                ? `在线表格第 ${r} 行的指标是「${actual}」，与方案中设置的「${def.label}」不一致，请确认行号是否变化。`
                : `在线表格第 ${r} 行的指标名称为空，与方案中设置的「${def.label}」不一致，请确认行号是否变化。`
            );
          }
        }
      } catch (_) {
        // 标签核对失败不影响主流程
      }
    }

    const previewId = crypto.randomUUID();
    const preview = {
      previewId,
      schemeId: scheme.id,
      schemeName: scheme.name,
      fileName: path.basename(filePath),
      filePath,
      skipExisting: !!skipExisting,
      cannotReason,
      summary: {
        totalRows: parsed.totalRows,
        writeCount: writeCells.length,
        overwriteCount,
        sameCount,
        skipExistingCount,
        blankCount: parsed.skippedBlank,
        errorCount: dedupedIssues.length,
        uniqueDates: dateMappings.length,
      },
      issues: dedupedIssues,
      dateMappings,
      cells,
      skipped: parsed.skipped.slice(0, 200),
      labelWarnings,
      online: {
        fileId: online.fileId,
        worksheetName: online.sheet.name,
        sheetId: online.sheet.sheetId,
        dateColumns: online.dateColumns,
        headerSample: online.headerSample,
      },
      canWrite,
      createdAt: Date.now(),
    };

    // 缓存预览计划，限制数量（只缓存实际需要写入的单元格）
    this.previewCache.set(previewId, {
      scheme,
      fileId: online.fileId,
      sheetId: online.sheet.sheetId,
      sheetName: online.sheet.name,
      linkUrl: scheme.linkUrl,
      skipExisting: !!skipExisting,
      skippedExistingCount: skipExistingCount,
      cells: writeCells.map((c) => ({ ...c })),
      canWrite,
      cannotReason,
      createdAt: Date.now(),
    });
    while (this.previewCache.size > 8) {
      const oldest = this.previewCache.keys().next().value;
      this.previewCache.delete(oldest);
    }
    return preview;
  }

  async executeImport({ previewId }) {
    const plan = this.previewCache.get(previewId);
    if (!plan) throw makeError('preview', '预览已失效，请重新导入模板文件。');
    if (!plan.canWrite) {
      if (plan.cannotReason === 'all_skipped') {
        throw makeError('preview', '没有需要写入的单元格：在线表对应位置均已有数据，已全部按「只填空白格」规则安全跳过。');
      }
      throw makeError('preview', '预览中仍有错误，请先修正模板并重新导入，暂时不能写入。');
    }
    const start = Date.now();
    const cells = plan.cells;
    if (typeof this.wps.setLink === 'function') this.wps.setLink(plan.linkUrl || '');
    await this.wps.ensureAccessToken();

    const failed = [];
    let authOrPermissionError = null;
    const chunks = [];
    for (let i = 0; i < cells.length; i += BATCH_SIZE) chunks.push(cells.slice(i, i + BATCH_SIZE));

    for (const chunk of chunks) {
      const rangeData = chunk.map((c) => {
        let formula = c.type === 'text' ? String(c.value) : String(c.value);
        if (c.type === 'text' && /^[=+\-@]/.test(formula)) formula = `'${formula}`;
        return {
          op_type: 'cell_operation_type_formula',
          row_from: c.row - 1,
          row_to: c.row - 1,
          col_from: c.col - 1,
          col_to: c.col - 1,
          formula,
        };
      });
      try {
        await this.wps.batchUpdate(plan.fileId, plan.sheetId, rangeData);
      } catch (err) {
        const reason = err && err.message ? err.message : String(err);
        for (const c of chunk) failed.push({ cellRef: c.cellRef, date: c.date, label: c.label, reason });
        if (err instanceof WpsError && (err.kind === 'auth' || err.kind === 'permission')) {
          authOrPermissionError = err;
          break;
        }
      }
      await sleep(180);
    }

    // 如果中途鉴权/权限失败，剩余分块记为失败
    if (authOrPermissionError) {
      const failedRefs = new Set(failed.map((f) => f.cellRef));
      for (const c of cells) {
        if (!failedRefs.has(c.cellRef)) {
          failed.push({ cellRef: c.cellRef, date: c.date, label: c.label, reason: authOrPermissionError.message });
        }
      }
    }

    // 回读校验
    let verified = 0;
    const mismatches = [];
    const failedRefs = new Set(failed.map((f) => f.cellRef));
    const cellsToVerify = cells.filter((c) => !failedRefs.has(c.cellRef));
    if (cellsToVerify.length) {
      await sleep(900);
      let actualMap = new Map();
      try {
        actualMap = await this._readCellMap(plan.fileId, plan.sheetId, cellsToVerify);
      } catch (err) {
        for (const c of cellsToVerify) {
          mismatches.push({ cellRef: c.cellRef, date: c.date, label: c.label, expected: c.displayValue, actual: `回读失败：${err.message}` });
        }
      }
      if (actualMap.size || !mismatches.length) {
        for (const c of cellsToVerify) {
          const actualRaw = actualMap.get(c.cellRef) || '';
          let ok;
          if (c.type === 'text') {
            const cleaned = normalizeText(actualRaw).replace(/^'(?=[=+\-@])/, '');
            ok = cleaned === String(c.value).trim();
          } else {
            ok = valuesEqual(c.value, actualRaw, 'number');
          }
          if (ok) verified++;
          else {
            mismatches.push({
              cellRef: c.cellRef,
              date: c.date,
              label: c.label,
              expected: c.displayValue,
              actual: actualRaw || '（空）',
            });
          }
        }
      }
    }

    const total = cells.length;
    const written = total - failed.length;
    const success = failed.length === 0 && mismatches.length === 0;
    const status = success ? 'success' : written > 0 ? 'partial' : 'failed';
    const result = {
      success,
      status,
      total,
      written,
      verified,
      failedCount: failed.length,
      mismatchCount: mismatches.length,
      failed: failed.slice(0, 50),
      mismatches: mismatches.slice(0, 50),
      durationMs: Date.now() - start,
      sheetName: plan.sheetName,
      fileId: plan.fileId,
      linkUrl: plan.linkUrl,
      cells: cells.map((c) => ({ cellRef: c.cellRef, date: c.date, label: c.label, value: c.displayValue })),
    };

    this.store.addHistory({
      type: 'write',
      status,
      schemeId: plan.scheme.id,
      schemeName: plan.scheme.name,
      summary: `写入 ${written}/${total} 格，校验通过 ${verified} 格${mismatches.length ? `，${mismatches.length} 格回读不一致` : ''}${plan.skippedExistingCount ? `（只填空白：跳过已有值 ${plan.skippedExistingCount} 格）` : ''}`,
      detail: failed.length ? failed[0].reason : mismatches.length ? `${mismatches[0].cellRef} 期望 ${mismatches[0].expected}，实际 ${mismatches[0].actual}` : `工作表「${plan.sheetName}」`,
      count: total,
      verified,
    });

    this.previewCache.delete(previewId);
    return result;
  }

  async testConnection() {
    try {
      await this.wps.ensureAccessToken();
    } catch (err) {
      return { ok: false, kind: err.kind || 'auth', message: err.message };
    }
    const scheme = this.store.listSchemes().find((s) => s.fileId || s.linkUrl);
    if (!scheme) {
      return { ok: true, message: '登录授权有效。还没有带在线表格链接的方案，暂未校验表格读取权限。' };
    }
    try {
      if (typeof this.wps.setLink === 'function') this.wps.setLink(scheme.linkUrl || '');
      let fid = scheme.fileId || '';
      if (scheme.linkUrl) {
        try {
          fid = (await this.wps.resolveLink(scheme.linkUrl)).fileId;
        } catch (err) {
          if (!fid) throw err;
        }
      }
      const sheets = await this.wps.getSheets(fid);
      return { ok: true, message: `连接成功：可读取「${scheme.name}」的 ${sheets.length} 个工作表，表格权限正常。` };
    } catch (err) {
      return { ok: false, kind: err.kind || 'api', message: err.message };
    }
  }
}

module.exports = {
  FillService,
  analyzeScheme,
  generateTemplateFile,
  parseTemplateFile,
  readTemplateMeta,
  buildTemplateFileName,
  safeFileName,
  sheetBounds,
  TEMPLATE_SHEET,
  GUIDE_SHEET,
};
