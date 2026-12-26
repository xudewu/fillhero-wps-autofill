'use strict';

/**
 * 纯函数核心：日期解析、表头识别、数值解析、链接解析与写计划生成。
 * 主进程与自动化测试共用，不依赖 Electron。
 */

const { applyWriteFormula } = require('./writeFormula');

const EXCEL_EPOCH_UTC = Date.UTC(1899, 11, 30);

function pad2(n) {
  return String(n).padStart(2, '0');
}

function dateKey(y, m, d) {
  return `${String(y).padStart(4, '0')}-${pad2(m)}-${pad2(d)}`;
}

function monthDayKey(m, d) {
  return `${pad2(m)}-${pad2(d)}`;
}

function isValidYmd(y, m, d) {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false;
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function normalizeText(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/[\uFF10-\uFF19]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[\uFF0F]/g, '/')
    .replace(/[\uFF0D\u2212\u2013\u2014]/g, '-')
    .replace(/[\uFF0E]/g, '.')
    .replace(/\u3000/g, ' ')
    .trim();
}

function excelSerialToYmd(serial) {
  const whole = Math.floor(Number(serial));
  if (!Number.isFinite(whole) || whole < 1 || whole > 2958465) return null;
  // Excel 序列号以 1899-12-30 为原点，已内置对 1900 闰年 bug 的补偿
  const dt = new Date(EXCEL_EPOCH_UTC + whole * 86400000);
  return { year: dt.getUTCFullYear(), month: dt.getUTCMonth() + 1, day: dt.getUTCDate() };
}

function dateObjectToYmd(dt) {
  if (!(dt instanceof Date) || Number.isNaN(dt.getTime())) return null;
  return { year: dt.getFullYear(), month: dt.getMonth() + 1, day: dt.getDate() };
}

/**
 * 解析在线表头里的日期，如 12月22日 / 2026-12-22 / 12/22 / 2026年12月22日。
 * 返回 { year: number|null, month, day, key } 或 null。
 */
function parseDateHeader(input) {
  if (input instanceof Date) {
    const ymd = dateObjectToYmd(input);
    if (!ymd) return null;
    return { ...ymd, key: dateKey(ymd.year, ymd.month, ymd.day), raw: input };
  }
  if (typeof input === 'number' && Number.isFinite(input)) {
    const ymd = excelSerialToYmd(input);
    if (!ymd || !isValidYmd(ymd.year, ymd.month, ymd.day)) return null;
    return { ...ymd, key: dateKey(ymd.year, ymd.month, ymd.day), raw: input };
  }
  const raw = normalizeText(input);
  if (!raw) return null;
  // 去掉常见后缀说明，保留日期主体
  const cleaned = raw
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  let m;
  // 2026-12-22 / 2026/12/22 / 2026.12.22 / 2026年12月22日
  m = cleaned.match(/^(\d{4})\s*[年\-/.]\s*(\d{1,2})\s*[月\-/.]\s*(\d{1,2})\s*日?/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (!isValidYmd(y, mo, d)) return null;
    return { year: y, month: mo, day: d, key: dateKey(y, mo, d), raw };
  }
  // 12月22日 / 12月22号 / 12月22
  m = cleaned.match(/^(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]?/);
  if (m) {
    const mo = Number(m[1]);
    const d = Number(m[2]);
    if (!isValidYmd(2024, mo, d)) return null;
    return { year: null, month: mo, day: d, key: monthDayKey(mo, d), raw };
  }
  // 12/22、12-22、12.22（整格匹配，避免误判 12.5% 等）
  m = cleaned.match(/^(\d{1,2})\s*[/\-.]\s*(\d{1,2})$/);
  if (m) {
    const mo = Number(m[1]);
    const d = Number(m[2]);
    if (!isValidYmd(2024, mo, d)) return null;
    return { year: null, month: mo, day: d, key: monthDayKey(mo, d), raw };
  }
  return null;
}

/**
 * 解析模板中的日期值，必须得到完整的年月日。
 * 支持 Date、Excel 序列号、2026-12-23、2026/12/23、2026年12月23日、12月23日（补 defaultYear）。
 */
