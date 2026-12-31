'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ExcelJS = require('exceljs');

const { Store } = require('../src/main/store');
const { WpsClient, WpsError, makeError } = require('../src/main/wps');
const { FillService, analyzeScheme, generateTemplateFile, parseTemplateFile } = require('../src/main/templateService');
const { buildExampleScheme } = require('../src/shared/seed');
const { hexToArgbInt } = require('../src/shared/styleSpec');

/** 模拟金山文档官方 kdocs-cli 工具接口（sheet.get_* / sheet.range_data_batch_update 等） */
class MockOfficialBridge {
  constructor() {
    this.grid = new Map();
    this.loggedIn = true;
    this.tokenInvalid = false;
    this.forceUpdateError = false;
    this.forceBatchError = false;
    this.formulaResultHook = null; // 测试用：模拟在线表格把公式存成计算结果
    this.updateRangeDataCalled = 0;
    this.batchUpdateCalled = 0;
    this.formatOps = [];
    this.forceFormatError = false;
    this.calls = [];
    this.setCell(1, 2, '12月22日');
    this.setCell(1, 3, '12月23日');
    this.setCell(1, 4, '12月24日');
    this.setCell(1, 5, '12月25日');
    for (let c = 6; c <= 11; c++) this.setCell(1, c, `12月${c + 20}日`);
    this.setCell(2, 1, '指标A消耗');
    this.setCell(3, 1, '指标A成交');
    this.setCell(4, 1, '指标B消耗');
    this.setCell(5, 1, '指标B成交');
    this.setCell(2, 3, '999'); // 用于验证覆盖提示
  }

  key(r, c) {
    return `${r}:${c}`;
  }

  setCell(r, c, v) {
    this.grid.set(this.key(r, c), String(v));
  }

  getCell(r, c) {
    return this.grid.get(this.key(r, c));
  }

  async getAuthStatus() {
    const ok = this.loggedIn && !this.tokenInvalid;
    return { loggedIn: ok, authenticated: ok, tokenValid: ok, keychainAvailable: true };
  }

  async callTool(tool, params) {
    this.calls.push({ tool, params });
    if (this.tokenInvalid) {
      throw makeError('auth', '金山文档登录状态已失效，请在「WPS 配置」重新点击「登录金山文档」完成授权。', { code: 400006 });
    }
    if (tool === 'drive.get_share_info') {
      if (params.link_id !== 'DEMOlink12345') throw makeError('notfound', '分享链接不存在。', { code: 404 });
      return { file_id: 'FILE1', drive_id: 'DRIVE1', status: 'open' };
    }
    if (params.file_id !== 'FILE1') throw makeError('notfound', '找不到在线表格。', { code: 404 });

    if (tool === 'sheet.get_sheets_info') {
      return {
        result: 'ok',
        detail: {
          sheetsInfo: [
            {
              sheetId: 1,
              sheetIdx: 0,
              sheetName: 'Sheet1',
              sheetType: 'et',
              isVisible: true,
              isEmpty: false,
              rowFrom: 0,
              rowTo: 4,
              colFrom: 0,
              colTo: 10,
              maxRow: 1048575,
              maxCol: 16383,
            },
          ],
        },
      };
    }
    if (tool === 'sheet.get_range_data') {
      assert.equal(params.worksheet_id, 1);
      const { rowFrom, rowTo, colFrom, colTo } = params.range;
      const rangeData = [];
      for (let r = rowFrom; r <= rowTo; r++) {
        for (let c = colFrom; c <= colTo; c++) {
          const v = this.getCell(r + 1, c + 1);
          if (v !== undefined && v !== '') {
            rangeData.push({ cellText: v, rowFrom: r, rowTo: r, colFrom: c, colTo: c });
          }
        }
      }
      return { result: 'ok', detail: { rangeData } };
    }
    if (tool === 'sheet.range_data_batch_update') {
      this.batchUpdateCalled++;
      if (this.forceBatchError) throw makeError('api', 'batch update unsupported', { code: 400100 });
      if (this.forceUpdateError) throw makeError('api', 'mock update failure');
      for (const op of params.range_data) {
        if (op.op_type === 'cell_operation_type_format') {
          if (this.forceFormatError) throw makeError('api', 'mock format failure');
          this.formatOps.push(op);
          continue;
        }
        assert.equal(op.op_type, 'cell_operation_type_formula');
        for (let r = op.row_from; r <= op.row_to; r++) {
          for (let c = op.col_from; c <= op.col_to; c++) {
            const stored = this.formulaResultHook ? (this.formulaResultHook(op.formula) ?? op.formula) : op.formula;
            this.setCell(r + 1, c + 1, stored);
          }
        }
      }
      return {};
    }
    if (tool === 'sheet.update_range_data') {
      this.updateRangeDataCalled++;
      if (this.forceUpdateError) throw makeError('api', 'mock update failure');
      for (const op of params.rangeData) {
        if (op.opType === 'format') {
          if (this.forceFormatError) throw makeError('api', 'mock format failure');
          this.formatOps.push(op);
          continue;
        }
        assert.equal(op.opType, 'formula');
        this.setCell(op.rowFrom + 1, op.colFrom + 1, op.formula);
      }
      return { detail: {}, result: 'ok' };
    }
    throw new Error(`unexpected tool: ${tool}`);
  }
}

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'fillhero-test-'));
}

