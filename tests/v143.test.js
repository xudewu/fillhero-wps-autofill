'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const ExcelJS = require('exceljs');

const { Store } = require('../src/main/store');
const { WpsClient, makeError } = require('../src/main/wps');
const { FillService, generateTemplateFile, TEMPLATE_SHEET } = require('../src/main/templateService');
const { KdocsCliBridge, loadCliSpec, DEFAULT_CLI_SPEC, extractExeFromZip } = require('../src/main/kdocsCli');
const { FolderWatchService, matchSchemeForTemplate, ARCHIVE_OK_DIR, ARCHIVE_FAIL_DIR } = require('../src/main/folderWatcher');
const { UpdateManager, latestReleaseUrl } = require('../src/main/updater');
const { buildExampleScheme } = require('../src/shared/seed');

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'fillhero-v143-'));
}
function rmDir(d) {
  try {
    fs.rmSync(d, { recursive: true, force: true });
  } catch (_) {
    /* ignore */
  }
}
function sha256(b) {
  return crypto.createHash('sha256').update(b).digest('hex');
}

function buildSingleFileZip(name, raw) {
  const nameBuf = Buffer.from(name, 'utf8');
  const comp = zlib.deflateRawSync(raw);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(comp.length, 18);
  local.writeUInt32LE(raw.length, 22);
  local.writeUInt16LE(nameBuf.length, 26);
  const localFull = Buffer.concat([local, nameBuf, comp]);

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(comp.length, 20);
  central.writeUInt32LE(raw.length, 24);
  central.writeUInt16LE(nameBuf.length, 28);
  central.writeUInt32LE(0, 42);
  const centralFull = Buffer.concat([central, nameBuf]);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(centralFull.length, 12);
  eocd.writeUInt32LE(localFull.length, 16);
  return Buffer.concat([localFull, centralFull, eocd]);
}

/** 与官方接口契约一致的模拟桥接（每个测试独立实例，互不污染） */
class MockBridge {
  constructor() {
    this.grid = new Map();
    this.loggedIn = true;
    this.setCell(1, 2, '12月22日');
    this.setCell(1, 3, '12月23日');
    this.setCell(1, 4, '12月24日');
    this.setCell(2, 1, '指标A消耗');
    this.setCell(3, 1, '指标A成交');
    this.setCell(4, 1, '指标B消耗');
    this.setCell(5, 1, '指标B成交');
    this.setCell(2, 3, '555'); // C2 已有在线值 555
  }
  setCell(r, c, v) {
    this.grid.set(`${r}:${c}`, String(v));
  }
  async getAuthStatus() {
    return { loggedIn: this.loggedIn, authenticated: this.loggedIn, tokenValid: this.loggedIn };
  }
  async callTool(tool, params) {
    if (tool === 'drive.get_share_info') return { file_id: 'FILE1', drive_id: 'DRIVE1' };
    if (tool === 'sheet.get_sheets_info') {
      return {
        detail: {
          sheetsInfo: [{ sheetId: 1, sheetIdx: 0, sheetName: 'Sheet1', isVisible: true, isEmpty: false, rowFrom: 0, rowTo: 4, colFrom: 0, colTo: 3, maxRow: 1048575, maxCol: 16383 }],
        },
      };
    }
    if (tool === 'sheet.get_range_data') {
      const { rowFrom, rowTo, colFrom, colTo } = params.range;
      const rangeData = [];
      for (let r = rowFrom; r <= rowTo; r++) {
        for (let c = colFrom; c <= colTo; c++) {
          const v = this.grid.get(`${r + 1}:${c + 1}`);
          if (v !== undefined && v !== '') rangeData.push({ cellText: v, rowFrom: r, rowTo: r, colFrom: c, colTo: c });
        }
      }
      return { result: 'ok', detail: { rangeData } };
    }
    if (tool === 'sheet.range_data_batch_update') {
      for (const op of params.range_data) {
        for (let r = op.row_from; r <= op.row_to; r++) {
          for (let c = op.col_from; c <= op.col_to; c++) this.setCell(r + 1, c + 1, op.formula);
        }
      }
      return {};
    }
    throw new Error('unexpected tool ' + tool);
  }
}

async function makeCtx() {
  const dir = tempDir();
  const store = new Store({ dir: path.join(dir, 'userdata') });
  store.data.schemes = [];
  const scheme = store.saveScheme({ ...buildExampleScheme(), linkUrl: 'https://www.kdocs.cn/l/DEMOlink12345', fileId: 'FILE1' });
  store.setLoginState(true);
  const bridge = new MockBridge();
  const wps = new WpsClient({ store, cliBridge: bridge });
  const service = new FillService({ wps, store });
  return { dir, store, scheme, bridge, wps, service };
}