function parseTemplateDate(input, defaultYear) {
  let ymd = null;
  if (input instanceof Date) {
    ymd = dateObjectToYmd(input);
    if (ymd && !isValidYmd(ymd.year, ymd.month, ymd.day)) ymd = null;
  } else if (typeof input === 'number' && Number.isFinite(input)) {
    if (Number.isInteger(input) && input >= 19000101 && input <= 22001231) {
      ymd = { year: Math.floor(input / 10000), month: Math.floor((input % 10000) / 100), day: input % 100 };
      if (!isValidYmd(ymd.year, ymd.month, ymd.day)) ymd = null;
    } else {
      ymd = excelSerialToYmd(input);
      if (ymd && !isValidYmd(ymd.year, ymd.month, ymd.day)) ymd = null;
    }
  } else {
    const raw = normalizeText(input);
    if (!raw) return null;
    let m = raw.match(/^(\d{4})\s*[年\-/.]\s*(\d{1,2})\s*[月\-/.]\s*(\d{1,2})\s*日?$/);
    if (m) {
      ymd = { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
    } else if ((m = raw.match(/^(\d{4})(\d{2})(\d{2})$/))) {
      ymd = { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
    } else if ((m = raw.match(/^(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]?$/))) {
      ymd = { year: Number(defaultYear) || new Date().getFullYear(), month: Number(m[1]), day: Number(m[2]) };
    } else if ((m = raw.match(/^(\d{1,2})\s*[/\-.]\s*(\d{1,2})$/))) {
      ymd = { year: Number(defaultYear) || new Date().getFullYear(), month: Number(m[1]), day: Number(m[2]) };
    }
    if (ymd && !isValidYmd(ymd.year, ymd.month, ymd.day)) ymd = null;
  }
  if (!ymd) return null;
  return { ...ymd, key: dateKey(ymd.year, ymd.month, ymd.day) };
}

/**
 * 解析数值：支持千分位、货币符号、百分号、括号负数。
 * 返回 number 或 null。
 */
function parseNumber(input) {
  if (typeof input === 'number') return Number.isFinite(input) ? input : null;
  if (typeof input !== 'string') return null;
  let s = normalizeText(input).replace(/\s+/g, '');
  if (!s) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  let percent = false;
  if (s.endsWith('%')) {
    percent = true;
    s = s.slice(0, -1);
  }
  s = s.replace(/^[¥￥$]/, '').replace(/元$/, '');
  s = s.replace(/[,，]/g, '');
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(s)) return null;
  let n = Number(s);
  if (!Number.isFinite(n)) return null;
  if (percent) n /= 100;
  if (negative) n = -n;
  // 消除浮点误差尾巴
  n = Number(n.toPrecision(15));
  return n;
}

function parseLinkId(url) {
  if (typeof url !== 'string') return null;
  const s = url.trim();
  if (!s) return null;
  const m = s.match(/(?:https?:\/\/[^/\s]+\/l\/|\/l\/)([A-Za-z0-9_-]+)/i);
  if (m) return m[1];
  return null;
}

function colLetter(col) {
  let n = Number(col);
  if (!Number.isInteger(n) || n < 1) return '';
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function colIndexFromLetters(letters) {
  const s = String(letters || '').trim().toUpperCase();
  if (!/^[A-Z]{1,3}$/.test(s)) return null;
  let n = 0;
  for (const ch of s) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

function cellRef(row, col) {
  return `${colLetter(col)}${row}`;
}

function normalizeLabel(label) {
  return normalizeText(label).replace(/\s+/g, ' ');
}

function buildDateMap(dateColumns) {
  const byFull = new Map();
  const byMonthDay = new Map();
  const entries = [];
  for (const item of dateColumns || []) {
    const parsed = item.parsed || parseDateHeader(item.header);
    if (!parsed) continue;
    const entry = { col: Number(item.col), header: item.header, parsed };
    entries.push(entry);
    if (parsed.year) {
      const arr = byFull.get(parsed.key) || [];
      arr.push(entry);
      byFull.set(parsed.key, arr);
    } else {
      const arr = byMonthDay.get(parsed.key) || [];
      arr.push(entry);
      byMonthDay.set(parsed.key, arr);
    }
  }
  return { byFull, byMonthDay, entries };
}

function matchDateColumns(dateKeyStr, dateMap) {
  const m = String(dateKeyStr || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return [];
  const md = `${m[2]}-${m[3]}`;
  const full = dateMap.byFull.get(dateKeyStr) || [];
  const mdMatches = dateMap.byMonthDay.get(md) || [];
  return [...full, ...mdMatches];
}

/**
 * 生成写入计划。
 * entries: [{ templateRow, dateKey, dateText, label, rawValue }]
 * scheme: { rows: [{ row, label, type, enabled }] }
 * dateMap: buildDateMap 的返回值
 */
function buildWritePlan(entries, scheme, dateMap) {
  const issues = [];
  const cells = [];
  const enabledRows = (scheme.rows || []).filter((r) => r.enabled !== false);
  const labelMap = new Map();
  for (const r of enabledRows) {
    const key = normalizeLabel(r.label);
    if (!key) {
      issues.push({ type: 'scheme', message: `方案中的第 ${r.row} 行缺少指标名称` });
      continue;
    }
    if (labelMap.has(key)) {
      issues.push({ type: 'scheme', message: `方案中存在重复的指标名称「${r.label}」，请先去重` });
      continue;
    }
    labelMap.set(key, r);
  }
  // 数据源里的叫法可能与在线表不同：为主指标名补充别名映射（不覆盖已占用的名称）
  for (const r of enabledRows) {
    const rawAliases = Array.isArray(r.aliases)
      ? r.aliases
      : String(r.aliases || '').split(/[|,，;；]/);
    for (const a of rawAliases) {
      const key = normalizeLabel(a);
      if (key && !labelMap.has(key)) labelMap.set(key, r);
    }
  }

  // 日期 -> 在线列；同一天只报一次错
  const dateMatchCache = new Map();
  const uniqueDates = new Map();
  for (const e of entries) {
    if (!uniqueDates.has(e.dateKey)) uniqueDates.set(e.dateKey, e.dateText || e.dateKey);
  }
  for (const [dk, text] of uniqueDates) {
    const matches = matchDateColumns(dk, dateMap);
    dateMatchCache.set(dk, matches);
    if (matches.length === 0) {
      issues.push({ type: 'date_missing', date: dk, message: `在线表格表头中找不到日期「${text}」对应的列，请确认日期或在线表头` });
    } else if (matches.length > 1) {
      const cols = matches.map((x) => colLetter(x.col)).join('、');
      issues.push({ type: 'date_ambiguous', date: dk, message: `日期「${text}」匹配到多列（${cols}），无法确定写入位置` });
    }
  }

  const seenCells = new Map();
  for (const e of entries) {
    const label = normalizeLabel(e.label);
    if (!label) {
      issues.push({ type: 'label_missing', templateRow: e.templateRow, message: `模板第 ${e.templateRow} 行缺少指标名称` });
      continue;
    }
    const rowDef = labelMap.get(label);
    if (!rowDef) {
      issues.push({ type: 'label_unknown', templateRow: e.templateRow, message: `模板第 ${e.templateRow} 行的指标「${e.label}」不在方案设置的行里` });
      continue;
    }
    const matches = dateMatchCache.get(e.dateKey) || [];
    if (matches.length !== 1) continue; // 日期问题已单独记录
    const col = matches[0].col;
    const ref = cellRef(rowDef.row, col);
    if (seenCells.has(ref)) {
      issues.push({ type: 'duplicate', templateRow: e.templateRow, message: `模板第 ${e.templateRow} 行与第 ${seenCells.get(ref)} 行重复：都是 ${e.dateKey} 的「${rowDef.label}」（${ref}）` });
      continue;
    }
    const writeFormulaTemplate = String(rowDef.writeFormula || '').trim();
    const wantsFormula = !!writeFormulaTemplate;
    let value;
    if (rowDef.type === 'text' && !wantsFormula) {
      value = String(e.rawValue ?? '').trim();
      if (!value) {
        issues.push({ type: 'value_missing', templateRow: e.templateRow, message: `模板第 ${e.templateRow} 行（${rowDef.label}）缺少文本内容` });
        continue;
      }
    } else {
      value = parseNumber(e.rawValue);
      if (value === null) {
        issues.push({ type: 'value_invalid', templateRow: e.templateRow, message: `模板第 ${e.templateRow} 行（${rowDef.label}）的数值「${String(e.rawValue)}」无法识别${wantsFormula ? '，无法代入写入公式' : ''}` });
        continue;
      }
    }
    let formulaInfo = null;
    if (wantsFormula) {
      formulaInfo = applyWriteFormula(writeFormulaTemplate, {
        rawValue: e.rawValue,
        value,
        row: rowDef.row,
        col,
        date: e.dateKey,
        cellRef: ref,
      });
      if (!formulaInfo.ok) {
        issues.push({ type: 'formula_template', templateRow: e.templateRow, message: `模板第 ${e.templateRow} 行（${rowDef.label}）：${formulaInfo.error}` });
        continue;
      }
    }
    seenCells.set(ref, e.templateRow);
    cells.push({
      templateRow: e.templateRow,
      date: e.dateKey,
      label: rowDef.label,
      row: rowDef.row,
      col,
      letter: colLetter(col),
      cellRef: ref,
      value: formulaInfo ? formulaInfo.formula : value,
      numericValue: formulaInfo ? value : undefined,
      type: formulaInfo ? 'formula' : (rowDef.type === 'text' ? 'text' : 'number'),
      displayValue: formulaInfo ? formulaInfo.formula : String(value),
      formulaPreviewValue: formulaInfo ? formulaInfo.previewValue : null,
      writeFormulaTemplate: wantsFormula ? writeFormulaTemplate : '',
      currentValue: '',
      overwrite: false,
    });
  }

  // 错误排序：日期级错误在前，其余按模板行号
  issues.sort((a, b) => {
    const ra = a.templateRow || 0;
    const rb = b.templateRow || 0;
    return ra - rb;
  });

  return { cells, issues };
}

function valuesEqual(expected, actual, type) {
  if (type === 'text') {
    return String(actual ?? '').trim() === String(expected ?? '').trim();
  }
  const n = parseNumber(actual);
  const e = Number(expected);
  if (n === null) return false;
  const diff = Math.abs(n - e);
  return diff <= Math.max(1e-6, Math.abs(e) * 1e-9);
}

module.exports = {
  pad2,
  dateKey,
  monthDayKey,
  isValidYmd,
  normalizeText,
  parseDateHeader,
  parseTemplateDate,
  parseNumber,
  parseLinkId,
  colLetter,
  colIndexFromLetters,
  cellRef,
  normalizeLabel,
  buildDateMap,
  matchDateColumns,
  buildWritePlan,
  valuesEqual,
  excelSerialToYmd,
};
