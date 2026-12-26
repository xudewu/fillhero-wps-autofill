'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');

const FD = require('../src/main/fastDownload');
const { UpdateManager } = require('../src/main/updater');
const { Store } = require('../src/main/store');

const FEED = { provider: 'github', owner: 'xudewu', repo: 'fillhero-wps-autofill' };
const ASSET = 'https://github.com/xudewu/fillhero-wps-autofill/releases/download/v1.5.0/fillhero-wps-autofill-setup-1.5.0.exe';

test('网络设置归一化：非法模式/代理/前缀/并发数均安全回退', () => {
  assert.deepEqual(FD.normalizeUpdateNet({}), FD.DEFAULT_UPDATE_NET);
  const clean = FD.normalizeUpdateNet({
    mode: 'hack',
    mirrorId: 'evil',
    customPrefix: 'javascript:alert(1)',
    proxy: 'file:///etc/passwd',
    insecure: 'yes',
    concurrency: 999,
  });
  assert.equal(clean.mode, 'auto');
  assert.equal(clean.mirrorId, '');
  assert.equal(clean.customPrefix, '');
  assert.equal(clean.proxy, '');
  assert.equal(clean.insecure, false);
  assert.equal(clean.concurrency, 16);
  const ok = FD.normalizeUpdateNet({ mode: 'custom', customPrefix: 'https://mirror.example.com///', proxy: 'http://127.0.0.1:7890', insecure: true, concurrency: 4 });
  assert.equal(ok.mode, 'custom');
  assert.equal(ok.customPrefix, 'https://mirror.example.com');
  assert.equal(ok.proxy, 'http://127.0.0.1:7890');
  assert.equal(ok.insecure, true);
  assert.equal(ok.concurrency, 4);
});

test('extractExeAsset 与 readLatestYml 正确解析安装包元数据', () => {
  const info = {
    version: '1.5.0',
    files: [{ url: 'fillhero-wps-autofill-setup-1.5.0.exe', sha512: 'abc==', size: 123456 }],
  };
  const asset = FD.extractExeAsset(info, FEED);
  assert.equal(asset.url, ASSET);
  assert.equal(asset.sha512, 'abc==');
  assert.equal(asset.size, 123456);
  assert.equal(asset.fileName, 'fillhero-wps-autofill-setup-1.5.0.exe');

  const yml = `version: 1.5.0\nfiles:\n  - url: fillhero-wps-autofill-setup-1.5.0.exe\n    sha512: zzz==\n    size: 654321\npath: fillhero-wps-autofill-setup-1.5.0.exe\n`;
  const parsed = FD.readLatestYml(yml, FEED);
  assert.equal(parsed.version, '1.5.0');
  assert.equal(parsed.asset.url, ASSET);
  assert.equal(parsed.asset.sha512, 'zzz==');
  assert.equal(parsed.asset.size, 654321);
  assert.equal(FD.readLatestYml('not a yml', FEED), null);
});

test('按网络模式构造候选通道，自动模式含内置镜像与自定义源', () => {
  const auto = FD.buildCandidates(ASSET, { mode: 'auto', customPrefix: 'https://my.example.com/' }, 'https://api.github.com/repos/xudewu/fillhero-wps-autofill/releases/assets/1');
  assert.equal(auto[0].id, 'api-asset');
  assert.ok(auto.some((c) => c.id === 'direct'));
  assert.ok(auto.some((c) => c.id === 'gh-proxy.org'));
  assert.ok(auto.some((c) => c.id === 'custom' && c.url.startsWith('https://my.example.com/')));
  const direct = FD.buildCandidates(ASSET, { mode: 'direct' }, '');
  assert.deepEqual(direct.map((c) => c.id), ['direct']);
  const mirror = FD.buildCandidates(ASSET, { mode: 'mirror', mirrorId: 'ghproxy.net' }, '');
  assert.equal(mirror.length, 1);
  assert.equal(mirror[0].id, 'ghproxy.net');
  assert.ok(mirror[0].url.startsWith('https://ghproxy.net/https://github.com/'));
});

test('并发测速按实测速度排序并自动跳过不可用通道', async () => {
  const candidates = [
    { id: 'slow', label: '慢源', url: 'https://slow.example/x' },
    { id: 'dead', label: '失效源', url: 'https://dead.example/x' },
    { id: 'fast', label: '快源', url: 'https://fast.example/x' },
  ];
  const curlImpl = async (_cmd, args) => {
    const url = args[args.length - 1];
    const oIdx = args.indexOf('-o');
    const out = args[oIdx + 1];
    if (url.includes('dead')) return { exitCode: 28, stderr: 'timeout' };
    const sleepMs = url.includes('slow') ? 60 : 5;
    await new Promise((r) => setTimeout(r, sleepMs));
    fs.writeFileSync(out, Buffer.alloc(262144, 0x41));
    return { exitCode: 0, stderr: '' };
  };
  const sel = await FD.selectFastestSource(candidates, { curlImpl });
  assert.equal(sel.best.id, 'fast');
  assert.equal(sel.results.find((r) => r.id === 'dead').ok, false);
  assert.ok(sel.results.find((r) => r.id === 'fast').speedBps > sel.results.find((r) => r.id === 'slow').speedBps);
});

