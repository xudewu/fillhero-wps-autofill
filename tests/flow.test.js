'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ExcelJS = require('exceljs');

const { Store } = require('../src/main/store');
const { WpsClient } = require('../src/main/wps');
const { AuthManager } = require('../src/main/oauth');
const { FillService, analyzeScheme, generateTemplateFile, parseTemplateFile } = require('../src/main/templateService');
const { buildExampleScheme } = require('../src/shared/seed');

class MockWps {
  constructor() {
    this.grid = new Map();
    this.validAccess = 'access-1';
    this.validRefresh = 'refresh-ok';
    this.linkCalls = 0;
    this.batchCalls = [];
    this.tokenCalls = [];
    this.forceBatchError = null;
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
    const url = new URL(req.url, this.base);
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

    if (req.method === 'POST' && url.pathname === '/oauth2/token') {
      const form = new URLSearchParams(raw);
      const params = Object.fromEntries(form.entries());
      this.tokenCalls.push(params);
      if (params.grant_type === 'authorization_code') {
        if (params.code === 'good-code' && params.client_id === 'AK_TEST' && params.client_secret === 'SECRET_TEST') {
          return this.send(res, 200, {
            access_token: 'access-oauth',
            expires_in: 7200,
            refresh_token: 'refresh-oauth',
            refresh_expires_in: 31536000,
            token_type: 'bearer',
          });
        }
        return this.send(res, 400, { error: 'invalid_grant', error_description: 'bad code' });
      }
      if (params.grant_type === 'refresh_token') {
        if (params.refresh_token === this.validRefresh && params.client_secret === 'SECRET_TEST') {
          this.validAccess = 'access-refreshed';
          this.validRefresh = 'refresh-2';
          return this.send(res, 200, {
            access_token: 'access-refreshed',
            expires_in: 7200,
            refresh_token: 'refresh-2',
            refresh_expires_in: 30000000,
            token_type: 'bearer',
          });
        }
        return this.send(res, 400, { error: 'invalid_grant', error_description: 'refresh token expired' });
      }
      return this.send(res, 400, { error: 'unsupported_grant_type' });
    }

    const auth = req.headers.authorization || '';
    if (!auth.startsWith('Bearer ') || auth.slice(7) !== this.validAccess) {
      return this.send(res, 401, { code: 401000001, msg: 'access_token 无效或已过期' });
    }

    let m;
    if (req.method === 'GET' && (m = url.pathname.match(/^\/v7\/links\/([^/]+)\/meta$/))) {
      this.linkCalls++;
      return this.send(res, 200, { code: 0, msg: 'success', data: { file_id: 'FILE1', drive_id: 'DRIVE1', id: m[1] } });
    }
    if (req.method === 'GET' && (m = url.pathname.match(/^\/v7\/sheets\/([^/]+)\/worksheets$/))) {
      return this.send(res, 200, {
        code: 0,
        msg: 'success',
        data: {
          sheets: [
            {
              sheet_id: 1,
              name: 'Sheet1',
              index: 0,
              resource_type: 'et',
              hidden: false,
              empty: false,
              max_row: 5,
              max_col: 11,
              active_area: { row_from: 0, row_to: 4, col_from: 0, col_to: 10 },
            },
          ],
        },
      });
    }
    if (req.method === 'GET' && (m = url.pathname.match(/^\/v7\/sheets\/[^/]+\/worksheets\/(\d+)\/range_data$/))) {
      const rowFrom = Number(url.searchParams.get('row_from'));
      const rowTo = Number(url.searchParams.get('row_to'));
      const colFrom = Number(url.searchParams.get('col_from'));
      const colTo = Number(url.searchParams.get('col_to'));
      if ([rowFrom, rowTo, colFrom, colTo].some((n) => !Number.isFinite(n))) {
        return this.send(res, 400, { code: 400000002, msg: '参数缺失' });
      }
      if (rowFrom < 0 || colFrom < 0 || rowTo < rowFrom || colTo < colFrom || rowTo > 1048575 || colTo > 16383) {
        return this.send(res, 400, { code: 400000003, msg: '参数取值无效' });
      }
      const range = [];
      for (const [k, v] of this.grid.entries()) {
        const [r, c] = k.split(':').map(Number);
        if (r >= rowFrom + 1 && r <= rowTo + 1 && c >= colFrom + 1 && c <= colTo + 1) {
          range.push({
            cell_text: v,
            original_cell_value: v,
            row_from: r - 1,
            row_to: r - 1,
            col_from: c - 1,
            col_to: c - 1,
            is_cell_pic: false,
          });
        }
      }
      return this.send(res, 200, { code: 0, msg: 'success', data: { range_data: range } });
    }
    if (req.method === 'POST' && (m = url.pathname.match(/^\/v7\/sheets\/[^/]+\/worksheets\/(\d+)\/range_data\/batch_update$/))) {
      if (this.forceBatchError) return this.send(res, 500, { code: 500000004, msg: 'mock failure' });
      const items = (body && body.range_data) || [];
      if (!Array.isArray(items) || !items.length) return this.send(res, 400, { code: 400000002, msg: '缺少 range_data' });
      for (const it of items) {
        if (it.op_type !== 'cell_operation_type_formula') return this.send(res, 400, { code: 400000003, msg: 'bad op_type' });
        this.setCell(it.row_from + 1, it.col_from + 1, it.formula);
      }
      this.batchCalls.push(items);
      return this.send(res, 200, { code: 0, msg: 'success', data: {} });
    }
    return this.send(res, 404, { code: 404, msg: 'not found' });
  }
}

