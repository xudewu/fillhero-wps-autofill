'use strict';

/**
 * 写入公式引擎（纯函数，不依赖 Electron / ExcelJS）。
 *
 * 与 rules.js 的「衍生指标公式」区别：
 *  - rules.js：软件自己把公式算成数字后写入（适合多指标汇总/环比等派生指标）；
 *  - 本模块：把公式本身写进在线表格单元格，由在线表格保留公式并自动计算
 *    （适合「模板里是 100，但在线表里要填 =100/1.06」这类换算需求）。
 *
 * 占位符：
 *  - {v} / {value} / {值} / {数值}：模板该行的原始数值（如 100）
 *  - {row}：目标在线行号；{col}：目标在线列字母；{ref} / {cell}：目标单元格地址
 *  - {date}：数据日期（YYYY-MM-DD）
 * 不含值占位符时，整段内容按「直接写入的表格公式」处理，如 =C2/1.06、=SUM(C2:C5)。
 */

// 延迟引入 core，避免 core.js 引用本模块时形成循环依赖
function coreLib() {
  return require('./core');
}

const VALUE_PLACEHOLDER = /\{(?:v|value|值|数值)\}/gi;
const HAS_VALUE_PLACEHOLDER = /\{(?:v|value|值|数值)\}/i;
const ANY_PLACEHOLDER = /\{[^}]*\}/;
const MAX_FORMULA_LEN = 1000;

function normalizeFormulaText(raw) {
  return String(raw == null ? '' : raw)
    .replace(/÷/g, '/')
    .replace(/[×✕✖]/g, '*')
    .replace(/[−–—]/g, '-')
    .replace(/＋/g, '+')
    .replace(/＝/g, '=')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/，/g, ',')
    .replace(/：/g, ':')
    .replace(/％/g, '%')
    .replace(/\r?\n/g, ' ')
    .trim();
}

function stripLeadingEquals(text) {
  return String(text || '').replace(/^\s*=\s*/, '').trim();
}

/** 词法分析与括号平衡校验：绝不执行任意代码，仅识别安全公式字符集 */
function tokenize(body) {
  const tokens = [];
  let i = 0;
  const n = body.length;
  while (i < n) {
    const ch = body[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (/[0-9.]/.test(ch)) {
      let j = i;
      while (j < n && /[0-9.]/.test(body[j])) j++;
      if (j < n && (body[j] === 'e' || body[j] === 'E')) {
        let k = j + 1;
        if (k < n && (body[k] === '+' || body[k] === '-')) k++;
        if (k < n && /[0-9]/.test(body[k])) {
          while (k < n && /[0-9]/.test(body[k])) k++;
          j = k;
        }
      }
      const num = Number(body.slice(i, j));
      if (!Number.isFinite(num)) throw new Error('数字格式不正确');
      tokens.push({ t: 'num', v: num });
      i = j;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let j = i + 1;
      while (j < n && body[j] !== quote) j++;
      if (j >= n) throw new Error('字符串缺少结束引号');
      tokens.push({ t: 'str', v: body.slice(i + 1, j) });
      i = j + 1;
      continue;
    }
    if (/[A-Za-z_\u4e00-\u9fa5$]/.test(ch)) {
      let j = i;
      while (j < n && /[A-Za-z0-9_.\u4e00-\u9fa5$]/.test(body[j])) j++;
      tokens.push({ t: 'id', v: body.slice(i, j) });
      i = j;
      continue;
    }
    if ('+-*/^%(),:<>='.includes(ch)) {
      tokens.push({ t: ch, v: ch });
      i++;
      continue;
    }
    throw new Error(`含不支持的字符「${ch}」`);
  }
  return tokens;
}

function validateFormula(body) {
  if (!body) throw new Error('公式内容不能为空');
  if (body.length > MAX_FORMULA_LEN) throw new Error('公式过长');
  if (ANY_PLACEHOLDER.test(body)) throw new Error('含有未识别的占位符');
  const tokens = tokenize(body);
  let depth = 0;
  for (const tk of tokens) {
    if (tk.t === '(') depth++;
    else if (tk.t === ')') { depth--; if (depth < 0) throw new Error('括号不匹配'); }
  }
  if (depth !== 0) throw new Error('括号不匹配');
  if (!tokens.length) throw new Error('公式内容不能为空');
  return tokens;
}

/**
 * 尽力在本地求值（仅用于写入后的回读校验与预览「预计结果」）。
 * 遇到单元格引用（如 C2、A1:B5）或无法本地计算的函数时返回 null，由调用方改用非空校验。
 */
function evaluateLocal(body) {
  let tokens;
  try {
    tokens = validateFormula(stripLeadingEquals(body));
  } catch (_) {
    return null;
  }
  let pos = 0;
  const peek = () => tokens[pos] || { t: 'eof' };
  const next = () => tokens[pos++] || { t: 'eof' };
  const expect = (t) => {
    const tk = next();
    if (tk.t !== t) throw new Error('公式语法错误');
    return tk;
  };
  const cantEval = () => { const e = new Error('含单元格引用或不可本地计算的函数'); e.cantEval = true; throw e; };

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
    let left = parsePower();
    while (peek().t === '*' || peek().t === '/') {
      const op = next().t;
      const right = parsePower();
      if (left === null || right === null) return null;
      if (op === '/') {
        if (Math.abs(right) < 1e-12) return null;
        left = left / right;
      } else left = left * right;
    }
    return left;
  }
  function parsePower() {
    const base = parseUnary();
    if (peek().t === '^') {
      next();
      const exp = parsePower();
      if (base === null || exp === null) return null;
      return Math.pow(base, exp);
    }
    return base;
  }
  function parseUnary() {
    if (peek().t === '-') { next(); const v = parseUnary(); return v === null ? null : -v; }
    if (peek().t === '+') { next(); return parseUnary(); }
    const v = parsePrimary();
    if (v !== null && peek().t === '%') { next(); return v / 100; }
    return v;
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
    const tk = next();
    if (tk.t === 'num') return tk.v;
    if (tk.t === '(') {
      const v = parseExpr();
      expect(')');
      return v;
    }
    if (tk.t === 'id') {
      const fn = tk.v.toUpperCase();
      if (peek().t === '(') {
        const args = parseArgs();
        const nums = args.filter((x) => x !== null && Number.isFinite(x));
        switch (fn) {
          case 'SUM': case 'PRODUCT': {
            if (!nums.length) return null;
            return fn === 'SUM' ? nums.reduce((a, b) => a + b, 0) : nums.reduce((a, b) => a * b, 1);
          }
          case 'AVG': case 'AVERAGE': return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null;
          case 'MAX': return nums.length ? Math.max(...nums) : null;
          case 'MIN': return nums.length ? Math.min(...nums) : null;
          case 'ROUND': {
            if (args[0] === null) return null;
            const d = args[1] === null ? 0 : Math.max(0, Math.min(10, Math.round(args[1])));
            return Number(Number(args[0]).toFixed(d));
          }
          case 'ABS': return args[0] === null ? null : Math.abs(args[0]);
          case 'INT': return args[0] === null ? null : Math.floor(args[0]);
          case 'SQRT': return args[0] === null || args[0] < 0 ? null : Math.sqrt(args[0]);
          case 'DIFF': return args.length >= 2 && args[0] !== null && args[1] !== null ? args[0] - args[1] : null;
          case 'RATIO': return args.length >= 2 && args[0] !== null && args[1] !== null && Math.abs(args[1]) >= 1e-12 ? args[0] / args[1] : null;
          case 'MOD': return args.length >= 2 && args[0] !== null && args[1] !== null && Math.abs(args[1]) >= 1e-12 ? args[0] % args[1] : null;
          case 'POWER': return args.length >= 2 && args[0] !== null && args[1] !== null ? Math.pow(args[0], args[1]) : null;
          default: cantEval();
        }
      }
      cantEval(); // 裸标识符 = 单元格引用或命名区域，本地无法求值
    }
    throw new Error('公式语法错误');
  }

  try {
    const result = parseExpr();
    if (peek().t !== 'eof') return null;
    if (result === null || !Number.isFinite(result)) return null;
    return Number(result.toPrecision(15));
  } catch (err) {
    return null;
  }
}

