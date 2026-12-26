'use strict';

/**
 * 方案自动化规则引擎（纯函数，不依赖 Electron / ExcelJS，便于单元测试）。
 *
 * 解决「简单机械填表」的三个核心能力：
 *  1) 按指标名智能定位行：在线表插入/删除行后不靠死行号，按名称 + 别名自动校正；
 *  2) 公式衍生指标自动计算：合计/差额/比率/环比等由软件自动算好，无需人工在 Excel 里算；
 *  3) 任意数据源布局识别：宽表（日期作列/作行）、长表（日期/指标/数值）自动识别成统一条目。
 */

const { normalizeText, normalizeLabel, parseDateHeader, parseTemplateDate, parseNumber, dateKey } = require('./core');

/* ============================================================
 * 1. 指标名智能匹配（按名称 / 别名定位在线行）
 * ============================================================ */

function stripDecorations(text) {
  return normalizeLabel(text)
    .toLowerCase()
    .replace(/[（(][^）)]*[）)]/g, '') // 去掉括号注释，如「营业收入(万元)」
    .replace(/[\s_\-—·:：/\\、,，.。%％]/g, '');
}

function aliasList(row) {
  const out = [];
  const push = (v) => {
    const s = String(v == null ? '' : v).trim();
    if (s && !out.includes(s)) out.push(s);
  };
  push(row && row.label);
  const aliases = row && (Array.isArray(row.aliases) ? row.aliases : String(row.aliases || '').split(/[|,，;；]/));
  for (const a of aliases || []) push(a);
  return out;
}

/**
 * 为方案行在在线指标列中定位真实行号。
 * onlineLabels: [{ row, label }]（来自在线表指标列）
 * 返回 { resolved: Map<rowIndex, {row,label,matchedBy,correction}>, corrections: [], warnings: [] }
 */
function resolveSchemeRows(schemeRows, onlineLabels, { matchMode = 'label' } = {}) {
  const resolved = new Map();
  const corrections = [];
  const warnings = [];
  const byExact = new Map();
  const byClean = new Map();
  for (const ol of onlineLabels || []) {
    const label = String(ol.label || '').trim();
    if (!label) continue;
    const key = normalizeLabel(label);
    if (!byExact.has(key)) byExact.set(key, ol);
    const ck = stripDecorations(label);
    if (ck && !byClean.has(ck)) byClean.set(ck, ol);
  }

  (schemeRows || []).forEach((row, idx) => {
    const names = aliasList(row);
    let hit = null;
    let matchedBy = '';
    if (matchMode !== 'row' && names.length) {
      // 1. 精确 / 归一化匹配
      for (const n of names) {
        const k = normalizeLabel(n);
        if (byExact.has(k)) { hit = byExact.get(k); matchedBy = 'exact'; break; }
      }
      // 2. 去括号/标点/空格匹配
      if (!hit) {
        for (const n of names) {
          const ck = stripDecorations(n);
          if (ck && byClean.has(ck)) { hit = byClean.get(ck); matchedBy = 'clean'; break; }
        }
      }
      // 3. 唯一包含匹配（名称是在线指标的子串，或反之），多个候选则不猜
      if (!hit) {
        for (const n of names) {
          const ck = stripDecorations(n);
          if (!ck || ck.length < 2) continue;
          const candidates = [];
          for (const [ock, ol] of byClean.entries()) {
            if (ock.includes(ck) || ck.includes(ock)) candidates.push({ key: ock, ol });
          }
          if (candidates.length === 1) { hit = candidates[0].ol; matchedBy = 'contains'; break; }
        }
      }
    }
    const finalRow = hit ? Number(hit.row) : Number(row.row);
    const entry = {
      index: idx,
      row: finalRow,
      label: row.label,
      type: row.type,
      enabled: row.enabled !== false,
      aliases: names.slice(1),
      formula: String(row.formula || '').trim(),
      writeFormula: String(row.writeFormula || '').trim(),
      matchedBy,
      onlineLabel: hit ? hit.label : '',
      correction: hit && Number(hit.row) !== Number(row.row) ? { from: Number(row.row), to: Number(hit.row), onlineLabel: hit.label } : null,
    };
    resolved.set(idx, entry);
    if (entry.correction) {
      corrections.push({ label: row.label, from: entry.correction.from, to: entry.correction.to, onlineLabel: hit.label });
    } else if (matchMode !== 'row' && names.length && !hit && !entry.formula) {
      warnings.push(`在线指标列里没有找到「${row.label}」，仍按设置的行号 ${finalRow} 写入，请确认行号是否变化。`);
    }
  });
  return { resolved, corrections, warnings };
}