let mock;
let tmp;
let store;
let wps;
let service;

test.before(() => {
  mock = new MockOfficialBridge();
  tmp = tempDir();
  store = new Store({ dir: path.join(tmp, 'userdata') });
  store.data.schemes = [];
  store.saveScheme({ ...buildExampleScheme(), linkUrl: 'https://www.kdocs.cn/l/DEMOlink12345', fileId: 'FILE1' });
  store.setLoginState(true);
  wps = new WpsClient({ store, cliBridge: mock });
  service = new FillService({ wps, store });
});

test('分享链接通过官方 get_share_info 解析为真实 file_id 并校验链接格式', async () => {
  const meta = await wps.resolveLink('https://www.kdocs.cn/l/DEMOlink12345');
  assert.equal(meta.fileId, 'FILE1');
  assert.equal(meta.driveId, 'DRIVE1');
  assert.equal(meta.linkId, 'DEMOlink12345');
  await assert.rejects(() => Promise.resolve(wps.resolveLink('not-a-link')), /分享 ID/);
  await assert.rejects(() => wps.resolveLink('https://www.kdocs.cn/l/UNKNOWN123'), /不存在|取消分享/);
});

test('未登录时给出明确的中文登录提示', async () => {
  const dir = tempDir();
  const s = new Store({ dir });
  const client = new WpsClient({
    store: s,
    cliBridge: { getAuthStatus: async () => ({ loggedIn: false, authenticated: false }) },
  });
  await assert.rejects(
    () => client.ensureAccessToken(),
    (err) => err.kind === 'auth' && /登录金山文档/.test(err.message)
  );
});

test('Token 失效（400006）时返回中文鉴权错误', async () => {
  mock.tokenInvalid = true;
  try {
    await assert.rejects(
      () => wps.getSheets('FILE1'),
      (err) => err.kind === 'auth' && /登录|授权/.test(err.message)
    );
  } finally {
    mock.tokenInvalid = false;
  }
});

test('analyzeScheme 能识别结构：10 个日期列 + 4 个指标行', async () => {
  const res = await analyzeScheme(wps, { linkUrl: 'https://www.kdocs.cn/l/DEMOlink12345' });
  assert.equal(res.fileId, 'FILE1');
  assert.equal(res.worksheetName, 'Sheet1');
  assert.equal(res.dateColumns.length, 10);
  assert.equal(res.dateColumns[0].header, '12月22日');
  assert.equal(res.dateColumns[9].col, 11);
  assert.deepEqual(
    res.rows.map((r) => `${r.row}:${r.label}`),
    ['2:指标A消耗', '3:指标A成交', '4:指标B消耗', '5:指标B成交']
  );
  assert.equal(res.warnings.length, 0);
  assert.ok(mock.calls.some((c) => c.tool === 'sheet.get_range_data' && c.params.response_mode === 'structured'));
});