async function makeFilledTemplate(dir, scheme, rowsValues, fileName = null) {
  const fp = path.join(dir, fileName || `填报表_${scheme.name}_2026-12-23.xlsx`);
  await generateTemplateFile({ scheme, startDate: '2026-12-23', endDate: '2026-12-23', filePath: fp });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(fp);
  const ws = wb.getWorksheet(TEMPLATE_SHEET);
  // rowsValues: [{ labelIncludes, value }]
  for (let r = 2; r <= ws.rowCount; r++) {
    const label = String(ws.getCell(`B${r}`).value || '');
    for (const item of rowsValues) {
      if (label.includes(item.labelIncludes)) ws.getCell(`C${r}`).value = item.value;
    }
  }
  await wb.xlsx.writeFile(fp);
  return fp;
}

/* ============================================================
 * 1. 只填空白格（skipExisting）
 * ============================================================ */

test('只填空白格：预览跳过在线已有值、overwriteCount 为 0，写入只动空白格且不覆盖原值', async () => {
  const ctx = await makeCtx();
  try {
    const fp = await makeFilledTemplate(ctx.dir, ctx.scheme, [
      { labelIncludes: '指标A消耗', value: 111 }, // 对应 C2（在线已是 555）
      { labelIncludes: '指标A成交', value: 222 }, // 对应 C3（在线空白）
    ]);
    const p = await ctx.service.previewImport({ schemeId: ctx.scheme.id, filePath: fp, skipExisting: true });
    assert.equal(p.summary.writeCount, 1);
    assert.equal(p.summary.skipExistingCount, 1);
    assert.equal(p.summary.overwriteCount, 0);
    assert.equal(p.canWrite, true);

    const res = await ctx.service.executeImport({ previewId: p.previewId });
    assert.equal(res.success, true);
    assert.equal(res.written, 1);
    assert.equal(ctx.bridge.grid.get('2:3'), '555', '在线已有值 555 绝不能被覆盖！');
    assert.equal(ctx.bridge.grid.get('3:3'), '222', '空白格应正常填入 222');
  } finally {
    rmDir(ctx.dir);
  }
});

test('只填空白格：当所有目标格在线已有值时 canWrite=false、给出友好提示且不允许空写', async () => {
  const ctx = await makeCtx();
  try {
    const fp = await makeFilledTemplate(ctx.dir, ctx.scheme, [
      { labelIncludes: '指标A消耗', value: 777 }, // 只填 C2，在线已是 555
    ], 'single-skip.xlsx');
    const p = await ctx.service.previewImport({ schemeId: ctx.scheme.id, filePath: fp, skipExisting: true });
    assert.equal(p.canWrite, false);
    assert.equal(p.cannotReason, 'all_skipped');
    assert.equal(p.summary.writeCount, 0);
    assert.equal(p.summary.skipExistingCount, 1);
    await assert.rejects(() => ctx.service.executeImport({ previewId: p.previewId }), /只填空白格|无需写入|没有需要写入/);
    assert.equal(ctx.bridge.grid.get('2:3'), '555');
  } finally {
    rmDir(ctx.dir);
  }
});

/* ============================================================
 * 2. kdocs-cli 版本配置覆盖 + 下载进度 + 失败重试
 * ============================================================ */

test('kdocs-cli 外部配置：无配置用默认，合法配置覆盖生效，缺哈希/非 https 拒绝并回退默认', () => {
  const dir = tempDir();
  try {
    const def = loadCliSpec(dir);
    assert.equal(def.source, 'default');
    assert.equal(def.spec.version, DEFAULT_CLI_SPEC.version);

    const cfgFile = path.join(dir, 'kdocs-cli-config.json');
    const zipSha = 'a'.repeat(64);
    const exeSha = 'b'.repeat(64);
    fs.writeFileSync(cfgFile, JSON.stringify({
      version: '2.11.0',
      zipUrl: `https://wpsai.wpscdn.cn/skillhub/pro/v2.11.0/releases/kdocs-cli-2.11.0-windows-amd64.zip`,
      zipSha256: zipSha.toUpperCase(),
      exeSha256: exeSha,
    }));
    const ok = loadCliSpec(dir);
    assert.equal(ok.source, 'override');
    assert.equal(ok.spec.version, '2.11.0');
    assert.equal(ok.spec.zipSha256, zipSha);
    assert.equal(ok.warning, '');

    // 缺哈希 -> 拒绝覆盖
    fs.writeFileSync(cfgFile, JSON.stringify({ version: '2.11.0', zipUrl: 'https://example.com/a.zip' }));
    const bad1 = loadCliSpec(dir);
    assert.equal(bad1.source, 'default');
    assert.equal(bad1.spec.version, DEFAULT_CLI_SPEC.version);
    assert.match(bad1.warning, /SHA256|sha256|回退/);

    // 非 https -> 拒绝覆盖
    fs.writeFileSync(cfgFile, JSON.stringify({ version: '2.11.0', zipUrl: 'http://example.com/a.zip', zipSha256: zipSha, exeSha256: exeSha }));
    const bad2 = loadCliSpec(dir);
    assert.equal(bad2.source, 'default');
    assert.ok(bad2.warning.length > 0);
  } finally {
    rmDir(dir);
  }
});

