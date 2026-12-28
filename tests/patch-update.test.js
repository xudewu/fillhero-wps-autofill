'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const PU = require('../src/main/patchUpdate');
const { buildPatch, computeDepsSignature: buildDepsSignature } = require('../scripts/build-patch');
const { pruneLocales } = require('../scripts/after-pack');
const { UpdateManager } = require('../src/main/updater');
const { Store } = require('../src/main/store');

const sha = (buf) => crypto.createHash('sha512').update(buf).digest('base64');

function makePatchYml(overrides = {}) {
  const asarBuf = Buffer.from('fake-asar-content-v2');
  const patchBuf = zlib.gzipSync(asarBuf, { level: 9 });
  return {
    asarBuf,
    patchBuf,
    yml: [
      'version: 1.8.0',
      'electron: 45.8.2',
      'depsSignature: abc123sig',
      `asarSha512: ${sha(asarBuf)}`,
      `asarSize: ${asarBuf.length}`,
      'files:',
      `  - url: fillhero-patch-1.8.0.bin`,
      `    sha512: ${sha(patchBuf)}`,
      `    size: ${patchBuf.length}`,
      '',
    ].join('\n'),
  };
}

test('readPatchYml 解析增量补丁元数据；非法格式返回 null', () => {
  const { yml } = makePatchYml();
  const parsed = PU.readPatchYml(yml);
  assert.equal(parsed.version, '1.8.0');
  assert.equal(parsed.electron, '45.8.2');
  assert.equal(parsed.depsSignature, 'abc123sig');
  assert.equal(parsed.asset.fileName, 'fillhero-patch-1.8.0.bin');
  assert.ok(parsed.asset.size > 0);
  assert.ok(parsed.asarSha512);
  assert.equal(PU.readPatchYml('nope'), null);
  assert.equal(PU.readPatchYml('version: 1.8.0\n'), null);
});

test('computeDepsSignature 与构建脚本一致且对键顺序不敏感', () => {
  const a = { exceljs: '^4.4.0', 'electron-updater': '^6.8.11' };
  const b = { 'electron-updater': '^6.8.11', exceljs: '^4.4.0' };
  assert.equal(PU.computeDepsSignature(a), PU.computeDepsSignature(b));
  assert.equal(PU.computeDepsSignature(a), buildDepsSignature(a));
  assert.notEqual(PU.computeDepsSignature(a), PU.computeDepsSignature({ ...a, exceljs: '^5.0.0' }));
});

test('isPatchApplicable 逐条校验版本/运行时/依赖/安装结构', () => {
  const parsed = PU.readPatchYml(makePatchYml().yml);
  const good = {
    currentVersion: '1.7.0',
    electronVersion: '45.8.2',
    depsSignature: 'abc123sig',
    installProbe: { ok: true },
  };
  assert.deepEqual(PU.isPatchApplicable(parsed, good, '1.8.0'), { ok: true, reason: '' });
  assert.equal(PU.isPatchApplicable(parsed, good, '1.9.0').reason, 'version-mismatch');
  assert.equal(PU.isPatchApplicable(parsed, { ...good, currentVersion: '1.8.0' }, '1.8.0').reason, 'not-newer');
  assert.equal(PU.isPatchApplicable(parsed, { ...good, electronVersion: '46.0.0' }, '1.8.0').reason, 'electron-mismatch');
  assert.equal(PU.isPatchApplicable(parsed, { ...good, depsSignature: 'changed' }, '1.8.0').reason, 'deps-mismatch');
  assert.equal(PU.isPatchApplicable(parsed, { ...good, installProbe: { ok: false, reason: 'not-writable' } }, '1.8.0').reason, 'not-writable');
  assert.equal(PU.isPatchApplicable(null, good, '1.8.0').reason, 'invalid-patch');
});

