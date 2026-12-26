'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const W = require('../src/shared/writeFormula');
const { buildWritePlan, buildDateMap } = require('../src/shared/core');

const ctx = { rawValue: '100', value: 100, row: 2, col: 3, date: '2026-12-23', cellRef: 'C2' };

test('写入公式：{v} 代入模板数值并保留公式本身（÷、×、ROUND、中文占位符）', () => {
  const a = W.applyWriteFormula('{v}÷1.06', ctx);
  assert.equal(a.ok, true);
  assert.equal(a.formula, '=100/1.06');
  assert.ok(Math.abs(a.previewValue - 100 / 1.06) < 1e-9);
  assert.equal(a.usesValue, true);

  assert.equal(W.applyWriteFormula('{v}×1.06', ctx).formula, '=100*1.06');
  assert.equal(W.applyWriteFormula('ROUND({v}/1.06,2)', ctx).formula, '=ROUND(100/1.06,2)');
  assert.equal(W.applyWriteFormula('ROUND({v}/1.06,2)', ctx).previewValue, 94.34);
  assert.equal(W.applyWriteFormula('{值}*1.13', ctx).formula, '=100*1.13');
  assert.equal(W.applyWriteFormula('={v}/1.06', ctx).formula, '=100/1.06');
});

test('写入公式：支持直接写入引用其他单元格的公式与位置占位符', () => {
  assert.equal(W.applyWriteFormula('=C2/1.06', ctx).formula, '=C2/1.06');
  assert.equal(W.applyWriteFormula('=SUM(C2:C5)+{v}', ctx).formula, '=SUM(C2:C5)+100');
  assert.equal(W.applyWriteFormula('{v}+{col}{row}', ctx).formula, '=100+C2');
  assert.equal(W.applyWriteFormula('={ref}*0+{v}', ctx).formula, '=C2*0+100');
  assert.equal(W.applyWriteFormula('{v}+{date}', ctx).formula, '=100+2026-12-23');
});

test('写入公式：非法语法、未识别占位符、非数值输入都会明确报错', () => {
  assert.match(W.applyWriteFormula('{v}+;', ctx).error, /不支持的字符/);
  assert.match(W.applyWriteFormula('({v}/1.06', ctx).error, /括号不匹配/);
  assert.match(W.applyWriteFormula('{v}+{foo}', ctx).error, /未识别的占位符/);
  assert.match(W.applyWriteFormula('{v}/1.06', { ...ctx, rawValue: 'abc' }).error, /无法识别/);
  assert.equal(W.applyWriteFormula('', ctx).active, false);
});

test('本地求值：四则运算、函数、百分号；单元格引用返回 null', () => {
  assert.ok(Math.abs(W.evaluateLocal('=100/1.06') - 100 / 1.06) < 1e-9);
  assert.equal(W.evaluateLocal('=ROUND(100*1.06,2)'), 106);
  assert.equal(W.evaluateLocal('=ABS(50-100)'), 50);
  assert.equal(W.evaluateLocal('=6%'), 0.06);
  assert.equal(W.evaluateLocal('=C2/1.06'), null);
  assert.equal(W.evaluateLocal('=SUM(C2:C5)'), null);
});

test('回读校验：公式原文、计算结果、含单元格引用的非空结果均能正确判定', () => {
  assert.deepEqual(W.verifyFormulaWrite('=100/1.06', '=100/1.06'), { ok: true, mode: 'exact' });
  const computed = W.verifyFormulaWrite('=100/1.06', '94.3396226415094');
  assert.equal(computed.ok, true);
  assert.equal(computed.mode, 'computed');
  assert.equal(W.verifyFormulaWrite('=100/1.06', '999').ok, false);
  assert.equal(W.verifyFormulaWrite('=C2/1.06', '94.3396').mode, 'external');
  assert.equal(W.verifyFormulaWrite('=100/1.06', '').ok, false);
});

test('buildWritePlan：带 writeFormula 的行生成 type=formula 的公式格', () => {
  const dateMap = buildDateMap([{ col: 3, header: '12月23日', parsed: { year: 2026, month: 12, day: 23, key: '2026-12-23' } }]);
  const scheme = {
    rows: [
      { row: 2, label: '含税营收', type: 'number', enabled: true, writeFormula: '{v}/1.06' },
      { row: 3, label: '普通数值', type: 'number', enabled: true },
    ],
  };
  const entries = [
    { templateRow: 2, dateKey: '2026-12-23', dateText: '2026-12-23', label: '含税营收', rawValue: '100' },
    { templateRow: 3, dateKey: '2026-12-23', dateText: '2026-12-23', label: '普通数值', rawValue: '88' },
  ];
  const plan = buildWritePlan(entries, scheme, dateMap);
  assert.equal(plan.issues.length, 0);
  const f = plan.cells.find((c) => c.label === '含税营收');
  assert.equal(f.type, 'formula');
  assert.equal(f.value, '=100/1.06');
  assert.equal(f.displayValue, '=100/1.06');
  assert.equal(f.numericValue, 100);
  assert.ok(Math.abs(f.formulaPreviewValue - 100 / 1.06) < 1e-9);
  const n = plan.cells.find((c) => c.label === '普通数值');
  assert.equal(n.type, 'number');
  assert.equal(n.value, 88);
});