test('官方组件下载：流式进度回调、SHA256 校验、版本化文件落盘；首次网络失败留错误状态、retryDownload 后成功', async () => {
  const dir = tempDir();
  try {
    const exeContent = Buffer.from('MZ fake official binary content for progress test', 'utf8');
    const zipBuf = buildSingleFileZip('kdocs-cli.exe', exeContent);
    assert.equal(extractExeFromZip(zipBuf).toString(), exeContent.toString());
    const spec = {
      version: '2.10.4',
      zipUrl: 'https://wpsai.wpscdn.cn/test/kdocs-cli.zip',
      zipSha256: sha256(zipBuf),
      exeSha256: sha256(exeContent),
    };

    let failNext = true;
    const progressEvents = [];
    const fakeFetch = async (_url, _opts) => {
      if (failNext) throw new Error('mock network ECONNRESET');
      const half = Math.floor(zipBuf.length / 2);
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(zipBuf.subarray(0, half));
          controller.enqueue(zipBuf.subarray(half));
          controller.close();
        },
      });
      return {
        ok: true,
        status: 200,
        headers: { get: (k) => (k.toLowerCase() === 'content-length' ? String(zipBuf.length) : null) },
        body: stream,
      };
    };

    const bridge = new KdocsCliBridge({ userDataDir: dir, fetchImpl: fakeFetch, cliSpecConfig: spec });
    bridge.setCliListener((st) => progressEvents.push(st));

    await assert.rejects(() => bridge.ensureBinary(), /网络连接失败/);
    assert.equal(bridge.getCliStatus().installed, false);
    assert.ok(bridge.getCliStatus().error.length > 0, '失败后状态中应保留错误信息供界面展示');
    assert.equal(fs.existsSync(path.join(dir, 'bin', 'kdocs-cli-2.10.4.exe')), false, '失败时绝不能残留损坏的 exe');

    failNext = false;
    const retry = await bridge.retryDownload();
    assert.equal(retry.ok, true);
    assert.equal(bridge.getCliStatus().installed, true);
    assert.equal(bridge.getCliStatus().downloading, false);
    assert.equal(bridge.getCliStatus().error, '');
    assert.ok(fs.existsSync(path.join(dir, 'bin', 'kdocs-cli-2.10.4.exe')), '应按版本号写入 bin/kdocs-cli-2.10.4.exe');
    assert.ok(progressEvents.some((e) => e.downloading && e.percent >= 0), '应推送下载中进度事件');
    assert.ok(progressEvents.some((e) => !e.downloading && e.percent === 100), '应推送完成事件');
  } finally {
    rmDir(dir);
  }
});

/* ============================================================
 * 3. 更新失败弱网兜底状态字段
 * ============================================================ */

test('UpdateManager 状态包含 latestReleaseUrl 直达最新发布页', () => {
  const app = { getVersion: () => '1.4.2', isPackaged: true };
  const um = new UpdateManager({ app, store: { getSettingsInternal: () => ({ autoCheckUpdates: true }) }, autoUpdater: null });
  const st = um.getState();
  assert.equal(st.latestReleaseUrl, latestReleaseUrl());
  assert.equal(st.latestReleaseUrl, 'https://github.com/xudewu/fillhero-wps-autofill/releases/latest');
});

/* ============================================================
 * 4. 文件夹自动导入（识别、写入归档、异常原因文件、锁文件跳过、未登录暂停）
 * ============================================================ */