test('probeInstallDir 检查 app.asar / unpacked / 可写性', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fh-probe-'));
  const resourcesDir = path.join(dir, 'resources');
  fs.mkdirSync(path.join(resourcesDir, 'app.asar.unpacked', 'node_modules'), { recursive: true });
  fs.writeFileSync(path.join(resourcesDir, 'app.asar'), 'asar');
  assert.equal(PU.probeInstallDir({ resourcesDir }).ok, true);
  fs.rmSync(path.join(resourcesDir, 'app.asar.unpacked', 'node_modules'), { recursive: true, force: true });
  assert.equal(PU.probeInstallDir({ resourcesDir }).reason, 'missing-structure');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('inflateAndVerifyPatch 双重校验：补丁 sha512 与解压后 app.asar sha512', () => {
  const { patchBuf, yml } = makePatchYml();
  const parsed = PU.readPatchYml(yml);
  assert.deepEqual(PU.inflateAndVerifyPatch(patchBuf, parsed), Buffer.from('fake-asar-content-v2'));
  assert.throws(() => PU.inflateAndVerifyPatch(Buffer.from('tampered'), parsed), /补丁校验未通过/);
  assert.throws(() => PU.inflateAndVerifyPatch(patchBuf, { ...parsed, asarSha512: sha(Buffer.from('other')) }), /app.asar SHA512/);
  assert.throws(() => PU.inflateAndVerifyPatch(Buffer.from('not-gzip'), { ...parsed, asset: { ...parsed.asset, sha512: sha(Buffer.from('not-gzip')) } }), /解压失败/);
});

test('替换器脚本为纯 ASCII，且重启应用前清除 ELECTRON_RUN_AS_NODE', () => {
  const script = PU.buildReplacerScript();
  assert.equal(/[^\x00-\x7F]/.test(script), false);
  assert.match(script, /delete env\.ELECTRON_RUN_AS_NODE/);
  assert.match(script, /fs\.copyFileSync\(cfg\.newAsar,cfg\.asar\)/);
  assert.match(script, /fs\.copyFileSync\(cfg\.backup,cfg\.asar\)/); // 失败回滚
});

test('applyPatch 以 UTF-8 参数文件启动独立替换进程', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fh-apply-'));
  const calls = [];
  const res = PU.applyPatch({
    newAsarPath: path.join(dir, 'app.asar.new'),
    asarSha512: 'hash==',
    resourcesDir: dir,
    exePath: 'C:\\程序\\填表侠.exe',
    pid: 12345,
    tempDir: dir,
    now: () => 999,
    spawnImpl: (cmd, args, opts) => {
      calls.push({ cmd, args, opts });
      return { unref() {} };
    },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].opts.env.ELECTRON_RUN_AS_NODE, '1');
  assert.match(fs.readFileSync(res.scriptPath, 'ascii'), /cfg\.newAsar/);
  const cfg = JSON.parse(fs.readFileSync(res.argsPath, 'utf8'));
  assert.equal(cfg.exe, 'C:\\程序\\填表侠.exe'); // 中文路径无损
  assert.equal(cfg.pid, 12345);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('build-patch 生成的补丁可无损还原 app.asar，patch.yml 字段齐全', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fh-bp-'));
  const distDir = path.join(root, 'dist');
  const resourcesDir = path.join(distDir, 'win-unpacked', 'resources');
  fs.mkdirSync(resourcesDir, { recursive: true });
  const asar = Buffer.from('mock-app-asar-content');
  fs.writeFileSync(path.join(resourcesDir, 'app.asar'), asar);
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
    version: '1.8.0',
    dependencies: { exceljs: '^4.4.0', 'electron-updater': '^6.8.11' },
  }));
  fs.mkdirSync(path.join(root, 'node_modules', 'electron'), { recursive: true });
  fs.writeFileSync(path.join(root, 'node_modules', 'electron', 'package.json'), JSON.stringify({ version: '45.8.2' }));

  const meta = buildPatch({ root, distDir });
  assert.equal(meta.version, '1.8.0');
  assert.equal(meta.electron, '45.8.2');
  assert.equal(meta.asarSize, asar.length);
  assert.ok(meta.size < asar.length + 100);
  const parsed = PU.readPatchYml(fs.readFileSync(meta.ymlPath, 'utf8'));
  assert.equal(parsed.version, meta.version);
  assert.equal(parsed.depsSignature, meta.depsSignature);
  const patchBuf = fs.readFileSync(meta.patchPath);
  assert.deepEqual(PU.inflateAndVerifyPatch(patchBuf, parsed), asar);
  fs.rmSync(root, { recursive: true, force: true });
});