/**
 * 按方案行的写入公式模板生成最终要写入在线表格的公式文本。
 * @param {string} template 方案行上的写入公式，如 "{v}/1.06" 或 "=ROUND({v}*1.06,2)" 或 "=C2/1.06"
 * @param {object} ctx { rawValue, value, row, col, date, cellRef }
 * @returns {{ active: boolean, ok: boolean, formula?: string, previewValue?: number|null, error?: string, usesValue?: boolean }}
 */
function applyWriteFormula(template, ctx = {}) {
  const rawTpl = String(template == null ? '' : template).trim();
  if (!rawTpl) return { active: false };

  const tpl = normalizeFormulaText(rawTpl);
  const usesValue = HAS_VALUE_PLACEHOLDER.test(tpl);
  let body = tpl;

  if (usesValue) {
    const num = coreLib().parseNumber(ctx.rawValue !== undefined ? ctx.rawValue : ctx.value);
    if (num === null) {
      return { active: true, ok: false, error: `模板数值「${String(ctx.rawValue ?? ctx.value ?? '')}」无法识别，不能代入写入公式` };
    }
    body = body.replace(VALUE_PLACEHOLDER, String(num));
  }

  const col = Number(ctx.col) || 1;
  const colName = coreLib().colLetter(col);
  body = body
    .replace(/\{row\}/gi, String(Number(ctx.row) || 1))
    .replace(/\{col\}/gi, colName)
    .replace(/\{(?:ref|cell)\}/gi, String(ctx.cellRef || `${colName}${Number(ctx.row) || 1}`))
    .replace(/\{date\}/gi, String(ctx.date || ''));

  body = stripLeadingEquals(body);
  try {
    validateFormula(body);
  } catch (err) {
    return { active: true, ok: false, error: `写入公式无效：${err.message}` };
  }
  const formula = `=${body}`;
  return { active: true, ok: true, formula, previewValue: evaluateLocal(formula), usesValue };
}

/**
 * 写入公式后的回读校验：
 *  - 在线接口可能返回公式原文（=100/1.06），也可能返回计算结果（94.3396…）；
 *  - 含单元格引用等无法本地求值的公式，只要回读非空即视为写入成功。
 */
function verifyFormulaWrite(formulaText, actualText) {
  const written = normalizeFormulaText(formulaText);
  const actual = String(actualText == null ? '' : actualText).trim();
  if (!actual) return { ok: false, mode: 'empty' };
  if (normalizeFormulaText(actual) === written) return { ok: true, mode: 'exact' };
  const expected = evaluateLocal(written);
  if (expected !== null) {
    const got = coreLib().parseNumber(actual);
    if (got !== null) {
      const diff = Math.abs(got - expected);
      const ok = diff <= Math.max(1e-4, Math.abs(expected) * 1e-6);
      return { ok, mode: 'computed', expected, actual: got };
    }
    return { ok: false, mode: 'computed', expected };
  }
  return { ok: true, mode: 'external' };
}

module.exports = {
  normalizeFormulaText,
  stripLeadingEquals,
  validateFormula,
  evaluateLocal,
  applyWriteFormula,
  verifyFormulaWrite,
  VALUE_PLACEHOLDER,
  HAS_VALUE_PLACEHOLDER,
};