test('matchSchemeForTemplate 优先按模板内嵌链接识别方案，其次按文件名前缀', async () => {
  const dir = tempDir();
  try {
    const scheme = { ...buildExampleScheme(), id: 's1', linkUrl: 'https://www.kdocs.cn/l/DEMOlink12345' };
    const fp = await makeFilledTemplate(dir, scheme, [{ labelIncludes: '指标A消耗', value: 10 }]);
    const m1 = await matchSchemeForTemplate(fp, [scheme]);
    assert.equal(m1.scheme.id, 's1');
    assert.equal(m1.reason, 'meta_link');

    const renamed = path.join(dir, `填报表_${scheme.name}_2026-12-23_副本.xlsx`);
    fs.copyFileSync(fp, renamed);
    // 覆盖说明页链接为空，验证文件名兜底
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(renamed);
    wb.getWorksheet('填写说明').getCell('B4').value = '';
    wb.getWorksheet('填写说明').getCell('B3').value = '';
    await wb.xlsx.writeFile(renamed);
    const m2 = await matchSchemeForTemplate(renamed, [scheme]);
    assert.equal(m2.scheme.id, 's1');
    assert.equal(m2.reason, 'filename');
  } finally {
    rmDir(dir);
  }
});

test('文件夹自动导入全流程：成功归档、校验错误移入需处理并附原因txt、忽略~$锁文件、未登录原样保留', async () => {
  const ctx = await makeCtx();
  const watchDir = path.join(ctx.dir, 'watch');
  fs.mkdirSync(watchDir, { recursive: true });
  let loggedIn = false;
  try {
    const watcher = new FolderWatchService({
      store: ctx.store,
      fillService: ctx.service,
      isLoggedIn: () => loggedIn,
      stableMs: 0, // 测试不等文件静置时间
    });

    // 1) 准备好三类文件：好模板、坏指标模板、~$ 锁文件、外来无关 xlsx
    const goodPath = await makeFilledTemplate(watchDir, ctx.scheme, [
      { labelIncludes: '指标A消耗', value: 1000 }, // C2 在线已有 555，自动模式默认只填空白应跳过！
      { labelIncludes: '指标A成交', value: 2000 }, // C3 在线空白 -> 应写入 2000
    ], 'auto-good.xlsx');

    const badScheme = { ...ctx.scheme };
    const badPath = await makeFilledTemplate(watchDir, badScheme, [
      { labelIncludes: '指标B成交', value: '不是数字ABC' }, // 非法数值 -> 校验错误
    ], 'auto-bad.xlsx');
    const lockPath = path.join(watchDir, '~$auto-good.xlsx');
    fs.writeFileSync(lockPath, 'excel lock');

    // 未登录扫描：不应处理任何文件，全部保留在根目录
    ctx.store.updateSettings({ watchFolder: watchDir, watchSkipExisting: true });
    const r0 = await watcher.scanNow();
    assert.equal(r0.paused, true);
    assert.ok(fs.existsSync(goodPath), '未登录时文件必须原样保留在文件夹中');
    assert.equal(fs.existsSync(path.join(watchDir, ARCHIVE_OK_DIR, 'auto-good.xlsx')), false);

    // 登录后再扫描
    loggedIn = true;
    ctx.store.updateSettings({ watchFolder: watchDir, watchSkipExisting: true });
    const r1 = await watcher.scanNow();
    assert.equal(r1.archived, 1, '好模板应归档 1 个');
    assert.equal(r1.failed, 1, '坏模板应移入需处理 1 个');

    // 好模板：C2 555 未被覆盖，C3 写入 2000，文件移入已归档
    assert.equal(ctx.bridge.grid.get('2:3'), '555', '自动模式只填空白绝不能覆盖在线已有 555');
    assert.equal(ctx.bridge.grid.get('3:3'), '2000');
    assert.ok(fs.existsSync(path.join(watchDir, ARCHIVE_OK_DIR, 'auto-good.xlsx')));
    assert.ok(!fs.existsSync(goodPath), '原目录不应残留已处理文件（防重复导入）');

    // 坏模板：进入需处理目录且带 .原因.txt（BOM + 中文原因）
    assert.ok(fs.existsSync(path.join(watchDir, ARCHIVE_FAIL_DIR, 'auto-bad.xlsx')));
    const reasonTxtPath = path.join(watchDir, ARCHIVE_FAIL_DIR, 'auto-bad.xlsx.原因.txt');
    assert.ok(fs.existsSync(reasonTxtPath), '需处理文件必须附带原因说明 txt');
    const rawTxt = fs.readFileSync(reasonTxtPath);
    assert.deepEqual([...rawTxt.subarray(0, 3)], [0xef, 0xbb, 0xbf], '原因 txt 应带 UTF-8 BOM 防止记事本乱码');
    assert.match(rawTxt.toString('utf8'), /原因说明[\s\S]+不是数字/);

    // ~$ 锁文件被忽略
    assert.ok(fs.existsSync(lockPath), 'Excel ~$ 锁文件不能被自动导入或移动');
  } finally {
    rmDir(ctx.dir);
  }
});