test('模板生成 → 填写 → 解析 → 预览 → 写入 → 回读校验', async () => {
  const scheme = store.getScheme('seed-example');
  const tplPath = path.join(tmp, '填报表.xlsx');
  const gen = await generateTemplateFile({ scheme, startDate: '2026-12-23', endDate: '2026-12-24', filePath: tplPath });
  assert.equal(gen.totalRows, 8);
  assert.equal(gen.days, 2);
  assert.equal(gen.metrics, 4);
  assert.equal(fs.existsSync(tplPath), true);

  const parsed0 = await parseTemplateFile(tplPath, { defaultYear: 2026 });
  assert.equal(parsed0.issues.length, 0);
  assert.equal(parsed0.entries.length, 0);
  assert.equal(parsed0.skippedBlank, 8);
  assert.equal(parsed0.totalRows, 8);

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(tplPath);
  const ws = wb.getWorksheet('填报数据');
  ws.getCell('C2').value = 1234.5;
  ws.getCell('C3').value = 2000;
  ws.getCell('C5').value = 88.8;
  ws.getCell('C6').value = 100;
  ws.getCell('C7').value = 200;
  ws.getCell('C8').value = 300;
  ws.getCell('C9').value = 400;
  const filledPath = path.join(tmp, '填好的.xlsx');
  await wb.xlsx.writeFile(filledPath);

  const parsed1 = await parseTemplateFile(filledPath, { defaultYear: 2026 });
  assert.equal(parsed1.entries.length, 7);
  assert.equal(parsed1.skippedBlank, 1);
  assert.equal(parsed1.totalRows, 8);

  const preview = await service.previewImport({ schemeId: scheme.id, filePath: filledPath });
  assert.equal(preview.summary.writeCount, 7);
  assert.equal(preview.summary.blankCount, 1);
  assert.equal(preview.summary.errorCount, 0);
  assert.equal(preview.summary.overwriteCount, 1);
  assert.equal(preview.summary.sameCount, 0);
  assert.equal(preview.canWrite, true);
  assert.deepEqual(
    preview.dateMappings.map((d) => `${d.date}:${d.status}:${d.cols.map((c) => c.letter).join(',')}`),
    ['2026-12-23:ok:C', '2026-12-24:ok:D']
  );
  assert.equal(preview.cells[0].cellRef, 'C2');
  assert.equal(preview.cells[0].overwrite, true);
  assert.equal(preview.cells[0].currentValue, '999');
  assert.equal(preview.cells[1].overwrite, false);
  assert.equal(preview.labelWarnings.length, 0);
  assert.equal(preview.cells.some((c) => c.cellRef === 'C4'), false);

  const result = await service.executeImport({ previewId: preview.previewId });
  assert.equal(result.success, true);
  assert.equal(result.total, 7);
  assert.equal(result.written, 7);
  assert.equal(result.verified, 7);
  assert.equal(result.failedCount, 0);
  assert.equal(result.mismatchCount, 0);
  assert.equal(mock.getCell(2, 3), '1234.5');
  assert.equal(mock.getCell(3, 3), '2000');
  assert.equal(mock.getCell(4, 3), undefined);
  assert.equal(mock.getCell(5, 3), '88.8');
  assert.equal(mock.getCell(2, 4), '100');
  assert.equal(mock.getCell(5, 4), '400');
  assert.ok(mock.batchUpdateCalled > 0);
  assert.equal(service.previewCache.size, 0);
  const history = store.listHistory();
  assert.equal(history[0].type, 'write');
  assert.equal(history[0].status, 'success');
});

