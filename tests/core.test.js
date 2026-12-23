'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseDateHeader,
  parseTemplateDate,
  parseNumber,
  parseLinkId,
  colLetter,
  colIndexFromLetters,
  buildDateMap,
  matchDateColumns,
  buildWritePlan,
  valuesEqual,
} = require('../src/shared/core');

test('parseDateHeader 识别常见表头格式', () => {
  assert.deepEqual(
    { ...parseDateHeader('12月22日'), raw: undefined },
    { year: null, month: 12, day: 22, key: '12-22', raw: undefined }
  );
  assert.equal(parseDateHeader('2026-12-23').key, '2026-12-23');
  assert.equal(parseDateHeader('2026/1/5').key, '2026-01-05');
  assert.equal(parseDateHeader('2026年3月8日').key, '2026-03-08');
  assert.equal(parseDateHeader('12/22').key, '12-22');
  assert.equal(parseDateHeader('12.22').key, '12-22');
  assert.equal(parseDateHeader('12月22日（周二）').key, '12-22');
  assert.equal(parseDateHeader('合计'), null);
  assert.equal(parseDateHeader('12.5%'), null);
  assert.equal(parseDateHeader('13月40日'), null);
});

test('parseTemplateDate 识别模板日期', () => {
  assert.equal(parseTemplateDate('2026-12-23').key, '2026-12-23');
  assert.equal(parseTemplateDate('2026/12/3').key, '2026-12-03');
  assert.equal(parseTemplateDate('2026年1月9日').key, '2026-01-09');
  assert.equal(parseTemplateDate('20261223').key, '2026-12-23');
  assert.equal(parseTemplateDate(20261223).key, '2026-12-23');
  assert.equal(parseTemplateDate('12月23日', 2026).key, '2026-12-23');
  assert.equal(parseTemplateDate('12/23', 2025).key, '2025-12-23');
  assert.equal(parseTemplateDate(new Date(2026, 11, 23)).key, '2026-12-23');
  assert.equal(parseTemplateDate(46379).key, '2026-12-23');
  assert.equal(parseTemplateDate(46380).key, '2026-12-24');
  assert.equal(parseTemplateDate('2026-02-30'), null);
  assert.equal(parseTemplateDate(''), null);
});

test('parseNumber 支持常见数值写法', () => {
  assert.equal(parseNumber(123.45), 123.45);
  assert.equal(parseNumber('1,234.5'), 1234.5);
  assert.equal(parseNumber('¥ 1,200'), 1200);
  assert.equal(parseNumber('12%'), 0.12);
  assert.equal(parseNumber('(50)'), -50);
  assert.equal(parseNumber('0'), 0);
  assert.equal(parseNumber('abc'), null);
  assert.equal(parseNumber(''), null);
  assert.equal(parseNumber('12元'), 12);
});

test('parseLinkId 与列号转换', () => {
  assert.equal(parseLinkId('https://www.kdocs.cn/l/DEMOlink12345'), 'DEMOlink12345');
  assert.equal(parseLinkId('https://www.kdocs.cn/l/DEMOlink12345?from=share#top'), 'DEMOlink12345');
  assert.equal(parseLinkId('随便填'), null);
  assert.equal(colLetter(1), 'A');
  assert.equal(colLetter(26), 'Z');
  assert.equal(colLetter(27), 'AA');
  assert.equal(colLetter(11), 'K');
  assert.equal(colIndexFromLetters('K'), 11);
  assert.equal(colIndexFromLetters('AA'), 27);
  assert.equal(colIndexFromLetters('ABCD'), null);
  assert.equal(colIndexFromLetters('1A'), null);
});

function sampleScheme() {
  return {
    rows: [
      { row: 2, label: '官旗消耗', type: 'number', enabled: true },
      { row: 3, label: '官旗成交', type: 'number', enabled: true },
      { row: 4, label: '专卖店消耗', type: 'number', enabled: false },
      { row: 5, label: '备注', type: 'text', enabled: true },
    ],
  };
}

test('buildWritePlan 按日期映射列并校验', () => {
  const dateColumns = [
    { col: 2, header: '12月22日' },
    { col: 3, header: '12月23日' },
    { col: 4, header: '2026-12-24' },
  ];
  const dm = buildDateMap(dateColumns);
  assert.equal(matchDateColumns('2026-12-23', dm).length, 1);
  assert.equal(matchDateColumns('2026-12-23', dm)[0].col, 3);
  assert.equal(matchDateColumns('2025-12-24', dm).length, 0); // 带年份的表头必须完全匹配
  assert.equal(matchDateColumns('2026-12-24', dm)[0].col, 4);

  const entries = [
    { templateRow: 2, dateKey: '2026-12-23', dateText: '2026-12-23', label: '官旗消耗', rawValue: '1,200.5' },
    { templateRow: 3, dateKey: '2026-12-23', dateText: '2026-12-23', label: '官旗成交', rawValue: 3000 },
    { templateRow: 4, dateKey: '2026-12-24', dateText: '2026-12-24', label: '备注', rawValue: '大促' },
  ];
  const plan = buildWritePlan(entries, sampleScheme(), dm);
  assert.equal(plan.issues.length, 0);
  assert.equal(plan.cells.length, 3);
  assert.equal(plan.cells[0].cellRef, 'C2');
  assert.equal(plan.cells[0].value, 1200.5);
  assert.equal(plan.cells[1].cellRef, 'C3');
  assert.equal(plan.cells[2].cellRef, 'D5');
  assert.equal(plan.cells[2].type, 'text');
});

test('buildWritePlan 报告缺失日期、未知指标、重复与非法数值', () => {
  const dm = buildDateMap([{ col: 2, header: '12月22日' }, { col: 3, header: '12月23日' }]);
  const entries = [
    { templateRow: 2, dateKey: '2026-12-23', dateText: '2026-12-23', label: '官旗消耗', rawValue: '100' },
    { templateRow: 3, dateKey: '2026-12-23', dateText: '2026-12-23', label: '官旗消耗', rawValue: '200' }, // 重复
    { templateRow: 4, dateKey: '2026-12-28', dateText: '2026-12-28', label: '官旗成交', rawValue: '50' }, // 缺日期
    { templateRow: 5, dateKey: '2026-12-23', dateText: '2026-12-23', label: '不存在的指标', rawValue: '1' }, // 未勾选/未知
    { templateRow: 6, dateKey: '2026-12-23', dateText: '2026-12-23', label: '官旗成交', rawValue: 'abc' }, // 非数值
    { templateRow: 7, dateKey: '2026-12-23', dateText: '2026-12-23', label: '专卖店消耗', rawValue: '9' }, // 方案未勾选
  ];
  const plan = buildWritePlan(entries, sampleScheme(), dm);
  assert.equal(plan.cells.length, 1);
  assert.equal(plan.cells[0].cellRef, 'C2');
  const types = plan.issues.map((i) => i.type).sort();
  assert.deepEqual(types, ['date_missing', 'duplicate', 'label_unknown', 'label_unknown', 'value_invalid'].sort());
  const dateMissing = plan.issues.find((i) => i.type === 'date_missing');
  assert.equal(dateMissing.date, '2026-12-28');
});

test('valuesEqual 数值比较容忍格式差异', () => {
  assert.equal(valuesEqual(1234.5, '1,234.50', 'number'), true);
  assert.equal(valuesEqual(1234.5, '1234.51', 'number'), false);
  assert.equal(valuesEqual('大促', ' 大促 ', 'text'), true);
  assert.equal(valuesEqual(0, '0', 'number'), true);
});