/* ============================================================
 * 2. 安全公式表达式求值（递归下降解析，绝不使用 eval）
 * ============================================================ */

function tokenizeFormula(expr) {
  const tokens = [];
  const s = String(expr || '');
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (/[0-9.]/.test(ch)) {
      let j = i;
      while (j < s.length && /[0-9.]/.test(s[j])) j++;
      tokens.push({ t: 'num', v: Number(s.slice(i, j)) });
      i = j;
      continue;
    }
    if (/[A-Za-z_\u4e00-\u9fa5]/.test(ch)) {
      let j = i;
      while (j < s.length && /[A-Za-z0-9_\u4e00-\u9fa5]/.test(s[j])) j++;
      tokens.push({ t: 'id', v: s.slice(i, j) });
      i = j;
      continue;
    }
    if ('+-*/(),'.includes(ch)) {
      tokens.push({ t: ch, v: ch });
      i++;
      continue;
    }
    throw new Error(`公式中含不支持的字符「${ch}」`);
  }
  tokens.push({ t: 'eof', v: '' });
  return tokens;
}

/**
 * 计算衍生指标。
 * context.values: Map<key, number>，key 可为归一化指标名或 'R{行号}'（如 R5）
 * context.prevValues: Map<row, number>，「上一日」同指标的值（可选，用于环比 prev 函数）
 * 支持函数：SUM/AVG/MAX/MIN/DIFF/RATIO/ROUND/ABS/PREV/PREV_RATIO
 * 支持运算符：+ - * / ( ) 与数字常量
 */