test('相同值不提示覆盖；新日期默认自动补列，关闭后阻止写入', async () => {
  const scheme = store.getScheme('seed-example');
  const filledPath = path.join(tmp, '填好的.xlsx');
  const preview = await service.previewImport({ schemeId: scheme.id, filePath: filledPath });
  assert.equal(preview.summary.overwriteCount, 0);
  assert.equal(preview.summary.sameCount, 7);
  assert.equal(preview.canWrite, true);

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(filledPath);
  const ws = wb.getWorksheet('填报数据');
  ws.getCell('A2').value = '2027-01-03';
  ws.getCell('A3').value = '2027-01-03';
  const newDatePath = path.join(tmp, '缺日期.xlsx');
  await wb.xlsx.writeFile(newDatePath);

  const added = await service.previewImport({ schemeId: scheme.id, filePath: newDatePath });
  assert.equal(added.canWrite, true);
  assert.equal(added.summary.errorCount, 0);
  assert.equal(added.summary.autoAddedColumnCount, 1);
  assert.equal(added.newColumns.length, 1);
  assert.equal(added.dateMappings.find((d) => d.date === '2027-01-03').status, 'ok');
  assert.equal(added.dateMappings.find((d) => d.date === '2027-01-03').autoCreated, true);

  // 关闭自动补列后，缺失日期仍然明确阻止写入
  store.saveScheme({ ...scheme, autoAddDateColumn: false });
  const bad = await service.previewImport({ schemeId: scheme.id, filePath: newDatePath });
  assert.equal(bad.canWrite, false);
  assert.equal(bad.summary.errorCount, 1);
  assert.equal(bad.dateMappings.find((d) => d.date === '2027-01-03').status, 'missing');
  assert.match(bad.issues[0].message, /找不到日期/);
  await assert.rejects(() => service.executeImport({ previewId: bad.previewId }), /预览中仍有错误/);
  store.saveScheme(scheme);
});

test('日期跨年时按模板完整日期匹配带年份的表头', async () => {
  const scheme = store.getScheme('seed-example');
  const tpl = path.join(tmp, '跨年.xlsx');
  await generateTemplateFile({ scheme, startDate: '2025-12-23', endDate: '2025-12-23', filePath: tpl });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(tpl);
  wb.getWorksheet('填报数据').getCell('C2').value = 66;
  const p = path.join(tmp, '跨年填好.xlsx');
  await wb.xlsx.writeFile(p);
  const preview = await service.previewImport({ schemeId: scheme.id, filePath: p });
  assert.equal(preview.summary.writeCount, 1);
  assert.equal(preview.cells[0].cellRef, 'C2');
  assert.equal(preview.cells[0].date, '2025-12-23');
});

test('首选 range_data_batch_update 不可用时自动回退 update_range_data', async () => {
  const ok = await wps.batchUpdate('FILE1', 1, [
    { op_type: 'cell_operation_type_formula', row_from: 10, row_to: 10, col_from: 2, col_to: 2, formula: '42' },
  ]);
  assert.equal(ok.written, 1);
  mock.forceBatchError = true;
  try {
    const res = await wps.batchUpdate('FILE1', 1, [
      { op_type: 'cell_operation_type_formula', row_from: 10, row_to: 10, col_from: 3, col_to: 3, formula: '77' },
    ]);
    assert.equal(res.written, 1);
    assert.equal(mock.getCell(11, 4), '77');
    assert.ok(mock.updateRangeDataCalled >= 1);
  } finally {
    mock.forceBatchError = false;
  }
});

test('写入接口失败时返回失败且不误报成功', async () => {
  const scheme = store.getScheme('seed-example');
  const tpl = path.join(tmp, '失败.xlsx');
  await generateTemplateFile({ scheme, startDate: '2026-12-23', endDate: '2026-12-23', filePath: tpl });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(tpl);
  wb.getWorksheet('填报数据').getCell('C2').value = 1;
  const p = path.join(tmp, '失败填好.xlsx');
  await wb.xlsx.writeFile(p);
  const preview = await service.previewImport({ schemeId: scheme.id, filePath: p });
  mock.forceUpdateError = true;
  const res = await service.executeImport({ previewId: preview.previewId });
  mock.forceUpdateError = false;
  assert.equal(res.success, false);
  assert.equal(res.written, 0);
  assert.equal(res.failedCount, 1);
  assert.equal(store.listHistory()[0].status, 'failed');
});

test('WpsError 类型契约保持兼容', () => {
  const e = makeError('auth', 'x');
  assert.ok(e instanceof WpsError);
});

