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
const { resolveSchemeRows, parseGenericGrid, computeDerivedCells } = require('../shared/rules');
const { normalizeStyleSpec, hasStyleEffect, describeStyleSpec, buildFormatOps } = require('../shared/styleSpec');
const { verifyFormulaWrite } = require('../shared/writeFormula');
const { SheetGateway, opCellCount } = require('./sheetGateway');

const TEMPLATE_SHEET = '填报数据';
const GUIDE_SHEET = '填写说明';
const MAX_TEMPLATE_ROWS = 5000;
const MAX_TEMPLATE_DAYS = 366;
/* 预览放置超过该时长再执行时，只填空白/仅写变化模式会在写入前复核目标格，避免覆盖他人刚填的数据 */
const DEFAULT_RECHECK_AGE_MS = 20000;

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

/** 读取单元格文本；若为空且被合并区域覆盖，返回合并区左上角文本（纵向合并的指标名会自动向下填充） */
function gridTextFilled(grid, row, col) {
  const direct = gridText(grid, row, col);
  if (direct) return direct;
  for (const c of grid.values()) {
    if (!c) continue;
    const rTo = c.rowTo !== undefined ? c.rowTo : c.row;
    const cTo = c.colTo !== undefined ? c.colTo : c.col;
    if ((rTo > c.row || cTo > c.col) && row >= c.row && row <= rTo && col >= c.col && col <= cTo) {
      return gridText(grid, c.row, c.col);
    }
  }
  return '';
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
  const allEnabled = (scheme.rows || []).filter((r) => r.enabled !== false);
  const enabledRows = allEnabled.filter((r) => !String(r.formula || '').trim());
  const derivedRows = allEnabled.filter((r) => String(r.formula || '').trim());
  const writeFormulaRows = enabledRows.filter((r) => String(r.writeFormula || '').trim());
  if (!enabledRows.length) {
    throw makeError('scheme', '这个方案还没有勾选需要人工填写的指标行（公式自动计算的指标不需要手填），请先在「填表方案」里设置。');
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
    ...(derivedRows.length ? [['自动计算指标', `${derivedRows.map((r) => r.label).join('、')}（由软件按公式自动写入，无需手填）`]] : []),
    ...(writeFormulaRows.length ? [['写入公式换算', `${writeFormulaRows.map((r) => `${r.label}：${r.writeFormula}`).join('；')}（按模板数值代入公式写入在线表格）`]] : []),
    ['数据行数', `${total} 行（${dates.length} 天 × ${enabledRows.length} 个手填指标）`],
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
    '7. 如果在线表格里还没有对应日期的列：方案开启「自动补日期列」时会由软件自动补上，否则请先在线添加该日期列，或把模板里的日期改成已有日期。',
    ...(derivedRows.length
      ? [`8. 「${derivedRows.map((r) => r.label).join('、')}」为公式自动计算指标，导入时由软件按方案公式自动算出并写入，无需在模板里填写。`]
      : []),
    ...(writeFormulaRows.length
      ? [`${derivedRows.length ? 9 : 8}. 「${writeFormulaRows.map((r) => r.label).join('、')}」在模板里填写原始数值即可，导入时软件会把数值代入方案公式，把公式本身写入在线表格（如填 100、公式 {v}/1.06 → 写入 =100/1.06），由在线表格自动计算。`]
      : []),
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
    derivedCount: derivedRows.length,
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

function parseTemplateWorkbook(wb, { defaultYear } = {}) {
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
  return parseTemplateWorkbook(wb, { defaultYear });
}

function readGuideMetaFromWorkbook(wb) {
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
}

/** 读取模板「填写说明」里记录的方案名称、在线链接等工作簿元信息（用于自动识别模板属于哪个方案） */
async function readTemplateMeta(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return {};
  try {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(filePath);
    return readGuideMetaFromWorkbook(wb);
  } catch (_) {
    return {};
  }
}

/** 一次读取工作簿同时得到「填写说明元信息」与「填报数据解析结果」，供文件夹自动导入复用，避免同一文件解析两次 */
async function readTemplateBundle(filePath, { defaultYear } = {}) {
  if (!filePath || !fs.existsSync(filePath)) {
    return { meta: {}, parsed: null, parseError: '找不到模板文件，请重新选择。' };
  }
  let wb;
  try {
    wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(filePath);
  } catch (_) {
    return { meta: {}, parsed: null, parseError: '无法读取这个 Excel 文件，请确认文件未损坏且不是加密文件。' };
  }
  let meta = {};
  try {
    meta = readGuideMetaFromWorkbook(wb);
  } catch (_) {
    meta = {};
  }
  let parsed = null;
  let parseError = '';
  try {
    parsed = parseTemplateWorkbook(wb, { defaultYear });
  } catch (err) {
    parseError = (err && err.message) || String(err);
  }
  return { meta, parsed, parseError };
}

/** 解析 CSV（自动识别逗号/制表符，支持双引号转义）为二维文本数组 */
function parseCsvGrid(filePath) {
  const text = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  const firstLine = text.split(/\r?\n/, 1)[0] || '';
  const delim = (firstLine.split('\t').length > firstLine.split(',').length) ? '\t' : ',';
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === delim) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r') {
      /* skip */
    } else if (ch === '\n') {
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell !== '' || row.length) { row.push(cell.trim()); rows.push(row); }
  return rows;
}