test('afterPack 仅保留 zh-CN / en-US 语言包', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fh-loc-'));
  const locales = path.join(dir, 'locales');
  fs.mkdirSync(locales, { recursive: true });
  for (const n of ['zh-CN.pak', 'en-US.pak', 'fr.pak', 'ja.pak', 'de.pak']) {
    fs.writeFileSync(path.join(locales, n), 'x');
  }
  const res = pruneLocales(dir);
  assert.equal(res.removed, 3);
  assert.deepEqual(fs.readdirSync(locales).sort(), ['en-US.pak', 'zh-CN.pak']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('UpdateManager 优先走增量补丁并在安装时分流到 patchApplyImpl', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fh-patch-mgr-'));
  const store = new Store({ dir });
  const app = { isPackaged: true, getVersion: () => '1.7.0', getPath: () => dir };
  const { patchBuf, yml } = makePatchYml();
  const parsed = PU.readPatchYml(yml);
  const statuses = [];
  let applied = null;

  const mgr = new UpdateManager({
    app,
    store,
    autoUpdater: null,
    log: () => {},
    downloadDir: dir,
    autoDelayMs: 60000,
    fastFetchImpl: async () => ({ version: '1.8.0', asset: { url: 'https://example.com/setup-1.8.0.exe', sha512: 'full==', size: 126922944 } }),
    resolveApiAssetUrlImpl: async () => '',
    patchFetchImpl: async () => parsed,
    getPatchRuntimeInfo: () => ({
      currentVersion: '1.7.0',
      electronVersion: '45.8.2',
      depsSignature: 'abc123sig',
      installProbe: { ok: true },
    }),
    patchApplyImpl: (payload) => { applied = payload; },
    fastDownloadImpl: async ({ destPath, onProgress }) => {
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      fs.writeFileSync(destPath, patchBuf);
      onProgress({ percent: 100, transferred: patchBuf.length, total: patchBuf.length, bytesPerSecond: 1000000 });
      return { ok: true, path: destPath, size: patchBuf.length, sha512: parsed.asset.sha512, speedBps: 1000000, durationMs: 5, source: { id: 'fast', label: '快源' }, parts: 1, engine: 'multi-range' };
    },
    installRunner: () => { throw new Error('不应走完整安装器'); },
    onStatus: (st) => statuses.push(st),
  });
  const fakeAu = new (require('events').EventEmitter)();
  fakeAu.checkForUpdates = async () => {};
  fakeAu.downloadUpdate = async () => {};
  fakeAu.quitAndInstall = () => {};
  mgr.autoUpdater = fakeAu;
  mgr.init();

  await mgr.check({ manual: true });
  await new Promise((r) => setTimeout(r, 40));
  const st = mgr.getState();
  assert.equal(st.updateKind, 'patch');
  assert.equal(st.downloadKind, 'patch');
  assert.equal(st.status, 'downloaded');
  assert.equal(st.patchInfo.size, patchBuf.length);
  assert.ok(fs.existsSync(path.join(dir, 'pending', 'app.asar.new')));
  assert.equal(mgr.install(), true);
  assert.ok(applied && applied.newAsarPath.endsWith('app.asar.new'));
  assert.equal(applied.asarSha512, parsed.asarSha512);
  mgr.dispose();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('UpdateManager 补丁下载失败自动回退完整安装包', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fh-patch-fb-'));
  const store = new Store({ dir });
  const app = { isPackaged: true, getVersion: () => '1.7.0', getPath: () => dir };
  const { yml } = makePatchYml();
  const parsed = PU.readPatchYml(yml);
  const statuses = [];
  let fullCalls = 0;
  let patchCalls = 0;
  const mgr = new UpdateManager({
    app,
    store,
    autoUpdater: null,
    log: () => {},
    downloadDir: dir,
    autoDelayMs: 60000,
    fastFetchImpl: async () => ({ version: '1.8.0', asset: { url: 'https://example.com/setup-1.8.0.exe', sha512: 'full==', size: 126922944 } }),
    resolveApiAssetUrlImpl: async () => '',
    patchFetchImpl: async () => parsed,
    getPatchRuntimeInfo: () => ({
      currentVersion: '1.7.0',
      electronVersion: '45.8.2',
      depsSignature: 'abc123sig',
      installProbe: { ok: true },
    }),
    patchApplyImpl: () => { throw new Error('不应应用补丁'); },
    fastDownloadImpl: async ({ destPath, assetUrl, onProgress }) => {
      if (assetUrl.includes('.bin')) {
        patchCalls++;
        throw new Error('补丁分片下载失败');
      }
      fullCalls++;
      onProgress({ percent: 100, transferred: 1000, total: 1000, bytesPerSecond: 1000 });
      return { ok: true, path: destPath, size: 1000, sha512: 'full==', speedBps: 1000, durationMs: 5, source: { id: 'direct', label: '直连' }, parts: 8, engine: 'multi-range' };
    },
    installRunner: () => {},
    onStatus: (st) => statuses.push(st),
  });
  const fakeAu = new (require('events').EventEmitter)();
  fakeAu.checkForUpdates = async () => {};
  fakeAu.downloadUpdate = async () => {};
  fakeAu.quitAndInstall = () => {};
  mgr.autoUpdater = fakeAu;
  mgr.init();

  await mgr.check({ manual: true });
  await new Promise((r) => setTimeout(r, 60));
  const st = mgr.getState();
  assert.equal(patchCalls, 1);
  assert.equal(fullCalls, 1);
  assert.equal(st.updateKind, 'full');
  assert.equal(st.downloadKind, 'full');
  assert.equal(st.status, 'downloaded');
  mgr.dispose();
  fs.rmSync(dir, { recursive: true, force: true });
});