test('v1.6.0：模板填 100、方案写 {v}/1.06 → 在线格写入公式 =100/1.06（保留公式而非结果）', async () => {
  const base = store.getScheme('seed-example');
  const scheme = store.saveScheme({
    ...base,
    rows: [
      { row: 2, label: '指标A消耗', aliases: ['A消耗'], type: 'number', enabled: true, writeFormula: '{v}÷1.06' },
      { row: 3, label: '指标A成交', aliases: ['A成交'], type: 'number', enabled: true, writeFormula: 'ROUND({v}*1.06,2)' },
    ],
  });
  const csv = path.join(tmp, 'v160-formula.csv');
  fs.writeFileSync(csv, '\uFEFF日期,指标,数值\n2026-12-24,A消耗,100\n2026-12-24,A成交,100\n', 'utf8');

  const preview = await service.previewImport({ schemeId: scheme.id, filePath: csv, sourceType: 'generic' });
  assert.equal(preview.canWrite, true);
  assert.equal(preview.summary.errorCount, 0);
  assert.equal(preview.summary.formulaCount, 2);
  const c2 = preview.cells.find((c) => c.cellRef === 'D2');
  const c3 = preview.cells.find((c) => c.cellRef === 'D3');
  assert.equal(c2.type, 'formula');
  assert.equal(c2.value, '=100/1.06');
  assert.equal(c3.value, '=ROUND(100*1.06,2)');
  assert.equal(c3.formulaPreviewValue, 106);

  const res = await service.executeImport({ previewId: preview.previewId });
  assert.equal(res.success, true);
  assert.equal(res.formulaCount, 2);
  assert.equal(mock.getCell(2, 4), '=100/1.06');
  assert.equal(mock.getCell(3, 4), '=ROUND(100*1.06,2)');
  assert.match(store.listHistory()[0].summary, /写入公式 2 格/);
  store.saveScheme(base);
});

test('v1.6.0：在线表格把公式回读为计算结果时仍正确通过校验，非法公式阻止写入', async () => {
  const base = store.getScheme('seed-example');
  const scheme = store.saveScheme({
    ...base,
    rows: [{ row: 2, label: '指标A消耗', aliases: ['A消耗'], type: 'number', enabled: true, writeFormula: '{v}/1.06' }],
  });
  const csv = path.join(tmp, 'v160-computed.csv');
  fs.writeFileSync(csv, '日期,指标,数值\n2026-12-25,A消耗,106\n', 'utf8');

  const preview = await service.previewImport({ schemeId: scheme.id, filePath: csv, sourceType: 'generic' });
  assert.equal(preview.canWrite, true);
  assert.equal(preview.cells[0].value, '=106/1.06');
  assert.equal(preview.cells[0].formulaPreviewValue, 100);

  mock.formulaResultHook = (f) => (f === '=106/1.06' ? '100' : null);
  try {
    const res = await service.executeImport({ previewId: preview.previewId });
    assert.equal(res.success, true);
    assert.equal(res.verified, 1);
    assert.equal(mock.getCell(2, 5), '100');
  } finally {
    mock.formulaResultHook = null;
  }

  // 非法写入公式：明确报错并阻止写入
  store.saveScheme({ ...scheme, rows: [{ ...scheme.rows[0], writeFormula: '{v}/1.06 + ;' }] });
  const bad = await service.previewImport({ schemeId: scheme.id, filePath: csv });
  assert.equal(bad.canWrite, false);
  assert.ok(bad.issues.some((i) => /写入公式无效/.test(i.message)));
  await assert.rejects(() => service.executeImport({ previewId: bad.previewId }), /预览中仍有错误/);
  store.saveScheme(base);
});

