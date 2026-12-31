'use strict';

/**
 * 方案级「强制样式与数字格式」核心（纯函数，无 Electron 依赖）。
 *
 * 官方 sheet.range_data_batch_update 支持 op_type=cell_operation_type_format + xf：
 *   xf.font.name / dy_height(1pt=20Twip) / bls / italic / strikeout / uls / color
 *   xf.numfmt / xf.alc_h / xf.alc_v / xf.wrap / xf.fill
 * 回退接口 sheet.update_range_data 使用 opType=format 与 camelCase 字段。
 */

const FONT_PRESETS = [
  '微软雅黑',
  '等线',
  '宋体',
  '黑体',
  '楷体',
  '仿宋',
  'Arial',
  'Calibri',
  'Times New Roman',
];

const DECIMAL_PRESETS = [0, 1, 2, 3, 4, 6];

const ALIGN_H = { left: 1, center: 2, right: 3 };
const ALIGN_V = { top: 0, center: 1, bottom: 2 };

const DEFAULT_STYLE_SPEC = {
  enabled: false,
  forceReplace: true,
  fontName: '',
  fontSize: 0,
  bold: '',
  italic: '',
  underline: '',
  strikeout: '',
  fontColor: '',
  fillColor: '',
  decimals: null,
  thousands: false,
  percent: false,
  customNumFmt: '',
  alignH: '',
  alignV: '',
  wrap: '',
};

function triState(v) {
  return v === 'on' || v === 'off' ? v : '';
}

function normalizeColor(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return '';
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s);
  if (!m) return '';
  let hex = m[1].toUpperCase();
  if (hex.length === 3) hex = hex.split('').map((ch) => ch + ch).join('');
  return `#${hex}`;
}

function normalizeStyleSpec(input) {
  if (!input || typeof input !== 'object') return { ...DEFAULT_STYLE_SPEC };
  const size = parseInt(input.fontSize, 10);
  let decimals = null;
  if (input.decimals !== '' && input.decimals !== null && input.decimals !== undefined) {
    const d = parseInt(input.decimals, 10);
    if (Number.isFinite(d) && d >= 0 && d <= 8) decimals = d;
  }
  return {
    enabled: !!input.enabled,
    forceReplace: input.forceReplace !== false,
    fontName: String(input.fontName || '').trim().slice(0, 80),
    fontSize: Number.isFinite(size) && size >= 6 && size <= 96 ? size : 0,
    bold: triState(input.bold),
    italic: triState(input.italic),
    underline: triState(input.underline),
    strikeout: triState(input.strikeout),
    fontColor: normalizeColor(input.fontColor),
    fillColor: normalizeColor(input.fillColor),
    decimals,
    thousands: !!input.thousands,
    percent: !!input.percent,
    customNumFmt: String(input.customNumFmt || '').trim().slice(0, 80),
    alignH: Object.prototype.hasOwnProperty.call(ALIGN_H, input.alignH) ? input.alignH : '',
    alignV: Object.prototype.hasOwnProperty.call(ALIGN_V, input.alignV) ? input.alignV : '',
    wrap: triState(input.wrap),
  };
}

/** 由小数位数 / 千分位 / 百分比 / 自定义格式合成 numfmt；返回 '' 表示不修改数字格式 */
function buildNumFmt(spec) {
  const s = normalizeStyleSpec(spec);
  if (s.customNumFmt) return s.customNumFmt;
  if (s.decimals === null && !s.thousands && !s.percent) return '';
  const d = s.decimals !== null ? s.decimals : s.percent ? 2 : 0;
  const intPart = s.thousands ? '#,##0' : '0';
  const fracPart = d > 0 ? `.${'0'.repeat(d)}` : '';
  return `${intPart}${fracPart}${s.percent ? '%' : ''}`;
}

function hexToArgbInt(hex) {
  const clean = normalizeColor(hex);
  if (!clean) return null;
  return parseInt(`FF${clean.slice(1)}`, 16);
}

function colorObj(hex) {
  const value = hexToArgbInt(hex);
  if (value === null) return undefined;
  return { type: 2, value, tint: 0 };
}

/** 生成官方 xf 对象；snake=true 用于 range_data_batch_update，false 用于 update_range_data */
function buildFormatXf(spec, { snake = true } = {}) {
  const s = normalizeStyleSpec(spec);
  const k = (name, camel) => (snake ? name : camel || name);

  const font = {};
  if (s.fontName) font.name = s.fontName;
  if (s.fontSize) font[k('dy_height', 'dyHeight')] = s.fontSize * 20;
  if (s.bold === 'on') font.bls = true;
  else if (s.bold === 'off') font.bls = false;
  if (s.italic === 'on') font.italic = true;
  else if (s.italic === 'off') font.italic = false;
  if (s.strikeout === 'on') font.strikeout = true;
  else if (s.strikeout === 'off') font.strikeout = false;
  if (s.underline === 'on') font.uls = 1;
  else if (s.underline === 'off') font.uls = 0;
  const fc = colorObj(s.fontColor);
  if (fc) font.color = fc;

  const xf = {};
  if (Object.keys(font).length) xf.font = font;
  const numfmt = buildNumFmt(s);
  if (numfmt) xf.numfmt = numfmt;
  if (s.fillColor) {
    xf.fill = {
      type: 1,
      back: colorObj(s.fillColor),
      fore: { type: 255, value: 0, tint: 0 },
    };
  }
  if (s.alignH) xf[k('alc_h', 'alcH')] = ALIGN_H[s.alignH];
  if (s.alignV) xf[k('alc_v', 'alcV')] = ALIGN_V[s.alignV];
  if (s.wrap === 'on') xf.wrap = true;
  else if (s.wrap === 'off') xf.wrap = false;
  return xf;
}