async function getFreePort() {
  const s = http.createServer();
  await new Promise((resolve) => s.listen(0, '127.0.0.1', resolve));
  const port = s.address().port;
  await new Promise((resolve) => s.close(resolve));
  return port;
}

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'fillhero-test-'));
}

let mock;
let tmp;
let store;
let wps;
let service;

test.before(async () => {
  mock = new MockWps();
  const base = await mock.start();
  process.env.WPS_API_BASE = base;
  tmp = tempDir();
  store = new Store({ dir: path.join(tmp, 'userdata') });
  // 测试不依赖预置方案（本机可能存在 seed.local.js），显式使用示例方案并补上 mock 表格信息
  store.data.schemes = [];
  store.saveScheme({ ...buildExampleScheme(), linkUrl: 'https://www.kdocs.cn/l/DEMOlink12345', fileId: 'FILE1', driveId: 'DRIVE1' });
  store.updateSettings({ appId: 'AK_TEST', appSecret: 'SECRET_TEST' });
  store.setAuthFromTokenResponse({ access_token: 'access-1', expires_in: 7200, refresh_token: 'refresh-ok', refresh_expires_in: 31536000 });
  wps = new WpsClient({ store });
  service = new FillService({ wps, store });
});

test.after(async () => {
  delete process.env.WPS_API_BASE;
  await mock.close();
});