test('v1.5.0：通用 CSV 长表 + 别名 + 公式衍生 + 自动补日期列与执行写表头', async () => {
  const base = store.getScheme('seed-example');
  const scheme = store.saveScheme({
    ...base,
    rows: [
      { row: 2, label: '指标A消耗', aliases: ['A消耗'], type: 'number', enabled: true },
      { row: 3, label: '指标A成交', aliases: ['A成交'], type: 'number', enabled: true },
      { row: 6, label: 'A总合计', formula: 'SUM(R2, R3)', type: 'number', enabled: true },
    ],
  });
  const csv = path.join(tmp, 'v150-generic-long.csv');
  fs.writeFileSync(csv, '\uFEFF日期,指标,数值\n2027-02-01,A消耗,10\n2027-02-01,A成交,30\n', 'utf8');

  const preview = await service.previewImport({ schemeId: scheme.id, filePath: csv, sourceType: 'generic' });
  assert.equal(preview.layout, 'long');
  assert.equal(preview.canWrite, true);
  assert.equal(preview.summary.errorCount, 0);
  assert.equal(preview.summary.autoAddedColumnCount, 1);
  assert.equal(preview.summary.derivedCount, 1);
  assert.equal(preview.newColumns.length, 1);
  assert.equal(preview.newColumns[0].col, 12);
  assert.equal(preview.newColumns[0].header, '2月1日');
  assert.equal(preview.dateMappings[0].autoCreated, true);
  assert.equal(preview.cells.find((c) => c.cellRef === 'L2').value, 10);
  assert.equal(preview.cells.find((c) => c.cellRef === 'L3').value, 30);
  assert.equal(preview.cells.find((c) => c.cellRef === 'L6').value, 40);

  const res = await service.executeImport({ previewId: preview.previewId });
  assert.equal(res.success, true);
  assert.equal(res.written, 3);
  assert.equal(res.autoAddedColumnCount, 1);
  assert.equal(res.derivedCount, 1);
  assert.equal(mock.getCell(1, 12), '2月1日');
  assert.equal(mock.getCell(2, 12), '10');
  assert.equal(mock.getCell(3, 12), '30');
  assert.equal(mock.getCell(6, 12), '40');
  const hist = store.listHistory()[0];
  assert.equal(hist.status, 'success');
  assert.match(hist.summary, /自动补日期列 1 列/);
  assert.match(hist.summary, /公式衍生 1 格/);

  store.saveScheme(base);
});

test('v1.5.0：行号智能校正与只填空白格策略协同生效', async () => {
  const base = store.getScheme('seed-example');
  const scheme = store.saveScheme({
    ...base,
    rows: [
      { row: 9, label: '指标A消耗', aliases: ['A消耗'], type: 'number', enabled: true },
      { row: 8, label: '指标B消耗', aliases: ['B消耗'], type: 'number', enabled: true },
    ],
  });
  const csv = path.join(tmp, 'v150-correction.csv');
  fs.writeFileSync(csv, '日期,指标,数值\n2026-12-23,A消耗,11\n2026-12-23,B消耗,22\n', 'utf8');

  const preview = await service.previewImport({ schemeId: scheme.id, filePath: csv, writeMode: 'skipExisting' });
  assert.equal(preview.canWrite, true);
  assert.equal(preview.summary.rowCorrectionCount, 2);
  assert.equal(preview.summary.skipExistingCount, 1);
  assert.equal(preview.summary.writeCount, 1);
  const c2 = preview.cells.find((c) => c.cellRef === 'C2');
  const c4 = preview.cells.find((c) => c.cellRef === 'C4');
  assert.equal(c2.skippedExisting, true); // 在线 C2 已有 999，保护不覆盖
  assert.equal(c4.value, 22); // 行号从 8 自动校正到在线第 4 行

  const c2Before = mock.getCell(2, 3);
  const res = await service.executeImport({ previewId: preview.previewId });
  assert.equal(res.success, true);
  assert.equal(res.written, 1);
  assert.equal(res.rowCorrectionCount, 2);
  assert.equal(mock.getCell(2, 3), c2Before); // 已有值保持不变
  assert.equal(mock.getCell(4, 3), '22');

  store.saveScheme(base);
});

