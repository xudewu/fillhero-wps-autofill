'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../src/shared/styleSpec');
const { WpsClient, makeError } = require('../src/main/wps');

test('normalizeStyleSpec 白名单与边界归一化', () => {
  const s = S.normalizeStyleSpec({
    enabled: true,
    forceReplace: false,
    fontName: ' 微软雅黑 ',
    fontSize: '11',
    bold: 'on',
    italic: 'yes',
    underline: 'off',
    strikeout: 'on',
    fontColor: '#f00',
    fillColor: 'FFF2CC',
    decimals: '2',
    thousands: 1,
    percent: false,
    customNumFmt: ' 0.000% ',
    alignH: 'right',
    alignV: 'middle',
    wrap: 'on',
    hack: 'ignored',
  });
  assert.equal(s.enabled, true);
  assert.equal(s.forceReplace, false);
  assert.equal(s.fontName, '微软雅黑');
  assert.equal(s.fontSize, 11);
  assert.equal(s.bold, 'on');
  assert.equal(s.italic, '');
  assert.equal(s.underline, 'off');
  assert.equal(s.strikeout, 'on');
  assert.equal(s.fontColor, '#FF0000');
  assert.equal(s.fillColor, '#FFF2CC');
  assert.equal(s.decimals, 2);
  assert.equal(s.thousands, true);
  assert.equal(s.customNumFmt, '0.000%');
  assert.equal(s.alignH, 'right');
  assert.equal(s.alignV, '');
  assert.equal(s.wrap, 'on');
  assert.equal(s.hack, undefined);
  assert.equal(S.normalizeStyleSpec(null).enabled, false);
});

test('buildNumFmt 与 buildFormatXf 生成官方 xf（下划线/驼峰双版本）', () => {
  assert.equal(S.buildNumFmt({ decimals: 2, thousands: true }), '#,##0.00');
  assert.equal(S.buildNumFmt({ decimals: 0, thousands: true }), '#,##0');
  assert.equal(S.buildNumFmt({ percent: true }), '0.00%');
  assert.equal(S.buildNumFmt({ customNumFmt: '¥#,##0.00', decimals: 4 }), '¥#,##0.00');
  assert.equal(S.buildNumFmt({ enabled: true }), '');

  const spec = S.normalizeStyleSpec({
    enabled: true, fontName: '微软雅黑', fontSize: 11, bold: 'on', italic: 'off',
    underline: 'on', strikeout: 'off', fontColor: '#FF0000', fillColor: '#FFFF00',
    decimals: 2, thousands: true, alignH: 'center', alignV: 'top', wrap: 'on',
  });
  const snake = S.buildFormatXf(spec);
  assert.equal(snake.font.name, '微软雅黑');
  assert.equal(snake.font.dy_height, 220); // 1pt=20Twip
  assert.equal(snake.font.bls, true);
  assert.equal(snake.font.italic, false);
  assert.equal(snake.font.uls, 1);
  assert.equal(snake.font.strikeout, false);
  assert.equal(snake.font.color.value, 4294901760); // 0xFFFF0000
  assert.equal(snake.font.color.type, 2);
  assert.equal(snake.numfmt, '#,##0.00');
  assert.equal(snake.fill.back.value, 4294967040); // 0xFFFFFF00
  assert.equal(snake.alc_h, 2);
  assert.equal(snake.alc_v, 0);
  assert.equal(snake.wrap, true);

  const camel = S.buildFormatXf(spec, { snake: false });
  assert.equal(camel.font.dyHeight, 220);
  assert.equal(camel.alcH, 2);
  assert.equal(camel.alcV, 0);
  assert.equal(camel.fill.back.value, 4294967040);
  assert.equal(S.hexToArgbInt('#FFFF00'), 4294967040);
  assert.match(S.describeStyleSpec(spec), /微软雅黑 · 11pt · 加粗/);
  assert.equal(S.hasStyleEffect(S.normalizeStyleSpec({ enabled: true })), false);
  assert.equal(S.hasStyleEffect(S.normalizeStyleSpec({ enabled: false, bold: 'on' })), false);
});

test('buildFormatOps 按行连续区间合并并尊重强制替换开关', () => {
  const spec = S.normalizeStyleSpec({ enabled: true, forceReplace: true, decimals: 2, bold: 'on' });
  const cells = [
    { row: 2, col: 3, currentValue: '999' },
    { row: 2, col: 4, currentValue: '' },
    { row: 2, col: 6, currentValue: '' },
    { row: 3, col: 3, currentValue: '' },
  ];
  const forced = S.buildFormatOps(cells, spec);
  assert.equal(forced.cellCount, 4);
  assert.equal(forced.ops.length, 3);
  assert.deepEqual(
    forced.ops.map((o) => [o.row_from, o.col_from, o.col_to]),
    [[1, 2, 3], [1, 5, 5], [2, 2, 2]]
  );
  assert.equal(forced.ops[0].op_type, 'cell_operation_type_format');
  assert.equal(forced.ops[0].xf.numfmt, '0.00');

  const onlyBlank = S.buildFormatOps(cells, spec, { forceReplace: false });
  assert.equal(onlyBlank.cellCount, 3);
  assert.deepEqual(
    onlyBlank.ops.map((o) => [o.row_from, o.col_from, o.col_to]),
    [[1, 3, 3], [1, 5, 5], [2, 2, 2]]
  );

  const camel = S.buildFormatOps([{ row: 2, col: 3 }], spec, { snake: false });
  assert.equal(camel.ops[0].opType, 'format');
  assert.equal(camel.ops[0].xf.font.bls, true);
});

test('WpsClient.batchFormat 首选 range_data_batch_update，失败回退 camelCase', async () => {
  const calls = [];
  let failOnce = true;
  const transport = async (tool, params) => {
    calls.push({ tool, params });
    if (tool === 'sheet.range_data_batch_update' && failOnce) {
      failOnce = false;
      throw makeError('api', 'unsupported op', { code: 400100 });
    }
    return {};
  };
  const client = new WpsClient({ transport });
  const spec = S.normalizeStyleSpec({ enabled: true, fontName: '等线', fontSize: 12, decimals: 2 });
  const { ops } = S.buildFormatOps([{ row: 2, col: 3 }], spec);
  const res = await client.batchFormat('FILE1', 1, ops);
  assert.equal(res.ok, true);
  assert.equal(res.formatted, 1);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].tool, 'sheet.range_data_batch_update');
  assert.equal(calls[0].params.range_data[0].op_type, 'cell_operation_type_format');
  assert.equal(calls[0].params.range_data[0].xf.font.dy_height, 240);
  assert.equal(calls[1].tool, 'sheet.update_range_data');
  assert.equal(calls[1].params.rangeData[0].opType, 'format');
  assert.equal(calls[1].params.rangeData[0].xf.font.dyHeight, 240);

  calls.length = 0;
  await client.batchFormat('FILE1', 1, ops);
  assert.equal(calls.length, 1);
});
