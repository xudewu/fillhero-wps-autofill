'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { UpdateManager, classifyUpdateError, normalizeNotes, releasePageUrl } = require('../src/main/updater');
const { Store } = require('../src/main/store');

class FakeAutoUpdater extends EventEmitter {
  constructor() {
    super();
    this.checkCalls = 0;
    this.downloadCalls = 0;
    this.installCalls = [];
    this.checkImpl = null;
    this.downloadImpl = null;
    this.autoDownload = true;
    this.autoInstallOnAppQuit = false;
  }
  async checkForUpdates() {
    this.checkCalls++;
    if (this.checkImpl) return this.checkImpl(this);
    return null;
  }
  async downloadUpdate() {
    this.downloadCalls++;
    if (this.downloadImpl) return this.downloadImpl(this);
  }
  quitAndInstall(a, b) {
    this.installCalls.push([a, b]);
  }
}

function makeEnv({ packaged = true, version = '1.1.0', autoDelayMs = 60000, checkTimeoutMs = 30000, downloadStallMs = 120000 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fillhero-upd-'));
  const store = new Store({ dir });
  const app = { isPackaged: packaged, getVersion: () => version };
  const au = new FakeAutoUpdater();
  const statuses = [];
  const mgr = new UpdateManager({
    app,
    store,
    autoUpdater: packaged ? au : null,
    onStatus: (st) => statuses.push(st),
    autoDelayMs,
    checkTimeoutMs,
    downloadStallMs,
  });
  return { dir, store, app, au, mgr, statuses };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('开发模式（未打包）不启用更新，也不调用 autoUpdater', async () => {
  const { mgr, au, statuses } = makeEnv({ packaged: false });
  mgr.init();
  const st = await mgr.check({ manual: true });
  assert.equal(st.enabled, false);
  assert.equal(st.status, 'disabled');
  assert.equal(au.checkCalls, 0);
  assert.equal(mgr.install(), false);
  assert.equal(statuses.length >= 1, true);
  mgr.dispose();
});

test('发现新版本 → 自动下载 → 下载完成 → 重启安装', async () => {
  const { mgr, au, statuses } = makeEnv();
  au.checkImpl = async (self) => {
    self.emit('checking-for-update');
    self.emit('update-available', {
      version: '1.2.0',
      releaseName: 'v1.2.0',
      releaseNotes: '- 新增批量导入\n- 修复若干问题',
      releaseDate: '2026-12-24T00:00:00.000Z',
    });
  };
  au.downloadImpl = async (self) => {
    self.emit('download-progress', { percent: 42.4, transferred: 1000, total: 2000, bytesPerSecond: 500 });
    self.emit('download-progress', { percent: 100, transferred: 2000, total: 2000, bytesPerSecond: 500 });
    self.emit('update-downloaded', { version: '1.2.0' });
  };
  mgr.init();
  const st = await mgr.check({ manual: true });
  await sleep(20);
  assert.equal(au.autoDownload, false);
  assert.equal(au.autoInstallOnAppQuit, true);
  assert.equal(au.downloadCalls, 1);
  const final = mgr.getState();
  assert.equal(final.status, 'downloaded');
  assert.equal(final.version, '1.2.0');
  assert.equal(final.percent, 100);
  assert.equal(final.releaseNotes, '- 新增批量导入\n- 修复若干问题');
  assert.equal(st.manual, true);
  // 状态流转
  const seq = statuses.map((s) => s.status);
  assert.ok(seq.includes('checking'));
  assert.ok(seq.includes('available'));
  assert.ok(seq.includes('downloading'));
  assert.equal(seq[seq.length - 1], 'downloaded');
  assert.ok(statuses.some((s) => s.status === 'downloading' && s.percent === 42));

  assert.equal(mgr.install(), true);
  assert.deepEqual(au.installCalls, [[false, true]]);
  mgr.dispose();
});

test('已是最新版本时返回 not-available 并记录检查时间', async () => {
  const { mgr, au } = makeEnv();
  au.checkImpl = async (self) => {
    self.emit('checking-for-update');
    self.emit('update-not-available', { version: '1.1.0' });
  };
  mgr.init();
  const st = await mgr.check({ manual: true });
  assert.equal(st.status, 'not-available');
  assert.equal(st.currentVersion, '1.1.0');
  assert.equal(st.version, '1.1.0');
  assert.ok(st.checkedAt > 0);
  assert.equal(mgr.install(), false);
  mgr.dispose();
});

test('检查失败时归类错误并给出中文提示', async () => {
  const { mgr, au } = makeEnv();
  au.checkImpl = async () => {
    const err = new Error('HttpError: 404 Not Found - latest.yml not found');
    throw err;
  };
  mgr.init();
  const st = await mgr.check({ manual: true });
  assert.equal(st.status, 'error');
  assert.equal(st.errorKind, 'not-found');
  assert.match(st.error, /没有找到已发布的版本/);
  assert.equal(classifyUpdateError(new Error('net::ERR_INTERNET_DISCONNECTED')).kind, 'network');
  assert.equal(classifyUpdateError(new Error('sha512 checksum mismatch')).kind, 'verify');
  const proxyErr = classifyUpdateError(new Error('502 "method: GET url: https://github.com/... Request: Could not find any IP that can be successfully connected. (The remote certificate was rejected)'));
  assert.equal(proxyErr.kind, 'network');
  assert.match(proxyErr.message, /网络或代理/);
  assert.equal(proxyErr.message.includes('RemoteCertificateValidationCallback'), false);
  const unknown = classifyUpdateError(new Error('boom'));
  assert.equal(unknown.kind, 'error');
  assert.equal(unknown.message.includes('boom'), false);
  assert.equal(unknown.raw, 'boom');
  mgr.dispose();
});

test('关闭自动检查后不调度；开启后按延迟自动检查（manual=false）', async () => {
  const { mgr, au, store } = makeEnv({ autoDelayMs: 20 });
  au.checkImpl = async (self) => self.emit('update-not-available', { version: '1.1.0' });
  store.updateSettings({ autoCheckUpdates: false });
  mgr.init();
  await sleep(60);
  assert.equal(au.checkCalls, 0);
  assert.equal(mgr.getState().autoCheck, false);

  store.updateSettings({ autoCheckUpdates: true });
  mgr.scheduleAutoCheck();
  await sleep(80);
  assert.equal(au.checkCalls, 1);
  assert.equal(mgr.getState().status, 'not-available');
  assert.equal(mgr.getState().manual, false);
  assert.equal(mgr.getState().autoCheck, true);
  mgr.dispose();
});

test('下载中重复检查不会重复调用；下载失败进入 error 可重试', async () => {
  const { mgr, au } = makeEnv();
  let releaseDownload;
  au.checkImpl = async (self) => {
    self.emit('update-available', { version: '1.2.0' });
  };
  au.downloadImpl = () =>
    new Promise((resolve, reject) => {
      releaseDownload = () => reject(new Error('net::ERR_CONNECTION_RESET'));
    });
  mgr.init();
  await mgr.check({ manual: true });
  await sleep(10);
  assert.equal(mgr.getState().status, 'downloading');
  const again = await mgr.check({ manual: true });
  assert.equal(again.status, 'downloading');
  assert.equal(au.checkCalls, 1);
  releaseDownload();
  await sleep(20);
  const st = mgr.getState();
  assert.equal(st.status, 'error');
  assert.equal(st.errorKind, 'network');

  // 失败后手动重试：重新走 check → available → download
  au.downloadImpl = async (self) => self.emit('update-downloaded', { version: '1.2.0' });
  await mgr.check({ manual: true });
  await sleep(20);
  assert.equal(mgr.getState().status, 'downloaded');
  assert.equal(au.checkCalls, 2);
  mgr.dispose();
});

test('检查超时与下载停滞都会进入可重试的超时错误', async () => {
  const { mgr, au } = makeEnv({ checkTimeoutMs: 40, downloadStallMs: 50 });
  // 检查请求挂起不返回
  au.checkImpl = () => new Promise(() => {});
  mgr.init();
  const st = await mgr.check({ manual: true });
  assert.equal(st.status, 'error');
  assert.equal(st.errorKind, 'network');
  assert.match(st.error, /超时/);

  // 发现新版本后下载挂起（没有任何进度事件）
  au.checkImpl = async (self) => self.emit('update-available', { version: '1.3.0' });
  au.downloadImpl = () => new Promise(() => {});
  await mgr.check({ manual: true });
  await sleep(15);
  assert.equal(mgr.getState().status, 'downloading');
  await sleep(90);
  const stalled = mgr.getState();
  assert.equal(stalled.status, 'error');
  assert.equal(stalled.errorKind, 'network');
  assert.match(stalled.error, /超时/);

  // 超时后仍可手动重试成功
  au.checkImpl = async (self) => self.emit('update-available', { version: '1.3.0' });
  au.downloadImpl = async (self) => self.emit('update-downloaded', { version: '1.3.0' });
  await mgr.check({ manual: true });
  await sleep(20);
  assert.equal(mgr.getState().status, 'downloaded');
  mgr.dispose();
});

test('normalizeNotes 与发布页地址', () => {
  assert.equal(normalizeNotes('  hello  '), 'hello');
  assert.equal(normalizeNotes([{ version: '1.2.0', note: '修复问题' }, '补充说明']), 'v1.2.0 修复问题\n补充说明');
  assert.equal(normalizeNotes(null), '');
  assert.equal(releasePageUrl(), 'https://github.com/xudewu/fillhero-wps-autofill/releases');
});