test('v1.7.0：强制样式与数字格式在预览和执行中生效', async () => {
  const base = store.getScheme('seed-example');
  const scheme = store.saveScheme({
    ...base,
    styleSpec: {
      enabled: true,
      forceReplace: true,
      fontName: '微软雅黑',
      fontSize: 11,
      bold: 'on',
      underline: 'on',
      fontColor: '#FF0000',
      fillColor: '#FFF2CC',
      decimals: 2,
      thousands: true,
      alignH: 'right',
      wrap: 'on',
    },
  });
  const csv = path.join(tmp, 'v170-style.csv');
  fs.writeFileSync(csv, '日期,指标,数值\n2026-12-24,指标A消耗,100\n2026-12-24,指标A成交,30\n', 'utf8');

  const preview = await service.previewImport({ schemeId: scheme.id, filePath: csv, sourceType: 'generic' });
  assert.equal(preview.canWrite, true);
  assert.equal(preview.summary.styleCount, 2);
  assert.equal(preview.style.enabled, true);
  assert.match(preview.style.summary, /微软雅黑/);
  assert.match(preview.style.summary, /#,##0\.00/);

  mock.formatOps.length = 0;
  const res = await service.executeImport({ previewId: preview.previewId });
  assert.equal(res.success, true);
  assert.equal(res.styleAppliedCount, 2);
  assert.equal(res.styleFailedCount, 0);
  assert.equal(mock.formatOps.length, 1); // 相邻两行列区间相同，已合并为一个矩形区域
  assert.equal(mock.formatOps[0].row_from, 1);
  assert.equal(mock.formatOps[0].row_to, 2);
  for (const op of mock.formatOps) {
    assert.equal(op.op_type, 'cell_operation_type_format');
    assert.equal(op.col_from, 3);
    assert.equal(op.col_to, 3);
    assert.equal(op.xf.font.name, '微软雅黑');
    assert.equal(op.xf.font.dy_height, 220);
    assert.equal(op.xf.font.bls, true);
    assert.equal(op.xf.font.uls, 1);
    assert.equal(op.xf.font.color.value, hexToArgbInt('#FF0000'));
    assert.equal(op.xf.numfmt, '#,##0.00');
    assert.equal(op.xf.fill.back.value, hexToArgbInt('#FFF2CC'));
    assert.equal(op.xf.alc_h, 3);
    assert.equal(op.xf.wrap, true);
  }
  assert.match(store.listHistory()[0].summary, /强制样式 2 格/);

  store.saveScheme(base);
});

test('v1.7.0：不勾选强制替换时仅空白格应用样式；样式失败不影响数据写入', async () => {
  const base = store.getScheme('seed-example');
  const scheme = store.saveScheme({
    ...base,
    styleSpec: { enabled: true, forceReplace: false, decimals: 1, bold: 'off' },
  });
  const csv = path.join(tmp, 'v170-style-blank.csv');
  fs.writeFileSync(csv, '日期,指标,数值\n2026-12-23,指标A消耗,111\n2026-12-26,指标A消耗,222\n', 'utf8');

  const preview = await service.previewImport({ schemeId: scheme.id, filePath: csv, sourceType: 'generic' });
  assert.equal(preview.canWrite, true);
  assert.equal(preview.summary.styleCount, 1); // C2 已有 999，仅 F2 空白格应用样式
  mock.formatOps.length = 0;
  const res = await service.executeImport({ previewId: preview.previewId });
  assert.equal(res.success, true);
  assert.equal(res.styleAppliedCount, 1);
  assert.equal(mock.formatOps.length, 1);
  assert.equal(mock.formatOps[0].row_from, 1);
  assert.equal(mock.formatOps[0].col_from, 5);
  assert.equal(mock.formatOps[0].xf.numfmt, '0.0');
  assert.equal(mock.formatOps[0].xf.font.bls, false);

  const scheme2 = store.saveScheme({
    ...base,
    styleSpec: { enabled: true, forceReplace: true, decimals: 2 },
  });
  const csv2 = path.join(tmp, 'v170-style-fail.csv');
  fs.writeFileSync(csv2, '日期,指标,数值\n2026-12-25,指标A消耗,333\n', 'utf8');
  const p2 = await service.previewImport({ schemeId: scheme2.id, filePath: csv2, sourceType: 'generic' });
  mock.forceFormatError = true;
  try {
    const r2 = await service.executeImport({ previewId: p2.previewId });
    assert.equal(r2.written, 1);
    assert.equal(r2.styleAppliedCount, 0);
    assert.equal(r2.styleFailedCount, 1);
    assert.equal(r2.status, 'partial');
    assert.equal(mock.getCell(2, 5), '333');
  } finally {
    mock.forceFormatError = false;
  }
  store.saveScheme(base);
});
