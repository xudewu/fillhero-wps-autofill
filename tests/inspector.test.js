'use strict';

/**
 * 表格结构解析（解析向导）测试：
 * - 多行表头 / 星期子表头 / 合并单元格指标名填充
 * - 表格状态统计（空表 / 只有表头 / 部分已填 / 已有数据、公式格）
 * - 用户指定表头行 / 指标列后的重算
 * - 快照缓存：重复解析与切换表头/指标列不再联网
 * - 日期列筛选：被排除的日期列不写入、不自动补列
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ExcelJS = require('exceljs');

const { detectStructure, SheetInspector, buildGrid } = require('../src/main/sheetInspector');
const { Store } = require('../src/main/store');
const { WpsClient } = require('../src/main/wps');
const { FillService, generateTemplateFile } = require('../src/main/templateService');
const { MockOfficialBridge, makeScheme } = require('../scripts/bench-import');

function cell(row, col, text, rowTo, colTo) {
  return { row, col, rowTo: rowTo === undefined ? row : rowTo, colTo: colTo === undefined ? col : colTo, text, original: text };
}

/** 构造与「1月每日销售规划」同构的小表：标题行 + 日期表头 + 星期子表头 + 纵向合并的分组/指标名 */
function sampleCells({ withData = true, formula = false } = {}) {
  const cells = [
    cell(0, 0, '1月销售规划', 0, 4),
    cell(1, 1, '合计'),
    cell(1, 2, '1/1'),
    cell(1, 3, '1/2'),
    cell(1, 4, '1/3'),
    cell(2, 2, '五'),
    cell(2, 3, '六'),
    cell(2, 4, '日'),
    cell(3, 0, 'GMV', 4, 0),
    cell(3, 1, '目标-GMV'),
    cell(4, 1, '实际-GMV'),
  ];
  if (withData) {
    cells.push(cell(3, 2, '10'), cell(3, 3, '20'), cell(3, 4, '30'));
    cells.push(cell(4, 2, '1'), cell(4, 3, '2'));
  }
  if (formula) {
    cells.push({ row: 4, col: 4, rowTo: 4, colTo: 4, text: '3', original: '=SUM(C5:D5)' });
  }
  return cells;
}

function structureOf(cells, opts = {}) {
  const { grid, merged } = buildGrid(cells);
  return detectStructure({
    grid,
    merged,
    allCells: cells,
    rowCount: opts.rowCount || 6,
    colCount: opts.colCount || 6,
    lastRow: opts.lastRow === undefined ? 4 : opts.lastRow,
    lastCol: opts.lastCol === undefined ? 4 : opts.lastCol,
    headerRow: opts.headerRow,
    headerEndRow: opts.headerEndRow,
    labelCol: opts.labelCol,
  });
}

test('结构识别：多行表头（日期行 + 星期子表头）与合并单元格指标名', () => {
  const s = structureOf(sampleCells());
  assert.equal(s.headerRow, 2);
  assert.equal(s.headerEndRow, 3);
  assert.equal(s.labelCol, 2);
  assert.deepEqual(s.dateColumns.map((d) => d.header), ['1/1', '1/2', '1/3']);
  assert.deepEqual(s.dateColumns.map((d) => d.col), [3, 4, 5]);
  assert.deepEqual(s.rows, [
    { row: 4, label: '目标-GMV' },
    { row: 5, label: '实际-GMV' },
  ]);
  assert.equal(s.tableState.state, 'partial');
  assert.equal(s.tableState.filledCells, 5);
  assert.equal(s.tableState.totalCells, 6);
  assert.equal(s.tableState.mergedCount, 2);
  assert.equal(s.headerCells.find((c) => c.col === 3).kind, 'date');
  assert.equal(s.headerCells.find((c) => c.col === 3).subTexts[0], '五');
  assert.equal(s.headerCells.find((c) => c.col === 2).kind, 'text');
  assert.ok(s.headerCandidates.some((c) => c.row === 2 && c.dateCount === 3 && c.recommended));
  assert.ok(s.labelCandidates.some((c) => c.col === 2 && c.recommended));
  assert.deepEqual(s.warnings, []);
});

test('结构识别：表格状态区分「只有表头」与「已有数据」，并统计公式格', () => {
  const headerOnly = structureOf(sampleCells({ withData: false }));
  assert.equal(headerOnly.rows.length, 2);
  assert.equal(headerOnly.tableState.state, 'header_only');
  assert.equal(headerOnly.tableState.filledCells, 0);

  const withFormula = structureOf(sampleCells({ formula: true }));
  assert.equal(withFormula.tableState.formulaCount, 1);
  assert.equal(withFormula.tableState.filledCells, 6);
  assert.equal(withFormula.tableState.state, 'filled');
});