test('多段并发下载：择优、断点跳过、合并与 SHA512 校验', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fh-fast-'));
  const dest = path.join(dir, 'setup.exe');
  const partDir = path.join(dir, 'parts');
  const total = 2 * 1024 * 1024; // 2MB -> 4 段
  const content = Buffer.alloc(total);
  for (let i = 0; i < total; i++) content[i] = (i * 31 + 7) % 251;
  const goodSha = require('crypto').createHash('sha512').update(content).digest('base64');

  // 模拟 curl 输出 Range 指定字节；快源无延迟，慢源加延迟
  const curlImpl = async (_cmd, args) => {
    const url = args[args.length - 1];
    const oIdx = args.indexOf('-o');
    const out = args[oIdx + 1];
    const rIdx = args.indexOf('-r');
    if (url.includes('fast')) {
      await new Promise((r) => setTimeout(r, 2));
    } else {
      await new Promise((r) => setTimeout(r, 40));
    }
    if (url.includes('dead')) return { exitCode: 28, stderr: 'timed out' };
    let from = 0;
    let to = total - 1;
    if (rIdx >= 0) {
      const [a, b] = args[rIdx + 1].split('-').map(Number);
      from = a;
      to = Number.isFinite(b) ? b : total - 1;
    }
    fs.writeFileSync(out, content.subarray(from, to + 1));
    return { exitCode: 0, stderr: '' };
  };
  const streamImpl = async (_cmd, args, target, opts) => {
    const rIdx = args.indexOf('-r');
    let from = 0;
    let to = total - 1;
    if (rIdx >= 0) {
      const [a, b] = args[rIdx + 1].split('-').map(Number);
      from = a;
      to = Number.isFinite(b) ? b : total - 1;
    }
    fs.appendFileSync(target, content.subarray(from, to + 1));
    return { exitCode: 0, stderr: '' };
  };
  const candidates = [
    { id: 'dead', label: '失效', url: 'https://dead.example/setup.exe', headers: {} },
    { id: 'slow', label: '慢源', url: 'https://slow.example/setup.exe', headers: {} },
    { id: 'fast', label: '快源', url: 'https://fast.example/setup.exe', headers: {} },
  ];
  const progresses = [];
  const res = await FD.downloadAsset({
    assetUrl: ASSET,
    destPath: dest,
    size: total,
    sha512: goodSha,
    net: { mode: 'auto', concurrency: 4 },
    candidates,
    curlImpl,
    streamImpl,
    partDir,
    onProgress: (p) => progresses.push(p.percent),
  });
  assert.equal(res.ok, true);
  assert.equal(res.source.id, 'fast');
  assert.equal(res.parts, 4);
  assert.equal(res.size, total);
  assert.equal(FD.sha512Base64(dest), goodSha);
  assert.equal(fs.readdirSync(partDir).length, 0); // 临时分片已清理
  assert.ok(progresses[progresses.length - 1] === 100);

  // SHA512 不匹配时必须删除损坏文件并报错
  await assert.rejects(
    () => FD.downloadAsset({
      assetUrl: ASSET, destPath: dest, size: total, sha512: 'wrong-sha==',
      net: { mode: 'direct', concurrency: 4 }, candidates: [candidates[2]], curlImpl, streamImpl, partDir,
    }),
    /SHA512 校验未通过/
  );
  assert.equal(fs.existsSync(dest), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('UpdateManager 注入加速引擎后走多段下载、安装器与网络设置', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fh-upd-fast-'));
  const store = new Store({ dir });
  const app = { isPackaged: true, getVersion: () => '1.4.3' };
  const statuses = [];
  const installed = [];
  const downloaded = [];
  let fastCalls = 0;
  const mgr = new UpdateManager({
    app,
    store,
    autoUpdater: null,
    log: () => {},
    downloadDir: dir,
    fastFetchImpl: async () => ({ version: '1.5.0', asset: { url: 'https://example.com/setup-1.5.0.exe', sha512: 'abc==', size: 999 } }),
    fastDownloadImpl: async ({ destPath, onProgress }) => {
      fastCalls++;
      onProgress({ percent: 50, transferred: 500, total: 1000, bytesPerSecond: 200000 });
      onProgress({ percent: 100, transferred: 1000, total: 1000, bytesPerSecond: 200000 });
      const res = { ok: true, path: destPath, size: 1000, sha512: 'abc==', speedBps: 200000, durationMs: 5, source: { id: 'fast', label: '快源' }, parts: 4, engine: 'multi-range' };
      downloaded.push(res);
      return res;
    },
    probeImpl: async (candidates) => {
      const results = candidates.map((c) => ({ ...c, ok: true, speedBps: 150000, bytes: 262144, durationMs: 1700, error: '' }));
      return { best: results[0], results };
    },
    installRunner: (p) => installed.push(p),
    onStatus: (st) => statuses.push(st),
    autoDelayMs: 60000,
  });
  // isEnabled 需要 autoUpdater，这里用最小桩使其通过
  const au = new EventEmitter();
  au.checkForUpdates = async () => {};
  au.downloadUpdate = async () => {};
  au.quitAndInstall = () => {};
  mgr.autoUpdater = au;
  mgr.init();

  const net = mgr.setNetConfig({ mode: 'mirror', mirrorId: 'ghproxy.net', concurrency: 12 });
  assert.equal(net.net.mode, 'mirror');
  assert.equal(net.net.concurrency, 12);

  const probe = await mgr.probeSources();
  assert.ok(probe.results.length >= 2);
  assert.equal(probe.best.ok, true);

  await mgr.check({ manual: true });
  await new Promise((r) => setTimeout(r, 30));
  const st = mgr.getState();
  assert.equal(fastCalls, 1);
  assert.equal(st.status, 'downloaded');
  assert.equal(st.downloadEngine, 'multi-range');
  assert.equal(st.downloadSource.label, '快源');
  assert.equal(st.bytesPerSecond, 200000);
  assert.equal(mgr.install(), true);
  assert.equal(installed.length, 1);
  assert.equal(installed[0], downloaded[0].path);
  mgr.dispose();
  fs.rmSync(dir, { recursive: true, force: true });
});