/** 读取任意 .xlsx / .csv 数据源为二维文本数组（供通用布局识别） */
async function readAnyDataGrid(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.csv' || ext === '.tsv') return parseCsvGrid(filePath);
  if (ext !== '.xlsx') throw makeError('template', '仅支持 .xlsx 或 .csv 格式的数据文件。');
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.readFile(filePath);
  } catch (_) {
    throw makeError('template', '无法读取这个 Excel 文件，请确认文件未损坏且未加密。');
  }
  let ws = wb.getWorksheet(TEMPLATE_SHEET)
    || wb.worksheets.find((w) => w && w.name && /填报|数据|汇总/i.test(w.name))
    || wb.worksheets[0];
  if (!ws) throw makeError('template', '数据文件里没有工作表。');
  const rows = [];
  const maxRow = Math.min(ws.rowCount || 1, 6000);
  const maxCol = Math.min(ws.columnCount || 1, 80);
  for (let r = 1; r <= maxRow; r++) {
    const line = [];
    for (let c = 1; c <= maxCol; c++) {
      const v = plainValue(ws.getRow(r).getCell(c).value);
      if (v instanceof Date) {
        line.push(`${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`);
      } else {
        line.push(v === null || v === undefined ? '' : String(v).trim());
      }
    }
    rows.push(line);
  }
  return rows;
}

