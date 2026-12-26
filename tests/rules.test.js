'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  resolveSchemeRows,
  evaluateFormula,
  parseGenericGrid,
  computeDerivedCells,
} = require('../src/shared/rules');

test('按指标名与别名智能定位在线行，行号变化自动校正', () => {
  const online = [
    { row: 1, label: '日期' },
    { row: 2, label: '营业收入(万元)' },
    { row: 3, label: '营业成本' },
    { row: 4, label: '毛利润' },
    { row: 5, label: '新增用户数' },
  ];
  const schemeRows = [
    { row: 2, label: '营收', aliases: '营业收入' },
    { row: 3, label: '营业成本' },
    { row: 4, label: '毛利润' },
    { row: 9, label: '新增用户', aliases: '新增用户数' },
  ];
  const res = resolveSchemeRows(schemeRows, online, { matchMode: 'label' });
  assert.equal(res.resolved.get(0).row, 2); // 别名「营业收入」去括号匹配「营业收入(万元)」
  assert.equal(res.resolved.get(0).matchedBy, 'clean');
  assert.equal(res.resolved.get(2).row, 4);
  assert.equal(res.resolved.get(3).row, 5); // 行号 9 -> 5，别名精确命中
  assert.equal(res.resolved.get(3).correction.from, 9);
  assert.equal(res.resolved.get(3).correction.to, 5);
  assert.equal(res.corrections.length, 1);

  // 固定行号模式不校正
  const fixed = resolveSchemeRows(schemeRows, online, { matchMode: 'row' });
  assert.equal(fixed.resolved.get(3).row, 9);
  assert.equal(fixed.corrections.length, 0);
});

test('安全公式计算：合计、差额、比率、环比、除零与非法语法', () => {
  const values = new Map([
    ['营业收入', 1200],
    ['营业成本', 800],
    ['R5', 50],
  ]);
  const prev = new Map([[4, 1000]]);
  assert.equal(evaluateFormula('SUM(营业收入, -营业成本)', { values }), 400);
  assert.equal(evaluateFormula('DIFF(营业收入, 营业成本)', { values }), 400);
  assert.ok(Math.abs(evaluateFormula('RATIO(营业成本, 营业收入)', { values }) - 2 / 3) < 1e-12);
  assert.equal(evaluateFormula('ROUND(DIFF(营业收入, 营业成本) / 营业收入 * 100, 2)', { values }), 33.33);
  assert.equal(evaluateFormula('PREV(4)', { values, prevValues: prev }), 1000);
  assert.equal(evaluateFormula('PREV_RATIO(1200, 4)', { values, prevValues: prev }), 0.2);
  assert.equal(evaluateFormula('DIFF(营业收入, 营业成本) / R5', { values }), 8);
  assert.equal(evaluateFormula('营业成本 / 0', { values }), null); // 除零安全
  assert.equal(evaluateFormula('SUM(未知指标, 营业收入)', { values }), 1200); // 缺失项忽略
  assert.throws(() => evaluateFormula('process.exit(1)', { values }), /公式/);
  assert.throws(() => evaluateFormula('EVAL(1)', { values }), /不支持的公式函数/);
  assert.throws(() => evaluateFormula('营业收入 + ;', { values }), /公式/);
});

test('任意数据源布局识别：长表、日期作列宽表、日期作行宽表', () => {
  const long = [
    ['日期', '指标', '数值'],
    ['2026-12-23', '营业收入', '1,200'],
    ['2026-12-23', '营业成本', '¥800'],
    ['2026-12-24', '营业收入', '1300'],
    ['2026-12-24', '营业成本', ''],
  ];
  const r1 = parseGenericGrid(long);
  assert.equal(r1.layout, 'long');
  assert.equal(r1.entries.length, 3);
  assert.equal(r1.skippedBlank, 1);
  assert.equal(r1.entries[0].dateKey, '2026-12-23');
  assert.equal(r1.entries[0].label, '营业收入');
  assert.equal(r1.entries[0].rawValue, '1,200');

  const wideCols = [
    ['指标', '12月23日', '2026-12-24'],
    ['营业收入', '1200', '1300'],
    ['营业成本', '800', '850'],
  ];
  const r2 = parseGenericGrid(wideCols, { defaultYear: 2026 });
  assert.equal(r2.layout, 'wide_date_cols');
  assert.equal(r2.detectedDateColumns.length, 2);
  assert.equal(r2.entries.length, 4);
  assert.ok(r2.entries.some((e) => e.dateKey === '2026-12-23' && e.label === '营业收入' && e.rawValue === '1200'));
  assert.ok(r2.entries.some((e) => e.dateKey === '2026-12-24' && e.label === '营业成本' && e.rawValue === '850'));

  const wideRows = [
    ['时间', '营业收入', '营业成本'],
    ['2026-12-23', '1200', '800'],
    ['2026-12-24', '1300', '850'],
  ];
  const r3 = parseGenericGrid(wideRows, { defaultYear: 2026 });
  assert.equal(r3.layout, 'wide_date_rows');
  assert.equal(r3.entries.length, 4);
  assert.ok(r3.entries.some((e) => e.dateKey === '2026-12-24' && e.label === '营业成本' && e.rawValue === '850'));

  const bad = parseGenericGrid([['甲', '乙'], ['1', '2']]);
  assert.equal(bad.layout, 'unknown');
  assert.ok(bad.issues.length > 0);
});

test('由写入计划自动计算衍生指标格', () => {
  const cells = [
    { date: '2026-12-23', row: 2, col: 3, letter: 'C', label: '营业收入', value: 1200, type: 'number' },
    { date: '2026-12-23', row: 3, col: 3, letter: 'C', label: '营业成本', value: 800, type: 'number' },
    { date: '2026-12-24', row: 2, col: 4, letter: 'D', label: '营业收入', value: 1300, type: 'number' },
    { date: '2026-12-24', row: 3, col: 4, letter: 'D', label: '营业成本', value: 900, type: 'number' },
  ];
  const schemeRows = [
    { row: 2, label: '营业收入' },
    { row: 3, label: '营业成本' },
    { row: 4, label: '毛利润', formula: 'DIFF(营业收入, 营业成本)' },
    { row: 5, label: '毛利率', formula: 'ROUND(RATIO(DIFF(营业收入, 营业成本), 营业收入) * 100, 2)' },
  ];
  const resolved = new Map([
    [0, { row: 2, label: '营业收入' }],
    [1, { row: 3, label: '营业成本' }],
    [2, { row: 4, label: '毛利润' }],
    [3, { row: 5, label: '毛利率' }],
  ]);
  const out = computeDerivedCells(cells, schemeRows, resolved);
  assert.equal(out.issues.length, 0);
  assert.equal(out.cells.length, 4);
  const d23 = out.cells.filter((c) => c.date === '2026-12-23');
  assert.equal(d23.find((c) => c.row === 4).value, 400);
  assert.equal(d23.find((c) => c.row === 4).cellRef, 'C4');
  assert.equal(d23.find((c) => c.row === 5).value, 33.33);
  assert.equal(out.cells.find((c) => c.date === '2026-12-24' && c.row === 4).value, 400);
});
