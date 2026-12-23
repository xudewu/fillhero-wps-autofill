'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ExcelJS = require('exceljs');

const { Store } = require('../src/main/store');
const { WpsClient, DEFAULT_ENDPOINTS } = require('../src/main/wps');
const { FillService, analyzeScheme, generateTemplateFile, parseTemplateFile } = require('../src/main/templateService');
const { buildExampleScheme } = require('../src/shared/seed');

const TEST_COOKIE = 'wps_sid=test-session-abcdef; uid=12345678';

/** 模拟已登录会话下的金山文档网页端读写接口 */
class MockWebSession {
  constructor() {
    this.grid = new Map();
    this.invalidCookie = false;
    this.forceUpdateError = false;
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

  async start() {
    this.server = http.createServer((req, res) => this.handle(req, res));
    await new Promise((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.base = `http://127.0.0.1:${this.server.address().port}`;
    return this.base;
  }

  async close() {
    await new Promise((resolve) => this.server.close(resolve));
  }

  send(res, status, obj) {
    const body = JSON.stringify(obj);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(body);
  }

  async handle(req, res) {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    let body = null;
    if (raw) {
      try {
        body = JSON.parse(raw);
      } catch (_) {
        body = null;
      }
    }
    const url = new URL(req.url, this.base);
    this.calls.push({ method: req.method, path: url.pathname, cookie: req.headers.cookie || '' });

    if (!String(req.headers.cookie || '').includes('wps_sid=') || this.invalidCookie) {
      return this.send(res, 401, { error: 'login required' });
    }
    const m = url.pathname.match(/^\/api\/v3\/office\/file\/([^/]+)\/sheets(?:\/([^/]+)\/cells)?$/);
    if (!m) return this.send(res, 404, { error: 'not found' });
    const [, fileId, sheetId] = m;
    if (!fileId) return this.send(res, 404, { error: 'no file' });

    if (!sheetId) {
      return this.send(res, 200, {
        data: {
          sheets: [
            {
              sheetId: 1,
              name: 'Sheet1',
              index: 1,
              hidden: false,
              empty: false,
              maxRow: 5,
              maxCol: 11,
              activeArea: { row_from: 0, row_to: 4, col_from: 0, col_to: 10 },
            },
          ],
        },
      });
    }

    if (Array.isArray(body && body.cells)) {
      if (this.forceUpdateError) return this.send(res, 500, { error: 'mock update failure' });
      const items = body.cells;
      for (const it of items) this.setCell(Number(it.row) + 1, Number(it.col) + 1, it.value);
      return this.send(res, 200, { ok: true, written: items.length });
    }

    const rFrom = Number(body && body.rowFrom !== undefined ? body.rowFrom : 0);
    const rTo = Number(body && body.rowTo !== undefined ? body.rowTo : rFrom);
    const cFrom = Number(body && body.colFrom !== undefined ? body.colFrom : 0);
    const cTo = Number(body && body.colTo !== undefined ? body.colTo : cFrom);
    const cells = [];
    for (let r = rFrom; r <= rTo; r++) {
      for (let c = cFrom; c <= cTo; c++) {
        const v = this.getCell(r + 1, c + 1);
        if (v !== undefined && v !== '') {
          cells.push({ row: r, col: c, text: v, original: v });
        }
      }
    }
    return this.send(res, 200, { data: { cells } });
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
let loggedIn = true;

const sessionProvider = {
  isLoggedIn: async () => loggedIn,
  getCookieHeader: async () => TEST_COOKIE,
};

test.before(async () => {
  loggedIn = true;
  mock = new MockWebSession();
  const base = await mock.start();
  process.env.WPS_API_BASE = base;
  tmp = tempDir();
  store = new Store({ dir: path.join(tmp, 'userdata') });
  store.data.schemes = [];
  store.saveScheme({ ...buildExampleScheme(), linkUrl: 'https://www.kdocs.cn/l/DEMOlink12345', fileId: 'FILE1' });
  store.setLoginState(true);
  wps = new WpsClient({ store, sessionProvider });
  service = new FillService({ wps, store });
});

test.after(async () => {
  delete process.env.WPS_API_BASE;
  await mock.close();
});

test('默认网页接口候选包含工作表、读取与写入', () => {
  assert.ok(DEFAULT_ENDPOINTS.sheets.some((p) => p.includes('/sheets')));
  assert.ok(DEFAULT_ENDPOINTS.range.some((p) => p.includes('/cells')));
  assert.ok(DEFAULT_ENDPOINTS.update.some((p) => p.includes('/cells')));
});

test('未登录时给出明确的中文登录提示', async () => {
  const dir = tempDir();
  const s = new Store({ dir });
  const client = new WpsClient({
    store: s,
    sessionProvider: { isLoggedIn: async () => false, getCookieHeader: async () => '' },
  });
  await assert.rejects(
    () => client.ensureAccessToken(),
    (err) => err.kind === 'auth' && /登录金山文档/.test(err.message)
  );
});

test('会话失效（401）时返回中文鉴权错误', async () => {
  mock.invalidCookie = true;
  try {
    await assert.rejects(
      () => wps.getSheets('FILE1'),
      (err) => err.kind === 'auth' && /登录状态已失效/.test(err.message)
    );
  } finally {
    mock.invalidCookie = false;
  }
});

test('analyzeScheme 能识别结构：10 个日期列 + 4 个指标行', async () => {
  const res = await analyzeScheme(wps, { linkUrl: 'https://www.kdocs.cn/l/DEMOlink12345' });
  assert.equal(res.worksheetName, 'Sheet1');
  assert.equal(res.dateColumns.length, 10);
  assert.equal(res.dateColumns[0].header, '12月22日');
  assert.equal(res.dateColumns[9].col, 11);
  assert.deepEqual(
    res.rows.map((r) => `${r.row}:${r.label}`),
    ['2:指标A消耗', '3:指标A成交', '4:指标B消耗', '5:指标B成交']
  );
  assert.equal(res.warnings.length, 0);
  assert.ok(mock.calls.some((c) => String(c.cookie).includes('wps_sid=')));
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
  assert.equal(service.previewCache.size, 0);
  const history = store.listHistory();
  assert.equal(history[0].type, 'write');
  assert.equal(history[0].status, 'success');
});

test('相同值不提示覆盖；缺失日期会阻止写入', async () => {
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
  const badPath = path.join(tmp, '缺日期.xlsx');
  await wb.xlsx.writeFile(badPath);

  const bad = await service.previewImport({ schemeId: scheme.id, filePath: badPath });
  assert.equal(bad.canWrite, false);
  assert.equal(bad.summary.errorCount, 1);
  assert.equal(bad.dateMappings.find((d) => d.date === '2027-01-03').status, 'missing');
  assert.match(bad.issues[0].message, /找不到日期/);
  await assert.rejects(() => service.executeImport({ previewId: bad.previewId }), /预览中仍有错误/);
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

test('写入接口 5xx 时返回失败且不误报成功', async () => {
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