function hasStyleEffect(spec) {
  const s = normalizeStyleSpec(spec);
  if (!s.enabled) return false;
  return Object.keys(buildFormatXf(s)).length > 0;
}

function describeStyleSpec(spec) {
  const s = normalizeStyleSpec(spec);
  if (!hasStyleEffect(s)) return '';
  const parts = [];
  if (s.fontName) parts.push(s.fontName);
  if (s.fontSize) parts.push(`${s.fontSize}pt`);
  if (s.bold === 'on') parts.push('加粗');
  else if (s.bold === 'off') parts.push('不加粗');
  if (s.italic === 'on') parts.push('斜体');
  if (s.underline === 'on') parts.push('下划线');
  if (s.strikeout === 'on') parts.push('删除线');
  const numfmt = buildNumFmt(s);
  if (numfmt) parts.push(`格式 ${numfmt}`);
  if (s.fontColor) parts.push(`字色 ${s.fontColor}`);
  if (s.fillColor) parts.push(`底色 ${s.fillColor}`);
  if (s.alignH) parts.push({ left: '左对齐', center: '居中', right: '右对齐' }[s.alignH]);
  if (s.alignV) parts.push({ top: '顶对齐', center: '垂直居中', bottom: '底对齐' }[s.alignV]);
  if (s.wrap === 'on') parts.push('自动换行');
  return parts.join(' · ');
}

/**
 * 将写入单元格合并成尽量少的 format 操作（按行、连续列区间合并）。
 * @param {Array<{row:number,col:number,currentValue?:string}>} cells 1-based 坐标
 * @param {object} spec 样式配置
 * @param {{forceReplace?:boolean, snake?:boolean}} options
 * @returns {{ops:Array, cellCount:number}}
 */
function buildFormatOps(cells, spec, { forceReplace, snake = true } = {}) {
  const s = normalizeStyleSpec(spec);
  if (!hasStyleEffect(s)) return { ops: [], cellCount: 0 };
  const force = forceReplace !== undefined ? !!forceReplace : s.forceReplace;
  const targets = (cells || []).filter((c) => {
    if (!c || !(Number(c.row) >= 1) || !(Number(c.col) >= 1)) return false;
    return force || !String(c.currentValue == null ? '' : c.currentValue).trim();
  });
  if (!targets.length) return { ops: [], cellCount: 0 };

  const byRow = new Map();
  for (const c of targets) {
    const r = Number(c.row);
    const col = Number(c.col);
    if (!byRow.has(r)) byRow.set(r, []);
    byRow.get(r).push(col);
  }
  const xf = buildFormatXf(s, { snake });
  const ops = [];
  for (const row of [...byRow.keys()].sort((a, b) => a - b)) {
    const cols = [...new Set(byRow.get(row))].sort((a, b) => a - b);
    let start = cols[0];
    let prev = cols[0];
    const flush = (end) => {
      if (snake) {
        ops.push({
          op_type: 'cell_operation_type_format',
          row_from: row - 1,
          row_to: row - 1,
          col_from: start - 1,
          col_to: end - 1,
          xf,
        });
      } else {
        ops.push({
          opType: 'format',
          rowFrom: row - 1,
          rowTo: row - 1,
          colFrom: start - 1,
          colTo: end - 1,
          xf,
        });
      }
    };
    for (let i = 1; i < cols.length; i++) {
      if (cols[i] !== prev + 1) {
        flush(prev);
        start = cols[i];
      }
      prev = cols[i];
    }
    flush(prev);
  }
  // 垂直合并：相邻行且列区间完全相同的 op 合并为一个矩形区域
  const merged = [];
  for (const op of ops) {
    const last = merged[merged.length - 1];
    if (snake) {
      if (last && last.col_from === op.col_from && last.col_to === op.col_to && last.row_to + 1 === op.row_from) {
        last.row_to = op.row_to;
        continue;
      }
    } else if (last && last.colFrom === op.colFrom && last.colTo === op.colTo && last.rowTo + 1 === op.rowFrom) {
      last.rowTo = op.row_to;
      continue;
    }
    merged.push(op);
  }
  return { ops: merged, cellCount: targets.length };
}

module.exports = {
  FONT_PRESETS,
  DECIMAL_PRESETS,
  DEFAULT_STYLE_SPEC,
  normalizeStyleSpec,
  buildNumFmt,
  hexToArgbInt,
  buildFormatXf,
  hasStyleEffect,
  describeStyleSpec,
  buildFormatOps,
};