function shiftDateKey(dateKeyStr, deltaDays) {
  const m = String(dateKeyStr || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) + deltaDays * 86400000;
  const d = new Date(t);
  return dateKey(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

/** 依据在线已有日期表头风格，为新日期列生成表头文本 */
function formatDateHeaderForNewColumn(dateKeyStr, existingHeaders = []) {
  const m = String(dateKeyStr || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return dateKeyStr;
  const monthDayStyle = (existingHeaders || []).some((h) => /^\d{1,2}\s*月\s*\d{1,2}\s*[日号]?$/.test(String(h || '').trim()));
  return monthDayStyle ? `${Number(m[2])}月${Number(m[3])}日` : dateKeyStr;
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
    this.gateway = new SheetGateway({ wps });
    this.recheckAgeMs = DEFAULT_RECHECK_AGE_MS;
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

  /**
   * 读取一个矩形区域并按 (row:col) 汇总为 Map。
   * 面积超过 maxCells 时按行分块并有限并发读取（替代逐行串行 + sleep 的退化路径）。
   */
  async _readAreaGrid(fileId, sheetId, { rowFrom, rowTo, colFrom, colTo }, { maxCells = 20000, concurrency = 4 } = {}) {
    const grid = new Map();
    const rf = Math.max(0, Number(rowFrom) || 0);
    const cf = Math.max(0, Number(colFrom) || 0);
    const rt = Math.max(rf, Number(rowTo) || 0);
    const ct = Math.max(cf, Number(colTo) || 0);
    const cols = ct - cf + 1;
    const rows = rt - rf + 1;
    if (cols <= 0 || rows <= 0) return grid;
    const merge = (list) => {
      for (const c of list || []) {
        if (!Number.isFinite(c.row) || !Number.isFinite(c.col)) continue;
        grid.set(`${c.row}:${c.col}`, c);
      }
    };
    if (rows * cols <= maxCells) {
      merge(await this.wps.getRange(fileId, sheetId, { rowFrom: rf, rowTo: rt, colFrom: cf, colTo: ct }));
      return grid;
    }
    const rowsPerChunk = Math.max(1, Math.floor(maxCells / cols));
    const chunks = [];
    for (let r = rf; r <= rt; r += rowsPerChunk) {
      chunks.push({ rowFrom: r, rowTo: Math.min(rt, r + rowsPerChunk - 1), colFrom: cf, colTo: ct });
    }
    let next = 0;
    const worker = async () => {
      while (next < chunks.length) {
        const ch = chunks[next++];
        merge(await this.wps.getRange(fileId, sheetId, ch));
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, chunks.length) }, () => worker()));
    return grid;
  }

  async _loadOnlineContext(scheme) {
    const linkUrl = scheme.linkUrl || '';
    if (typeof this.wps.setLink === 'function') this.wps.setLink(linkUrl);
    let fileId = scheme.fileId || '';
    // 方案已保存 fileId 时直接复用，不再每次预览都调用 drive.get_share_info 解析链接
    if (!fileId) {
      if (!linkUrl) throw makeError('scheme', '方案里还没有在线表格链接或文件 ID，请先到「填表方案」解析表格。');
      const meta = await this.wps.resolveLink(linkUrl);
      fileId = meta.fileId;
    }
    const sheets = await this.wps.getSheets(fileId);
    const sheet = sheets.find((s) => s.name === scheme.worksheetName) || sheets.find((s) => !s.hidden) || sheets[0];
    const { lastCol, lastRow } = sheetBounds(sheet);
    const headerRow = Math.max(1, parseInt(scheme.headerRow, 10) || 1);
    const headerEndRow = Math.max(headerRow, Math.min(headerRow + 2, parseInt(scheme.headerEndRow, 10) || headerRow));
    const labelCol = Math.max(1, parseInt(scheme.labelCol, 10) || 1);
    const hRow = headerRow - 1;
    const lCol = labelCol - 1;
    const allDateColumns = [];
    let dateColumns = [];
    let excludedDateColumns = [];
    let headerSample = [];
    let grid = new Map();
    let snapshotOk = false;
    // 快照范围：表头行 + 指标标签列（与原 _readOnlineLabels 一致到第 300 行）+ 方案涉及的行
    const schemeRowNumbers = (scheme.rows || []).map((r) => Number(r.row) || 0).filter((n) => n >= 1);
    const maxSchemeRow = schemeRowNumbers.length ? Math.max(...schemeRowNumbers) : 0;
    const snapshotRowTo = Math.max(hRow, Math.min(lastRow, 300), maxSchemeRow - 1, 0);
    const snapshotColTo = Math.max(lastCol, lCol, 0);
    if (sheet.empty) {
      snapshotOk = true;
    } else if (hRow <= lastRow) {
      try {
        grid = await this._readAreaGrid(fileId, sheet.sheetId, { rowFrom: 0, rowTo: snapshotRowTo, colFrom: 0, colTo: snapshotColTo });
        snapshotOk = true;
      } catch (err) {
        if (err instanceof WpsError && (err.code === 400000003 || err.code === 400000002)) {
          snapshotOk = true;
        } else {
          throw err;
        }
      }
    }
    if (snapshotOk && !sheet.empty) {
      for (let c = 0; c <= lastCol; c++) {
        const text = gridText(grid, hRow, c);
        if (!text) continue;
        if (headerSample.length < 12) headerSample.push(text);
        const parsed = parseDateHeader(text);
        if (parsed) {
          allDateColumns.push({
            col: c + 1,
            header: text,
            parsed: { year: parsed.year, month: parsed.month, day: parsed.day, key: parsed.key },
          });
        }
      }
    }
    // 方案里保存了「用户点选的日期列」时，只写入被选中的日期列；其余日期列记录为排除，预览时按「不处理」跳过
    dateColumns = allDateColumns;
    const savedCols = Array.isArray(scheme.dateColumns) ? scheme.dateColumns.filter((d) => d && Number(d.col) >= 1) : [];
    if (savedCols.length && allDateColumns.length) {
      const savedMap = new Map(savedCols.map((d) => [Number(d.col), String(d.header || '').trim()]));
      const filtered = allDateColumns.filter((dc) => savedMap.has(dc.col) && (!savedMap.get(dc.col) || savedMap.get(dc.col) === dc.header));
      if (filtered.length && filtered.length < allDateColumns.length) {
        dateColumns = filtered;
        const kept = new Set(filtered.map((d) => d.col));
        excludedDateColumns = allDateColumns.filter((d) => !kept.has(d.col));
      }
    }
    return {
      fileId, sheets, sheet, lastCol, lastRow, headerRow, headerEndRow, labelCol,
      dateColumns, allDateColumns, excludedDateColumns, headerSample, grid, snapshotOk, snapshotRowTo, snapshotColTo,
    };
  }

  async _readCellMap(fileId, sheetId, cells, online = null) {
    const map = new Map();
    if (!cells.length) return map;
    // 预览阶段直接复用整区快照，无需额外网络读取
    if (online && online.snapshotOk && online.grid) {
      for (const c of cells) {
        const cell = online.grid.get(`${c.row - 1}:${c.col - 1}`);
        map.set(c.cellRef, cell ? (cell.text !== '' ? cell.text : cell.original) : '');
      }
      return map;
    }
    const rows = [...new Set(cells.map((c) => c.row))].sort((a, b) => a - b);
    const cols = [...new Set(cells.map((c) => c.col))].sort((a, b) => a - b);
    const minRow = rows[0];
    const maxRow = rows[rows.length - 1];
    const minCol = cols[0];
    const maxCol = cols[cols.length - 1];
    // 大区域按行分块并行读取，避免逐行调用 + 固定等待
    const grid = await this._readAreaGrid(fileId, sheetId, {
      rowFrom: minRow - 1,
      rowTo: maxRow - 1,
      colFrom: minCol - 1,
      colTo: maxCol - 1,
    });
    for (const c of cells) {
      const cell = grid.get(`${c.row - 1}:${c.col - 1}`);
      map.set(c.cellRef, cell ? (cell.text !== '' ? cell.text : cell.original) : '');
    }
    return map;
  }

  async _readOnlineLabels(online, scheme) {
    const lCol = Math.max(1, parseInt(scheme.labelCol, 10) || 1);
    if (online && online.snapshotOk && online.grid) {
      const seen = new Set();
      const out = [];
      const maxRow = Math.min(online.snapshotRowTo, 300);
      const hEnd = Math.max(1, parseInt(scheme.headerEndRow, 10) || parseInt(scheme.headerRow, 10) || 1);
      for (let r = hEnd; r <= maxRow; r++) {
        const text = gridTextFilled(online.grid, r, lCol - 1);
        if (!text) continue;
        const row = r + 1;
        const k = `${row}:${text}`;
        if (seen.has(k)) continue;
        seen.add(k);
        out.push({ row, label: text });
      }
      if (out.length) return out.sort((a, b) => a.row - b.row);
      return (scheme.rows || []).map((r) => ({ row: r.row, label: r.label }));
    }
    try {
      const hEnd0 = Math.max(1, parseInt(scheme.headerEndRow, 10) || parseInt(scheme.headerRow, 10) || 1);
      const list = await this.wps.getRange(online.fileId, online.sheet.sheetId, {
        rowFrom: hEnd0,
        rowTo: Math.min(online.lastRow, 300),
        colFrom: lCol - 1,
        colTo: lCol - 1,
      });
      const seen = new Set();
      const out = [];
      for (const c of list || []) {
        if (c.row + 1 <= hEnd0) continue;
        const raw = c.text !== '' ? c.text : c.original;
        const text = String(raw == null ? '' : raw).trim();
        if (!text) continue;
        const row = c.row + 1;
        const k = `${row}:${text}`;
        if (seen.has(k)) continue;
        seen.add(k);
        out.push({ row, label: text });
      }
      if (out.length) return out.sort((a, b) => a.row - b.row);
    } catch (_) {
      /* 读取失败时回退方案内已保存的指标行 */
    }
    return (scheme.rows || []).map((r) => ({ row: r.row, label: r.label }));
  }

  async _readPrevValuesByDate(online, dateKeys, dateMap, resolved) {
    const hasPrevFormula = (this._currentSchemeRows || []).some((r) => /PREV(_RATIO)?\s*\(/i.test(String(r.formula || '')));
    if (!hasPrevFormula) return new Map();
    const result = new Map();
    const rows = [...(resolved ? resolved.values() : [])].filter((r) => r.enabled && !r.formula).map((r) => r.row);
    if (!rows.length) return result;
    if (online && online.snapshotOk && online.grid) {
      for (const dk of dateKeys) {
        const prevKey = shiftDateKey(dk, -1);
        const matches = matchDateColumns(prevKey, dateMap);
        if (matches.length !== 1) continue;
        const col = matches[0].col;
        const m = new Map();
        for (const row of rows) {
          const c = online.grid.get(`${row - 1}:${col - 1}`);
          const raw = c ? (c.text !== '' ? c.text : c.original) : '';
          const n = parseNumber(raw);
          if (n !== null) m.set(row, n);
        }
        result.set(dk, m);
      }
      return result;
    }
    for (const dk of dateKeys) {
      const prevKey = shiftDateKey(dk, -1);
      const matches = matchDateColumns(prevKey, dateMap);
      if (matches.length !== 1) continue;
      const col = matches[0].col;
      const list = await this.wps.getRange(online.fileId, online.sheet.sheetId, {
        rowFrom: Math.min(...rows) - 1,
        rowTo: Math.max(...rows) - 1,
        colFrom: col - 1,
        colTo: col - 1,
      }).catch(() => []);
      const g = toGrid(list);
      const m = new Map();
      for (const row of rows) {
        const c = g.get(`${row - 1}:${col - 1}`);
        const raw = c ? (c.text !== '' ? c.text : c.original) : '';
        const n = parseNumber(raw);
        if (n !== null) m.set(row, n);
      }
      result.set(dk, m);
    }
    return result;
  }

  async previewImport({ schemeId, filePath, skipExisting = false, writeMode, sourceType = 'auto', grid = null, templateData = null, batchItems = null }) {
    const startedAt = Date.now();
    const callsStart = this.wps.getCallCount ? this.wps.getCallCount() : 0;
    const scheme = this.store.getScheme(schemeId);
    if (!scheme) throw makeError('scheme', '找不到这个填表方案，请重新选择。');
    const manualRows = (scheme.rows || []).filter((r) => r.enabled !== false && !String(r.formula || '').trim());
    if (!manualRows.length) {
      throw makeError('scheme', '这个方案还没有勾选需要人工填写的指标行（公式自动计算行无需手填），请先到「填表方案」设置。');
    }
    this._currentSchemeRows = scheme.rows || [];

    const online = await this._loadOnlineContext(scheme);
    const effectiveWriteMode = ['overwrite', 'skipExisting', 'onlyChanged'].includes(writeMode)
      ? writeMode
      : (skipExisting ? 'skipExisting' : (scheme.writeMode || 'overwrite'));
    const skipExistingMode = effectiveWriteMode !== 'overwrite';

    /* 1. 解析数据源：官方模板优先；任意 Excel/CSV 自动按宽表/长表布局识别 */
    let parsed = null;
    let layout = 'template';
    let batchFiles = [];
    if (Array.isArray(batchItems) && batchItems.length) {
      // 批量模式：同方案多个模板合并为一个写入计划（一次读表 + 一次写入 + 一次校验）
      const year = new Date().getFullYear();
      const entries = [];
      const issues = [];
      const skipped = [];
      let totalRows = 0;
      for (const it of batchItems) {
        const base = path.basename(it.filePath || '数据源');
        batchFiles.push(base);
        let pd = null;
        if (it.templateData && it.templateData.parsed) {
          pd = it.templateData.parsed;
        } else if (it.templateData && it.templateData.parseError) {
          throw makeError('template', `${base}：${it.templateData.parseError}`);
        } else {
          try {
            pd = await parseTemplateFile(it.filePath, { defaultYear: year });
          } catch (err) {
            if (sourceType !== 'auto') throw err;
            const dataGrid = it.grid || await readAnyDataGrid(it.filePath);
            const g = parseGenericGrid(dataGrid, { defaultYear: year });
            if (g.layout === 'unknown') throw err;
            pd = { entries: g.entries, issues: g.issues, skipped: [], skippedBlank: g.skippedBlank, totalRows: (dataGrid || []).length };
          }
        }
        for (const e of pd.entries || []) entries.push({ ...e, sourceFile: base });
        for (const it2 of pd.issues || []) issues.push({ ...it2, sourceFile: base });
        for (const sk of pd.skipped || []) skipped.push({ ...sk, sourceFile: base });
        totalRows += pd.totalRows || 0;
      }
      parsed = { entries, issues, skipped, skippedBlank: skipped.length, totalRows };
      layout = 'template';
    } else if (sourceType === 'generic') {
      const dataGrid = grid || await readAnyDataGrid(filePath);
      const g = parseGenericGrid(dataGrid, { defaultYear: new Date().getFullYear() });
      layout = g.layout;
      parsed = { entries: g.entries, issues: g.issues, skipped: [], skippedBlank: g.skippedBlank, totalRows: (dataGrid || []).length };
      if (layout === 'unknown') throw makeError('template', (g.issues[0] && g.issues[0].message) || '无法识别数据文件布局。');
    } else {
      try {
        if (templateData && templateData.parsed) {
          parsed = templateData.parsed;
        } else if (templateData && templateData.parseError) {
          throw makeError('template', templateData.parseError);
        } else {
          parsed = await parseTemplateFile(filePath, { defaultYear: new Date().getFullYear() });
        }
      } catch (err) {
        if (sourceType !== 'auto') throw err;
        const dataGrid = grid || await readAnyDataGrid(filePath);
        const g = parseGenericGrid(dataGrid, { defaultYear: new Date().getFullYear() });
        layout = g.layout;
        parsed = { entries: g.entries, issues: g.issues, skipped: [], skippedBlank: g.skippedBlank, totalRows: (dataGrid || []).length };
        if (layout === 'unknown') throw err;
      }
    }

    /* 1.5 用户排除的日期列（点选表头时取消勾选）：不写入、不自动补列 */
    const excludedDateColumns = online.excludedDateColumns || [];
    if (excludedDateColumns.length) {
      const excludedKeys = new Set(excludedDateColumns.map((d) => d.parsed && d.parsed.key).filter(Boolean));
      if (excludedKeys.size) {
        const isExcludedKey = (dk) => excludedKeys.has(dk) || excludedKeys.has(String(dk).slice(-5));
        parsed = { ...parsed, entries: (parsed.entries || []).filter((e) => !isExcludedKey(e.dateKey)) };
      }
    }

    /* 2. 按指标名 + 别名智能定位在线行（行号变动自动跟随） */
    const onlineLabels = await this._readOnlineLabels(online, scheme);
    const resolvedInfo = resolveSchemeRows(scheme.rows, onlineLabels, { matchMode: scheme.matchMode || 'label' });
    const effectiveScheme = {
      ...scheme,
      rows: [...resolvedInfo.resolved.values()].filter((r) => r.enabled !== false),
    };

    /* 3. 在线缺少日期列时按方案配置自动补列（写表头由 executeImport 完成） */
    let dateMap = buildDateMap(online.dateColumns);
    const allDateMap = buildDateMap(online.allDateColumns && online.allDateColumns.length ? online.allDateColumns : online.dateColumns);
    const dateKeys = [...new Set(parsed.entries.map((e) => e.dateKey))].sort();
    const newColumns = [];
    if (scheme.autoAddDateColumn !== false) {
      let nextCol = (online.lastCol || 0) + 2; // 0-based lastCol -> 1-based 新列
      const existingHeaders = (online.allDateColumns && online.allDateColumns.length ? online.allDateColumns : online.dateColumns).map((d) => d.header);
      for (const dk of dateKeys) {
        if (matchDateColumns(dk, dateMap).length === 0 && matchDateColumns(dk, allDateMap).length === 0) {
          const header = formatDateHeaderForNewColumn(dk, existingHeaders);
          const [y, m, d] = dk.split('-').map(Number);
          const col = nextCol++;
          online.dateColumns.push({ col, header, parsed: { year: y, month: m, day: d, key: dk } });
          newColumns.push({ row: Math.max(1, parseInt(scheme.headerRow, 10) || 1), col, header, date: dk });
        }
      }
      if (newColumns.length) dateMap = buildDateMap(online.dateColumns);
    }
    const addedDates = new Set(newColumns.map((c) => c.date));

    /* 4. 生成写计划 + 自动计算衍生指标 */
    const plan = buildWritePlan(parsed.entries, effectiveScheme, dateMap);
    const prevValuesByDate = await this._readPrevValuesByDate(online, dateKeys, dateMap, resolvedInfo.resolved);
    const derived = computeDerivedCells(plan.cells, scheme.rows, resolvedInfo.resolved, new Map(), prevValuesByDate);

    const issues = [
      ...parsed.issues.filter((it) => !(it.type === 'date_missing' && addedDates.has(it.date))),
      ...plan.issues,
      ...derived.issues,
    ];
    // 同一日期缺失/歧义只保留一条
    const seenIssue = new Set();
    const dedupedIssues = [];
    for (const it of issues) {
      const k = `${it.type}|${it.date || ''}|${it.templateRow || ''}|${it.message}`;
      if (seenIssue.has(k)) continue;
      seenIssue.add(k);
      dedupedIssues.push(it);
    }

    const seenRefs = new Map();
    const cells = [];
    for (const c of [...plan.cells, ...derived.cells]) {
      if (seenRefs.has(c.cellRef)) {
        dedupedIssues.push({ type: 'duplicate', templateRow: c.templateRow, message: `目标单元格 ${c.cellRef} 被多行数据重复指向（${seenRefs.get(c.cellRef)} 与 ${c.label}）` });
        continue;
      }
      seenRefs.set(c.cellRef, c.label);
      cells.push(c);
    }

    /* 5. 日期映射汇总（含自动补列标记与用户排除的日期列） */
    const dateMappings = dateKeys.map((dk) => {
      const matches = matchDateColumns(dk, dateMap);
      return {
        date: dk,
        status: matches.length === 1 ? 'ok' : matches.length === 0 ? 'missing' : 'ambiguous',
        autoCreated: addedDates.has(dk),
        cols: matches.map((m) => ({ col: m.col, letter: colLetter(m.col), header: m.header })),
      };
    });


    /* 6. 读取当前值并应用写入策略 */
    const currentMap = cells.length ? await this._readCellMap(online.fileId, online.sheet.sheetId, cells, online) : new Map();
    let overwriteCount = 0;
    let sameCount = 0;
    let skipExistingCount = 0;
    for (const c of cells) {
      const cur = currentMap.get(c.cellRef) || '';
      c.currentValue = cur;
      const same = c.type === 'formula'
        ? verifyFormulaWrite(c.value, cur).ok
        : cur !== '' && valuesEqual(c.value, cur, c.type);
      c.same = same;
      // 只填空白格 / 仅写变化：在线非空一律跳过
      c.skippedExisting = !!(skipExistingMode && cur.trim() !== '');
      c.overwrite = !c.skippedExisting && cur.trim() !== '' && !same;
      if (c.skippedExisting) skipExistingCount++;
      if (c.overwrite) overwriteCount++;
      if (c.same && !c.skippedExisting) sameCount++;
    }
    const writeCells = cells.filter((c) => !c.skippedExisting);
    const styleSpec = normalizeStyleSpec(scheme.styleSpec);
    const styleEnabled = hasStyleEffect(styleSpec);
    const styleSummary = describeStyleSpec(styleSpec);
    const styleInfo = styleEnabled ? buildFormatOps(writeCells, styleSpec) : { ops: [], cellCount: 0 };
    const canWrite = dedupedIssues.length === 0 && writeCells.length > 0;
    const cannotReason = dedupedIssues.length ? 'issues' : writeCells.length ? '' : (skipExistingCount > 0 && cells.length > 0 ? 'all_skipped' : 'no_data');

    /* 7. 行标签核对（仅提示，不阻止写入） */
    const labelWarnings = [...resolvedInfo.warnings];
    if (cells.length) {
      const rows = [...new Set(cells.map((c) => c.row))].sort((a, b) => a - b);
      const lCol = Math.max(1, parseInt(scheme.labelCol, 10) || 1);
      try {
        let g;
        if (online.snapshotOk && online.grid) {
          g = online.grid;
        } else {
          const list = await this.wps.getRange(online.fileId, online.sheet.sheetId, {
            rowFrom: rows[0] - 1,
            rowTo: rows[rows.length - 1] - 1,
            colFrom: lCol - 1,
            colTo: lCol - 1,
          });
          g = toGrid(list);
        }
        for (const r of rows) {
          const def = effectiveScheme.rows.find((x) => x.row === r);
          if (!def || def.formula) continue;
          const actual = gridTextFilled(g, r - 1, lCol - 1);
          if (normalizeLabel(actual) !== normalizeLabel(def.label)) {
            labelWarnings.push(
              actual
                ? `在线表格第 ${r} 行的指标是「${actual}」，与方案中设置的「${def.label}」不一致，请确认行号是否变化。`
                : `在线表格第 ${r} 行的指标名称为空，与方案中设置的「${def.label}」不一致，请确认行号是否变化。`
            );
          }
        }
      } catch (_) {
        /* ignore */
      }
    }

    const previewId = crypto.randomUUID();
    const preview = {
      previewId,
      schemeId: scheme.id,
      schemeName: scheme.name,
      fileName: batchFiles.length ? `${batchFiles.length} 个文件` : path.basename(filePath || '数据源'),
      batchFiles,
      filePath: filePath || '',
      layout,
      skipExisting: skipExistingMode,
      writeMode: effectiveWriteMode,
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
        derivedCount: derived.cells.length,
        formulaCount: cells.filter((c) => c.type === 'formula').length,
        autoAddedColumnCount: newColumns.length,
        rowCorrectionCount: resolvedInfo.corrections.length,
        styleCount: styleInfo.cellCount,
        styleForceReplace: styleSpec.forceReplace,
        excludedDateCount: excludedDateColumns.length,
      },
      style: {
        enabled: styleEnabled,
        summary: styleSummary,
        forceReplace: styleSpec.forceReplace,
        spec: styleSpec,
      },
      issues: dedupedIssues,
      dateMappings,
      cells,
      skipped: (parsed.skipped || []).slice(0, 200),
      labelWarnings,
      rowCorrections: resolvedInfo.corrections,
      newColumns,
      online: {
        fileId: online.fileId,
        worksheetName: online.sheet.name,
        sheetId: online.sheet.sheetId,
        dateColumns: online.dateColumns,
        headerSample: online.headerSample,
      },
      canWrite,
      createdAt: Date.now(),
      durationMs: Date.now() - startedAt,
      apiCalls: this.wps.getCallCount ? this.wps.getCallCount() - callsStart : 0,
    };

    this.previewCache.set(previewId, {
      scheme,
      fileId: online.fileId,
      sheetId: online.sheet.sheetId,
      sheetName: online.sheet.name,
      linkUrl: scheme.linkUrl,
      writeMode: effectiveWriteMode,
      skipExisting: skipExistingMode,
      skippedExistingCount: skipExistingCount,
      newColumns,
      derivedCount: derived.cells.length,
      formulaCount: cells.filter((c) => c.type === 'formula').length,
      rowCorrections: resolvedInfo.corrections,
      styleSpec,
      styleSummary,
      styleCellCount: styleInfo.cellCount,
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
    const callsStart = this.wps.getCallCount ? this.wps.getCallCount() : 0;
    let cells = plan.cells;
    const newColumns = Array.isArray(plan.newColumns) ? plan.newColumns : [];
    if (typeof this.wps.setLink === 'function') this.wps.setLink(plan.linkUrl || '');
    await this.wps.ensureAccessToken();

    const failed = [];
    const headerFailed = [];
    let authOrPermissionError = null;

    /* 写前复核：预览放置较久且为「只填空白 / 仅写变化」时，先读一次目标格，
       已被他人填写的按规则跳过，避免覆盖并发编辑；预览后立即执行则不复核，零额外开销 */
    let precheckSkipped = 0;
    if (plan.skipExisting && cells.length && Date.now() - (plan.createdAt || 0) > this.recheckAgeMs) {
      try {
        const curMap = await this._readCellMap(plan.fileId, plan.sheetId, cells);
        const kept = [];
        for (const c of cells) {
          if (String(curMap.get(c.cellRef) || '').trim() !== '') precheckSkipped++;
          else kept.push(c);
        }
        cells = kept;
      } catch (_) {
        /* 复核读取失败不阻断写入，按预览结果继续 */
      }
    }

    const headerOps = newColumns.map((nc) => {
      let formula = String(nc.header);
      if (/^[=+\-@]/.test(formula)) formula = `'${formula}`;
      return {
        op_type: 'cell_operation_type_formula',
        row_from: nc.row - 1,
        row_to: nc.row - 1,
        col_from: nc.col - 1,
        col_to: nc.col - 1,
        formula,
      };
    });
    const cellOps = cells.map((c) => {
      let formula = String(c.value);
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
    const dataOps = [...headerOps, ...cellOps];
    const fmtSpec = normalizeStyleSpec(plan.styleSpec);
    const fmtInfo = buildFormatOps(cells, fmtSpec);
    const formatOps = fmtInfo.ops;
    const isAuthErr = (err) =>
      err instanceof WpsError && (err.kind === 'auth' || err.kind === 'permission' || err.kind === 'quota' || err.kind === 'rate');
    let styleAppliedCount = 0;
    const styleFailed = [];

    /* 写入：交由 SheetGateway 统一处理（合并单批 / 大批量分批 + 二分重试 / 样式失败不阻断数据） */
    const recordFailure = (startIdx, endIdx, reason) => {
      if (startIdx < headerOps.length) {
        for (let i = startIdx; i < Math.min(endIdx, headerOps.length); i++) {
          const nc = newColumns[i];
          headerFailed.push({ cellRef: `${colLetter(nc.col)}${nc.row}`, date: nc.date, label: '自动补列日期表头', reason });
        }
      }
      for (let i = Math.max(startIdx, headerOps.length); i < endIdx; i++) {
        const c = cells[i - headerOps.length];
        if (c) failed.push({ cellRef: c.cellRef, date: c.date, label: c.label, reason });
      }
    };
    const gwRes = await this.gateway.write({
      fileId: plan.fileId,
      sheetId: plan.sheetId,
      dataOps,
      formatOps,
      recordFailure,
      isFatal: isAuthErr,
    });
    styleAppliedCount = gwRes.styleAppliedCount;
    for (const sf of gwRes.styleFailed) styleFailed.push(sf);
    if (gwRes.authError) authOrPermissionError = gwRes.authError;

    // 回读校验：按结果自适应轮询，取代固定 900ms 等待
    let verified = 0;
    const mismatches = [];
    const failedRefs = new Set(failed.map((f) => f.cellRef));
    const cellsToVerify = cells.filter((c) => !failedRefs.has(c.cellRef));
    if (cellsToVerify.length) {
      const verifyFrom = (actualMap) => {
        let okCount = 0;
        const bad = [];
        for (const c of cellsToVerify) {
          const actualRaw = actualMap.get(c.cellRef) || '';
          let ok;
          if (c.type === 'formula') {
            ok = verifyFormulaWrite(c.value, actualRaw).ok;
          } else if (c.type === 'text') {
            const cleaned = normalizeText(actualRaw).replace(/^'(?=[=+\-@])/, '');
            ok = cleaned === String(c.value).trim();
          } else {
            ok = valuesEqual(c.value, actualRaw, 'number');
          }
          if (ok) okCount++;
          else {
            bad.push({
              cellRef: c.cellRef,
              date: c.date,
              label: c.label,
              expected: c.displayValue,
              actual: actualRaw || '（空）',
            });
          }
        }
        return { okCount, bad };
      };
      const deadline = Date.now() + 5000;
      let waitMs = 150;
      let lastReadError = null;
      let first = true;
      for (;;) {
        if (!first) await sleep(waitMs);
        first = false;
        try {
          const actualMap = await this._readCellMap(plan.fileId, plan.sheetId, cellsToVerify);
          lastReadError = null;
          const check = verifyFrom(actualMap);
          verified = check.okCount;
          mismatches.length = 0;
          mismatches.push(...check.bad);
          if (!check.bad.length || Date.now() >= deadline) break;
        } catch (err) {
          lastReadError = err;
          if (Date.now() >= deadline) break;
        }
        waitMs = Math.min(900, Math.round(waitMs * 1.6));
      }
      if (lastReadError && !mismatches.length) {
        for (const c of cellsToVerify) {
          mismatches.push({ cellRef: c.cellRef, date: c.date, label: c.label, expected: c.displayValue, actual: `回读失败：${lastReadError.message}` });
        }
        verified = 0;
      }
    }

    const total = cells.length;
    const written = total - failed.length;
    const allFailures = [...headerFailed, ...failed, ...styleFailed];
    const success = allFailures.length === 0 && mismatches.length === 0;
    const status = success ? 'success' : written > 0 ? 'partial' : 'failed';
    const derivedCount = Number(plan.derivedCount || 0);
    const formulaCount = Number(plan.formulaCount || 0);
    const rowCorrectionCount = Array.isArray(plan.rowCorrections) ? plan.rowCorrections.length : 0;
    const result = {
      success,
      status,
      total,
      written,
      verified,
      failedCount: allFailures.length,
      mismatchCount: mismatches.length,
      autoAddedColumnCount: newColumns.length,
      derivedCount,
      formulaCount,
      rowCorrectionCount,
      styleAppliedCount,
      styleFailedCount: styleFailed.length,
      styleSummary: plan.styleSummary || '',
      writeMode: plan.writeMode,
      precheckSkipped,
      failed: allFailures.slice(0, 50),
      mismatches: mismatches.slice(0, 50),
      durationMs: Date.now() - start,
      apiCalls: this.wps.getCallCount ? this.wps.getCallCount() - callsStart : 0,
      sheetName: plan.sheetName,
      fileId: plan.fileId,
      linkUrl: plan.linkUrl,
      cells: cells.map((c) => ({ cellRef: c.cellRef, date: c.date, label: c.label, value: c.displayValue })),
    };

    const extras = [];
    if (newColumns.length) extras.push(`自动补日期列 ${newColumns.length} 列`);
    if (formulaCount) extras.push(`写入公式 ${formulaCount} 格`);
    if (derivedCount) extras.push(`公式衍生 ${derivedCount} 格`);
    if (rowCorrectionCount) extras.push(`行号智能校正 ${rowCorrectionCount} 处`);
    if (styleAppliedCount) extras.push(`强制样式 ${styleAppliedCount} 格${plan.styleSummary ? `（${plan.styleSummary}）` : ''}`);
    if (plan.skippedExistingCount) extras.push(`只填空白跳过 ${plan.skippedExistingCount} 格`);
    if (precheckSkipped) extras.push(`写前复核跳过 ${precheckSkipped} 格（已被他人填写）`);
    this.store.addHistory({
      type: 'write',
      status,
      schemeId: plan.scheme.id,
      schemeName: plan.scheme.name,
      summary: `写入 ${written}/${total} 格，校验通过 ${verified} 格${mismatches.length ? `，${mismatches.length} 格回读不一致` : ''}${extras.length ? `（${extras.join('，')}）` : ''}`,
      detail: allFailures.length ? allFailures[0].reason : mismatches.length ? `${mismatches[0].cellRef} 期望 ${mismatches[0].expected}，实际 ${mismatches[0].actual}` : `工作表「${plan.sheetName}」`,
      count: total,
      verified,
      durationMs: result.durationMs,
      apiCalls: result.apiCalls,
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
      if (!fid && scheme.linkUrl) {
        fid = (await this.wps.resolveLink(scheme.linkUrl)).fileId;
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
  readTemplateBundle,
  buildTemplateFileName,
  safeFileName,
  sheetBounds,
  TEMPLATE_SHEET,
  GUIDE_SHEET,
};