test('analyzeScheme 能识别真实结构：10 个日期列 + 4 个指标行', async () => {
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
  assert.equal(parsed0.entries.length, 0); // 空白模板：数值未填，全部按空白跳过
  assert.equal(parsed0.skippedBlank, 8);
  assert.equal(parsed0.totalRows, 8);
  assert.equal(parsed0.skipped[0].date, '2026-12-23');
  assert.equal(parsed0.skipped[0].label, '指标A消耗');
  assert.equal(parsed0.skipped[7].date, '2026-12-24');
  assert.equal(parsed0.skipped[7].label, '指标B成交');

  // 模拟用户填写：2026-12-23 的指标B消耗（第 4 行数据）留空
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
  assert.equal(preview.summary.overwriteCount, 1); // C2 原来是 999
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
  // 12-23 的指标B消耗（C4）留空，不应出现在写入计划里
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

  // 把前两行日期改成在线表头没有的 2027-01-03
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
  // 模板 2025-12-23 不应匹配表头「12月23日」？无年份表头按 月-日 匹配，应可匹配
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

test('access_token 过期时自动使用 refresh_token 刷新', async () => {
  mock.validAccess = 'access-1';
  mock.validRefresh = 'refresh-ok';
  // 重新生成一份只填 1 格的模板，避免重复写入过多
  const scheme = store.getScheme('seed-example');
  const tpl = path.join(tmp, '刷新.xlsx');
  await generateTemplateFile({ scheme, startDate: '2026-12-23', endDate: '2026-12-23', filePath: tpl });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(tpl);
  wb.getWorksheet('填报数据').getCell('C2').value = 777;
  const p = path.join(tmp, '刷新填好.xlsx');
  await wb.xlsx.writeFile(p);

  // 构造一个即将过期、但 refresh_token 有效的授权
  store.data.auth.accessTokenEnc = 'b64:' + Buffer.from('access-expired', 'utf8').toString('base64');
  store.data.auth.expiresAt = Date.now() - 1000;
  store.data.auth.refreshTokenEnc = 'b64:' + Buffer.from('refresh-ok', 'utf8').toString('base64');
  store.save();
  mock.tokenCalls.length = 0;

  const preview = await service.previewImport({ schemeId: scheme.id, filePath: p });
  assert.equal(preview.canWrite, true);
  assert.equal(store.getAuthInternal().accessToken, 'access-refreshed');
  assert.equal(store.getAuthInternal().refreshToken, 'refresh-2');
  assert.equal(mock.tokenCalls[0].grant_type, 'refresh_token');
  assert.equal(mock.tokenCalls[0].refresh_token, 'refresh-ok');
  const res = await service.executeImport({ previewId: preview.previewId });
  assert.equal(res.success, true);
  assert.equal(mock.getCell(2, 3), '777');
});

test('OAuth 本地回调授权闭环', async () => {
  const dir = tempDir();
  const s = new Store({ dir });
  s.updateSettings({
    appId: 'AK_TEST',
    appSecret: 'SECRET_TEST',
    redirectUri: `http://127.0.0.1:${await getFreePort()}/callback`,
    scopes: 'kso.sheets.readwrite,kso.file_link.readwrite',
  });
  const client = new WpsClient({ store: s });
  let openedUrl = '';
  let opener;
  const opened = new Promise((resolve) => (opener = resolve));
  const manager = new AuthManager({
    store: s,
    wps: client,
    openExternal: async (url) => {
      openedUrl = url;
      opener(url);
    },
  });
  const startPromise = manager.start();
  const authUrl = await opened;
  const u = new URL(authUrl);
  assert.equal(u.origin + u.pathname, `${mock.base}/oauth2/auth`);
  assert.equal(u.searchParams.get('response_type'), 'code');
  assert.equal(u.searchParams.get('client_id'), 'AK_TEST');
  assert.equal(u.searchParams.get('scope'), 'kso.sheets.readwrite,kso.file_link.readwrite');
  const state = u.searchParams.get('state');
  assert.ok(state && state.length >= 16);

  // 模拟浏览器被重定向到本地回调地址
  const callback = `${s.getSettingsInternal().redirectUri}?code=good-code&state=${state}`;
  const cbRes = await fetch(callback);
  assert.equal(cbRes.status, 200);
  const html = await cbRes.text();
  assert.match(html, /WPS 授权成功/);
  const auth = await startPromise;
  assert.equal(auth.authorized, true);
  assert.equal(s.getAuthInternal().accessToken, 'access-oauth');
  assert.equal(s.getAuthInternal().refreshToken, 'refresh-oauth');
  assert.equal(mock.tokenCalls.some((c) => c.grant_type === 'authorization_code' && c.code === 'good-code'), true);
  // 授权成功后本地回调服务应关闭
  assert.equal(manager.pending, null);
});

test('OAuth 支持手动粘贴回调地址', async () => {
  const dir = tempDir();
  const s = new Store({ dir });
  s.updateSettings({ appId: 'AK_TEST', appSecret: 'SECRET_TEST', redirectUri: 'https://example.com/callback' });
  const client = new WpsClient({ store: s });
  let state = '';
  const manager = new AuthManager({
    store: s,
    wps: client,
    openExternal: async (url) => {
      state = new URL(url).searchParams.get('state');
    },
  });
  const p = manager.start();
  const auth = await manager.submitCallback(`https://example.com/callback?code=good-code&state=${state}`);
  assert.equal(auth.authorized, true);
  const resolved = await p;
  assert.equal(resolved.authorized, true);
  await assert.rejects(() => manager.submitCallback('https://example.com/callback?code=x&state=bad'), /没有等待|state/);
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
  mock.forceBatchError = true;
  const res = await service.executeImport({ previewId: preview.previewId });
  mock.forceBatchError = null;
  assert.equal(res.success, false);
  assert.equal(res.written, 0);
  assert.equal(res.failedCount, 1);
  assert.equal(store.listHistory()[0].status, 'failed');
});