function evaluateFormula(expr, context = {}) {
  const tokens = tokenizeFormula(expr);
  const values = context.values instanceof Map ? context.values : new Map(Object.entries(context.values || {}));
  const prevValues = context.prevValues instanceof Map ? context.prevValues : new Map(Object.entries(context.prevValues || {}));
  let pos = 0;
  const peek = () => tokens[pos];
  const next = () => tokens[pos++];
  const expect = (t) => {
    const tok = next();
    if (tok.t !== t) throw new Error(`公式语法错误：期望 ${t}，实际 ${tok.v || tok.t}`);
    return tok;
  };

  function lookupId(id) {
    const up = String(id || '').trim().toUpperCase();
    // R{row} 引用本次写入计划中的行号
    const rm = up.match(/^R(\d+)$/);
    if (rm) {
      const v = values.get('R' + Number(rm[1]));
      return Number.isFinite(v) ? v : null;
    }
    const k = normalizeLabel(id);
    if (values.has(k)) return values.get(k);
    const ck = stripDecorations(id);
    for (const [vk, vv] of values.entries()) {
      if (stripDecorations(vk) === ck) return vv;
    }
    return null;
  }

  function parseExpr() {
    let left = parseTerm();
    while (peek().t === '+' || peek().t === '-') {
      const op = next().t;
      const right = parseTerm();
      if (left === null || right === null) return null;
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm() {
    let left = parseUnary();
    while (peek().t === '*' || peek().t === '/') {
      const op = next().t;
      const right = parseUnary();
      if (left === null || right === null) return null;
      if (op === '/' && Math.abs(right) < 1e-12) return null; // 除零安全返回 null
      left = op === '*' ? left * right : left / right;
    }
    return left;
  }

  function parseUnary() {
    if (peek().t === '-') { next(); const v = parseUnary(); return v === null ? null : -v; }
    if (peek().t === '+') { next(); return parseUnary(); }
    return parsePrimary();
  }

  function parseArgs() {
    expect('(');
    const args = [];
    if (peek().t !== ')') {
      args.push(parseExpr());
      while (peek().t === ',') { next(); args.push(parseExpr()); }
    }
    expect(')');
    return args;
  }

  function parsePrimary() {
    const tok = next();
    if (tok.t === 'num') return tok.v;
    if (tok.t === '(') {
      const v = parseExpr();
      expect(')');
      return v;
    }
    if (tok.t === 'id') {
      const fn = tok.v.toUpperCase();
      if (peek().t === '(') {
        const args = parseArgs();
        const nums = args.filter((x) => x !== null && Number.isFinite(x));
        switch (fn) {
          case 'SUM': return nums.length ? nums.reduce((a, b) => a + b, 0) : null;
          case 'AVG': return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null;
          case 'MAX': return nums.length ? Math.max(...nums) : null;
          case 'MIN': return nums.length ? Math.min(...nums) : null;
          case 'DIFF': return args.length >= 2 && args[0] !== null && args[1] !== null ? args[0] - args[1] : null;
          case 'RATIO': return args.length >= 2 && args[0] !== null && args[1] !== null && Math.abs(args[1]) >= 1e-12 ? args[0] / args[1] : null;
          case 'ROUND': {
            if (args[0] === null) return null;
            const d = args[1] === null ? 0 : Math.max(0, Math.min(8, Math.round(args[1])));
            return Number(Number(args[0]).toFixed(d));
          }
          case 'ABS': return args[0] === null ? null : Math.abs(args[0]);
          case 'PREV': {
            // PREV(行号) 或 PREV("指标名")：取上一日同指标值
            const ref = String(args[0] === undefined ? '' : args[0]);
            const rowRef = /^R?(\d+)$/i.exec(ref.trim());
            const rowNo = rowRef ? Number(rowRef[1]) : null;
            if (rowNo && prevValues.has(rowNo)) return prevValues.get(rowNo);
            return null;
          }
          case 'PREV_RATIO': {
            // PREV_RATIO(当前值, 行号)：相对上一日的变化率
            const cur = args[0];
            const ref = String(args[1] === undefined ? '' : args[1]);
            const rowRef = /^R?(\d+)$/i.exec(ref.trim());
            const rowNo = rowRef ? Number(rowRef[1]) : null;
            const prev = rowNo && prevValues.has(rowNo) ? prevValues.get(rowNo) : null;
            if (cur === null || prev === null || Math.abs(prev) < 1e-12) return null;
            return (cur - prev) / Math.abs(prev);
          }
          default: throw new Error(`不支持的公式函数「${fn}」`);
        }
      }
      const v = lookupId(tok.v);
      return v === null || v === undefined ? null : Number(v);
    }
    throw new Error(`公式语法错误：意外的符号「${tok.v || tok.t}」`);
  }

  const result = parseExpr();
  if (peek().t !== 'eof') throw new Error('公式语法错误：尾部有多余内容');
  return result === null || !Number.isFinite(result) ? null : Number(result.toPrecision(15));
}

/* ============================================================
 * 3. 任意数据源布局识别（宽表 / 长表自动转成统一条目）
 * ============================================================ */

const DATE_HEADERS = ['日期', '填报日期', '时间', 'date', 'day', '统计日期'];
const LABEL_HEADERS = ['指标', '指标名称', '项目', '行名称', '名称', '科目', 'label', 'item', 'name'];
const VALUE_HEADERS = ['数值', '值', '数据', '内容', '金额', '数量', 'value', 'amount', 'data'];

function matchHeaderAlias(text, dict) {
  const t = normalizeText(text).replace(/\s+/g, '').toLowerCase();
  return dict.some((a) => a === t);
}

/**
 * 从二维单元格数组识别数据源布局并转成统一条目。
 * rows: string[][]（第一行通常是表头；空单元格为 ''）
 * 返回 { layout, entries, issues, skippedBlank, detectedDateColumns }
 */
function parseGenericGrid(rows, { defaultYear = new Date().getFullYear() } = {}) {
  const grid = (rows || []).map((r) => (Array.isArray(r) ? r.map((v) => (v == null ? '' : String(v).trim())) : []));
  const maxCols = Math.max(0, ...grid.map((r) => r.length));
  if (!grid.length || !maxCols) return { layout: 'unknown', entries: [], issues: [{ type: 'empty', message: '数据源为空。' }], skippedBlank: 0, detectedDateColumns: [] };

  const issues = [];
  const entries = [];
  let skippedBlank = 0;

  // 找出最像表头的一行（前 6 行内）
  let headerIdx = -1;
  let layout = 'unknown';
  for (let r = 0; r < Math.min(6, grid.length); r++) {
    const line = grid[r];
    const dateColCount = line.filter((c) => parseDateHeader(c)).length;
    const hasDate = line.some((c) => matchHeaderAlias(c, DATE_HEADERS));
    const hasLabel = line.some((c) => matchHeaderAlias(c, LABEL_HEADERS));
    const hasValue = line.some((c) => matchHeaderAlias(c, VALUE_HEADERS));
    if (dateColCount >= 2) { headerIdx = r; layout = 'wide_date_cols'; break; }
    if (hasDate && hasLabel && hasValue) { headerIdx = r; layout = 'long'; break; }
    // 第一列是指标名，其余列是日期，但没有明确「日期」表头的情况交给下面的日期列数判断
  }
  if (headerIdx < 0) {
    // 尝试：第一列是日期（日期作行）
    const firstColDates = grid.filter((r) => r[0] && parseDateHeader(r[0])).length;
    if (firstColDates >= 2) { headerIdx = 0; layout = 'wide_date_rows'; }
  }
  if (headerIdx < 0) {
    return {
      layout: 'unknown',
      entries: [],
      issues: [{ type: 'layout', message: '无法识别数据布局。支持：①日期/指标/数值三列长表；②首列指标、其余列为日期的宽表；③首列日期、其余列为指标的宽表。' }],
      skippedBlank: 0,
      detectedDateColumns: [],
    };
  }

  const header = grid[headerIdx];
  const pushEntry = (r, dateParsed, label, rawValue) => {
    if (!label || /^\s*$/.test(label)) return;
    if (rawValue === '' || rawValue == null) { skippedBlank++; return; }
    entries.push({
      templateRow: r + 1,
      dateKey: dateParsed.key,
      dateText: dateParsed.key,
      label: normalizeLabel(label),
      rawValue,
    });
  };

  if (layout === 'long') {
    const dIdx = header.findIndex((c) => matchHeaderAlias(c, DATE_HEADERS));
    const lIdx = header.findIndex((c) => matchHeaderAlias(c, LABEL_HEADERS));
    const vIdx = header.findIndex((c) => matchHeaderAlias(c, VALUE_HEADERS));
    for (let r = headerIdx + 1; r < grid.length; r++) {
      const line = grid[r];
      const dRaw = line[dIdx] || '';
      const label = String(line[lIdx] || '').trim();
      const val = line[vIdx] || '';
      if (!dRaw && !label && !val) continue;
      const dp = parseTemplateDate(dRaw, defaultYear);
      if (!dp) { issues.push({ type: 'date_invalid', templateRow: r + 1, message: `第 ${r + 1} 行日期「${dRaw}」无法识别` }); continue; }
      pushEntry(r, dp, label, val);
    }
    return { layout, entries, issues, skippedBlank, detectedDateColumns: [{ col: dIdx + 1, header: header[dIdx] }] };
  }

  if (layout === 'wide_date_cols') {
    const detected = [];
    for (let c = 1; c < header.length; c++) {
      const dp = parseDateHeader(header[c]);
      if (!dp) continue;
      // 只有月日的宽表头补全年份
      const key = dp.year ? dp.key : dateKey(defaultYear, dp.month, dp.day);
      detected.push({ col: c + 1, header: header[c], key });
    }
    if (!detected.length) {
      return { layout: 'unknown', entries: [], issues: [{ type: 'layout', message: '宽表表头里没有识别到日期列。' }], skippedBlank: 0, detectedDateColumns: [] };
    }
    for (let r = headerIdx + 1; r < grid.length; r++) {
      const line = grid[r];
      const label = String(line[0] || '').trim();
      if (!label) continue;
      for (const dc of detected) {
        const val = line[dc.col - 1] || '';
        if (!val) continue;
        const [y, m, d] = dc.key.split('-').map(Number);
        pushEntry(r, { key: dc.key, year: y, month: m, day: d }, label, val);
      }
    }
    return { layout, entries, issues, skippedBlank, detectedDateColumns: detected };
  }

  // wide_date_rows：首列日期，其余列指标
  const detected = [];
  for (let c = 1; c < header.length; c++) {
    if (header[c]) detected.push({ col: c + 1, header: header[c] });
  }
  if (!detected.length) {
    return { layout: 'unknown', entries: [], issues: [{ type: 'layout', message: '日期作行的宽表缺少指标列标题。' }], skippedBlank: 0, detectedDateColumns: [] };
  }
  for (let r = headerIdx + 1; r < grid.length; r++) {
    const line = grid[r];
    const dRaw = String(line[0] || '').trim();
    if (!dRaw) continue;
    const dp = parseTemplateDate(dRaw, defaultYear);
    if (!dp) { issues.push({ type: 'date_invalid', templateRow: r + 1, message: `第 ${r + 1} 行日期「${dRaw}」无法识别` }); continue; }
    for (const dc of detected) {
      const val = line[dc.col - 1] || '';
      if (!val) continue;
      pushEntry(r, dp, dc.header, val);
    }
  }
  return { layout, entries, issues, skippedBlank, detectedDateColumns: detected };
}

/* ============================================================
 * 4. 由写入计划计算衍生指标（公式行）
 * ============================================================ */

/**
 * 根据已有 cells 计算 scheme 中带 formula 的衍生行。
 * existingCells: [{ date, row, col, value, type, ... }]
 * prevValuesByRow: Map<row, number>（同一日期的前一日各指标值，可选）
 * 返回 { cells: 新增衍生格, issues: [] }
 */
function computeDerivedCells(existingCells, schemeRows, resolvedMap, prevValuesByRow = new Map(), prevValuesByDate = null) {
  const issues = [];
  const out = [];
  const byDate = new Map();
  for (const c of existingCells || []) {
    if (c.type === 'text') continue;
    if (!byDate.has(c.date)) byDate.set(c.date, new Map());
    const m = byDate.get(c.date);
    const label = normalizeLabel(c.label);
    m.set(label, Number(c.value));
    m.set('R' + c.row, Number(c.value));
  }
  const derivedRows = [];
  for (const [idx, row] of (schemeRows || []).entries()) {
    const formula = String(row.formula || '').trim();
    if (!formula) continue;
    const resolved = resolvedMap && resolvedMap.get ? resolvedMap.get(idx) : null;
    const rowNo = resolved ? resolved.row : Number(row.row);
    derivedRows.push({ idx, row: rowNo, label: row.label, formula });
  }
  if (!derivedRows.length) return { cells: [], issues };

  for (const [date, valMap] of byDate.entries()) {
    for (const dr of derivedRows) {
      let value;
      try {
        const prevForDate = prevValuesByDate && prevValuesByDate.get ? (prevValuesByDate.get(date) || prevValuesByRow) : prevValuesByRow;
        value = evaluateFormula(dr.formula, { values: valMap, prevValues: prevForDate });
      } catch (err) {
        issues.push({ type: 'formula', date, message: `指标「${dr.label}」的公式「${dr.formula}」计算失败：${err.message}` });
        continue;
      }
      if (value === null) {
        issues.push({ type: 'formula', date, message: `指标「${dr.label}」的公式「${dr.formula}」所需数据不足或出现除零，已跳过该日期。` });
        continue;
      }
      const sample = (existingCells || []).find((c) => c.date === date);
      if (!sample) continue;
      out.push({
        templateRow: 0,
        date,
        label: dr.label,
        row: dr.row,
        col: sample.col,
        letter: sample.letter,
        cellRef: `${sample.letter}${dr.row}`,
        value,
        type: 'number',
        displayValue: String(value),
        currentValue: '',
        overwrite: false,
        derived: true,
        formula: dr.formula,
      });
    }
  }
  return { cells: out, issues };
}

module.exports = {
  stripDecorations,
  aliasList,
  resolveSchemeRows,
  tokenizeFormula,
  evaluateFormula,
  parseGenericGrid,
  computeDerivedCells,
  DATE_HEADERS,
  LABEL_HEADERS,
  VALUE_HEADERS,
};