test('结构识别：用户改选表头行 / 指标列后重新计算（含合并单元格向下填充）', () => {
  const wrongHeader = structureOf(sampleCells(), { headerRow: 1 });
  assert.equal(wrongHeader.dateColumns.length, 0);
  assert.ok(wrongHeader.warnings.some((w) => w.includes('没有识别到日期列')));

  const mergedLabel = structureOf(sampleCells(), { labelCol: 1 });
  assert.deepEqual(mergedLabel.rows.map((r) => r.label), ['GMV', 'GMV']);
  assert.equal(mergedLabel.labelCol, 1);

  const singleRowHeader = structureOf(sampleCells(), { headerRow: 2, headerEndRow: 2 });
  assert.equal(singleRowHeader.headerEndRow, 2);
  // 表头只占第 2 行时，第 3 行（星期行）不会被当作数据行：指标列仍是 B，星期在 C/D/E
  assert.deepEqual(singleRowHeader.rows.map((r) => r.label), ['目标-GMV', '实际-GMV']);
});

test('SheetInspector：快照缓存让切换表头行/指标列不再重复联网', async () => {
  const cells = sampleCells();
  let rangeCalls = 0;
  const wps = {
    setLink() {},
    async resolveLink() {
      return { fileId: 'F1', driveId: 'D1' };
    },
    async getSheets() {
      return [{
        sheetId: 7, name: '1月每日销售规划', index: 0, hidden: false, empty: false, maxRow: 5, maxCol: 5,
        activeArea: { row_from: 0, row_to: 4, col_from: 0, col_to: 4 },
      }];
    },
    async getRange(fileId, sheetId, range) {
      rangeCalls++;
      return cells.filter((c) => c.row >= range.rowFrom && c.row <= range.rowTo && c.col >= range.colFrom && c.col <= range.colTo);
    },
  };
  const inspector = new SheetInspector();
  const first = await inspector.inspect(wps, { linkUrl: 'https://www.kdocs.cn/l/DEMO' });
  assert.equal(rangeCalls, 1);
  assert.equal(first.cached, false);
  assert.equal(first.structure.headerRow, 2);
  assert.equal(first.sheets[0].name, '1月每日销售规划');

  const second = await inspector.inspect(wps, { linkUrl: 'https://www.kdocs.cn/l/DEMO', headerRow: 2, labelCol: 1 });
  assert.equal(rangeCalls, 1, '同一工作表重算应命中快照缓存');
  assert.equal(second.cached, true);
  assert.equal(second.structure.labelCol, 1);
  assert.deepEqual(second.structure.rows.map((r) => r.label), ['GMV', 'GMV']);

  await inspector.inspect(wps, { linkUrl: 'https://www.kdocs.cn/l/DEMO', refresh: true });
  assert.equal(rangeCalls, 2, '显式刷新才重新读取在线表格');
});

test('日期列筛选：被排除的日期列不写入、不自动补列', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fh-datefilter-'));
  try {
    const store = new Store({ dir: path.join(tmp, 'ud') });
    store.data.schemes = [];
    const base = makeScheme(store, { rows: 4, cols: 10 });
    store.setLoginState(true);
    const bridge = new MockOfficialBridge({ rows: 4, cols: 10 });
    const wps = new WpsClient({ store, cliBridge: bridge });
    const service = new FillService({ wps, store });

    const tpl = path.join(tmp, 'tpl.xlsx');
    await generateTemplateFile({ scheme: base, startDate: '2026-12-23', endDate: '2026-12-24', filePath: tpl });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(tpl);
    const ws = wb.getWorksheet('填报数据');
    for (let r = 2; r <= ws.rowCount; r++) ws.getCell('C' + r).value = r * 1.5;
    const filled = path.join(tmp, 'filled.xlsx');
    await wb.xlsx.writeFile(filled);

    // 只保留 12月23日（C 列），排除 12月24日（D 列）
    const saved = store.saveScheme({
      ...base,
      headerEndRow: 1,
      dateColumns: base.dateColumns.filter((d) => d.header === '12月23日'),
    });
    const preview = await service.previewImport({ schemeId: saved.id, filePath: filled });
    assert.equal(preview.summary.excludedDateCount, 9);
    assert.equal(preview.summary.writeCount, 4);
    assert.equal(preview.summary.autoAddedColumnCount, 0);
    assert.deepEqual(preview.dateMappings.map((m) => `${m.date}:${m.status}`), ['2026-12-23:ok']);
    assert.ok(preview.cells.every((c) => c.date === '2026-12-23' && c.col === 3));
    assert.equal(preview.issues.length, 0);

    // 不筛选时两天都写入
    const all = store.saveScheme({ ...base, headerEndRow: 1 });
    const previewAll = await service.previewImport({ schemeId: all.id, filePath: filled });
    assert.equal(previewAll.summary.writeCount, 8);
    assert.equal(previewAll.summary.excludedDateCount, 0);
  } finally {
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch (_) {
      /* ignore */
    }
  }
});
