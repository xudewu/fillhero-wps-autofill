'use strict';

/**
 * 检查更新 / 自动更新。
 * 检查源为 GitHub Releases；下载引擎默认走 fastDownload 多通道测速 + Range 并发加速，
 * 未注入加速引擎时保留 electron-updater 原路径（兼容历史单元测试与降级场景）。
 */

const path = require('path');
const fs = require('fs');
const FD = require('./fastDownload');
const PU = require('./patchUpdate');

const UPDATE_FEED = {
  provider: 'github',
  owner: 'xudewu',
  repo: 'fillhero-wps-autofill',
};

/** 把 patch.yml 的资产描述转成完整下载地址 */
function extractPatchAsset(patch, feed, version) {
  if (!patch || !patch.asset || !patch.asset.fileName) return null;
  const ver = version || patch.version || '';
  let url = `https://github.com/${feed.owner}/${feed.repo}/releases/download/v${ver}/${patch.asset.fileName}`;
  if (patch.sourceUrl) {
    // 若来自加速镜像，优先保留可直接下载的原始 GitHub 地址交给多通道择优
    url = `https://github.com/${feed.owner}/${feed.repo}/releases/download/v${ver}/${patch.asset.fileName}`;
  }
  return {
    url,
    fileName: patch.asset.fileName,
    sha512: patch.asset.sha512 || '',
    size: patch.asset.size || 0,
  };
}

function releasePageUrl(feed = UPDATE_FEED) {
  return `https://github.com/${feed.owner}/${feed.repo}/releases`;
}

function latestReleaseUrl(feed = UPDATE_FEED) {
  return `https://github.com/${feed.owner}/${feed.repo}/releases/latest`;
}

function compareVersions(a, b) {
  const pa = String(a || '0').split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0').split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

function normalizeNotes(notes) {
  if (!notes) return '';
  if (Array.isArray(notes)) {
    return notes
      .map((n) => {
        if (typeof n === 'string') return n;
        if (n && typeof n === 'object') return `${n.version ? `v${n.version}` : ''} ${n.note || ''}`.trim();
        return '';
      })
      .filter(Boolean)
      .join('\n')
      .trim();
  }
  return String(notes).trim();
}

function classifyUpdateError(err) {
  const raw = String((err && err.message) || err || '');
  if (/timeout|timed out|ETIMEDOUT|stalled/i.test(raw)) {
    return { kind: 'network', message: '连接更新服务器超时（当前网络访问 GitHub 可能受限）。可点击「手动下载最新版」在浏览器直接下载安装，或稍后重试。', raw };
  }
  if (/404|not found|latest\.ya?ml|cannot find/i.test(raw)) {
    return { kind: 'not-found', message: '暂时没有找到已发布的版本（可能尚未发布 Release），请稍后再试。', raw };
  }
  if (/ENOTFOUND|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|net::|network|socket hang up|getaddrinfo|ERR_INTERNET|Could not find any IP|certificate|self.signed|unable to (get|verify)|ERR_[A-Z_]+|proxy|\b50[234]\b|request to .* failed/i.test(raw)) {
    return { kind: 'network', message: '连接更新服务器失败，请检查网络或代理设置后重试；也可以点击「发布页」手动下载新版本。', raw };
  }
  if (/signature|code sign|sha512|checksum/i.test(raw)) {
    return { kind: 'verify', message: '更新包校验失败，已取消本次更新。请稍后重试，或前往发布页手动下载安装。', raw };
  }
  return { kind: 'error', message: '检查更新失败，请稍后重试；如果多次失败，可以点击「发布页」手动下载新版本。', raw };
}

class UpdateManager {
  constructor({
    app,
    store,
    autoUpdater,
    onStatus,
    log,
    autoDelayMs = 6000,
    checkTimeoutMs = 30000,
    downloadStallMs = 120000,
    feed = UPDATE_FEED,
    fastDownloadImpl = null,
    fastFetchImpl = null,
    resolveApiAssetUrlImpl = FD.resolveApiAssetUrl,
    patchFetchImpl = null,
    patchApplyImpl = null,
    getPatchRuntimeInfo = null,
    probeImpl = null,
    installRunner = null,
    downloadDir = '',
  }) {
    this.app = app;
    this.store = store;
    this.autoUpdater = autoUpdater || null;
    this.onStatus = onStatus || (() => {});
    this.log = log || (() => {});
    this.autoDelayMs = autoDelayMs;
    this.checkTimeoutMs = checkTimeoutMs;
    this.downloadStallMs = downloadStallMs;
    this.feed = feed;
    this.fastDownloadImpl = fastDownloadImpl;
    this.fastFetchImpl = fastFetchImpl;
    this.resolveApiAssetUrlImpl = resolveApiAssetUrlImpl;
    this.patchFetchImpl = patchFetchImpl;
    this.patchApplyImpl = patchApplyImpl;
    this.getPatchRuntimeInfo = getPatchRuntimeInfo;
    this.probeImpl = probeImpl || FD.selectFastestSource;
    this.installRunner = installRunner;
    this.downloadDir = downloadDir;
    this.timer = null;
    this.stallTimer = null;
    this.bound = false;
    this._availableInfo = null;
    this._downloadedPath = '';
    this._lastProbe = null;
    this._patch = null;
    this._patchApplyPayload = null;
    this._fullInfo = null;
    this.state = {
      status: 'idle',
      currentVersion: app.getVersion(),
      version: '',
      releaseName: '',
      releaseNotes: '',
      releaseDate: '',
      percent: 0,
      bytesPerSecond: 0,
      transferred: 0,
      total: 0,
      checkedAt: 0,
      downloadedAt: 0,
      manual: false,
      error: '',
      errorKind: '',
      downloadSource: null,
      downloadEngine: this.fastDownloadImpl ? 'multi-range' : 'electron-updater',
      updateKind: '', // 'patch'（增量补丁，几百 KB）| 'full'（完整安装包）
      downloadKind: '', // 实际下载的类型，用于 install 分流
      patchInfo: null, // { size, asarSize, version } 供界面显示增量体积
    };
  }

  isEnabled() {
    return !!(this.app && this.app.isPackaged && this.autoUpdater);
  }

  isAutoCheck() {
    try {
      return this.store.getSettingsInternal().autoCheckUpdates !== false;
    } catch (_) {
      return true;
    }
  }

  getState() {
    const enabled = this.isEnabled();
    return {
      ...this.state,
      status: enabled ? this.state.status : 'disabled',
      currentVersion: this.app.getVersion(),
      enabled,
      autoCheck: this.isAutoCheck(),
      releaseUrl: releasePageUrl(this.feed),
      latestReleaseUrl: latestReleaseUrl(this.feed),
      feed: { provider: this.feed.provider, owner: this.feed.owner, repo: this.feed.repo },
      net: this.store.getSettingsInternal().updateNet,
      lastProbe: this._lastProbe,
      downloadSource: this.state.downloadSource,
      downloadEngine: this.state.downloadEngine,
      downloadedFilePath: this._downloadedPath,
      updateKind: this.state.updateKind,
      downloadKind: this.state.downloadKind,
      patchInfo: this.state.patchInfo,
    };
  }

  _emit(patch) {
    this.state = { ...this.state, ...patch };
    try {
      this.onStatus(this.getState());
    } catch (_) {
      /* 渲染层未就绪时忽略 */
    }
  }

  _handleError(err, extra = {}) {
    const info = classifyUpdateError(err);
    this.log(`error kind=${info.kind} raw=${info.raw}`);
    this._emit({ status: 'error', error: info.message, errorKind: info.kind, errorRaw: info.raw, ...extra });
  }

  init() {
    if (!this.isEnabled()) {
      this.log('updater disabled (dev / unpackaged)');
      this._emit({ status: 'disabled' });
      return;
    }
    this._bind();
    const au = this.autoUpdater;
    au.autoDownload = false; // 由本模块统一控制：发现新版本后自动开始下载，便于展示进度
    au.autoInstallOnAppQuit = true;
    au.allowDowngrade = false;
    try {
      au.allowPrerelease = false;
    } catch (_) {
      /* 旧版本可能没有该属性 */
    }
    this.scheduleAutoCheck();
  }

  _bind() {
    if (this.bound || !this.autoUpdater) return;
    this.bound = true;
    const au = this.autoUpdater;
    this._onChecking = () => this._emit({ status: 'checking', error: '', errorKind: '' });
    this._onAvailable = (info) => {
      const version = (info && info.version) || '';
      this.log(`update available ${version}`);
      this._availableInfo = info || null;
      this._fullInfo = info || null;
      this._emit({
        status: 'available',
        version,
        releaseName: (info && info.releaseName) || '',
        releaseNotes: normalizeNotes(info && info.releaseNotes),
        releaseDate: (info && info.releaseDate) || '',
        percent: 0,
        error: '',
        errorKind: '',
        updateKind: 'full',
        patchInfo: null,
      });
      // 发现新版本后自动在后台下载
      this._startDownload(info).catch(() => {});
    };
    this._onNotAvailable = (info) => {
      this.log(`no update (latest=${(info && info.version) || 'unknown'})`);
      this._emit({ status: 'not-available', version: (info && info.version) || '', checkedAt: Date.now(), percent: 0 });
    };
    this._onProgress = (p) => {
      this._resetStallTimer();
      const percent = Math.max(0, Math.min(100, Math.round(Number(p && p.percent) || 0)));
      this._emit({
        status: 'downloading',
        percent,
        bytesPerSecond: Number(p && p.bytesPerSecond) || 0,
        transferred: Number(p && p.transferred) || 0,
        total: Number(p && p.total) || 0,
      });
    };
    this._onDownloaded = (info) => {
      this._clearStallTimer();
      const version = (info && info.version) || this.state.version;
      this.log(`update downloaded ${version}`);
      this._emit({ status: 'downloaded', version, percent: 100, downloadedAt: Date.now(), error: '', errorKind: '' });
    };
    this._onError = (err) => {
      this._clearStallTimer();
      this._handleError(err);
    };

    au.on('checking-for-update', this._onChecking);
    au.on('update-available', this._onAvailable);
    au.on('update-not-available', this._onNotAvailable);
    au.on('download-progress', this._onProgress);
    au.on('update-downloaded', this._onDownloaded);
    au.on('error', this._onError);
  }

  scheduleAutoCheck() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (!this.isEnabled() || !this.isAutoCheck()) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.check({ manual: false }).catch(() => {});
    }, this.autoDelayMs);
    if (this.timer && typeof this.timer.unref === 'function') this.timer.unref();
  }

  _clearStallTimer() {
    if (this.stallTimer) {
      clearTimeout(this.stallTimer);
      this.stallTimer = null;
    }
  }

  _resetStallTimer() {
    this._clearStallTimer();
    if (!this.isEnabled()) return;
    this.stallTimer = setTimeout(() => {
      this.stallTimer = null;
      if (this.state.status === 'downloading') {
        this.log('download stalled');
        this._handleError(new Error('ETIMEDOUT download stalled'));
      }
    }, this.downloadStallMs);
  }

  /** 尝试解析并校验增量补丁；任何不满足条件都返回 null，由调用方回退完整安装包 */
  async _tryResolvePatch(latestVersion) {
    if (!this.patchFetchImpl || !this.patchApplyImpl || !this.getPatchRuntimeInfo) return null;
    try {
      const net = this.store.getSettingsInternal().updateNet;
      const patch = await this.patchFetchImpl({ feed: this.feed, net });
      if (!patch) return null;
      const runtimeInfo = this.getPatchRuntimeInfo();
      const verdict = PU.isPatchApplicable(patch, runtimeInfo, latestVersion);
      if (!verdict.ok) {
        this.log(`patch skipped reason=${verdict.reason}`);
        return null;
      }
      const asset = extractPatchAsset(patch, this.feed, latestVersion);
      if (!asset || !asset.url) return null;
      return { patch, asset };
    } catch (err) {
      this.log(`patch resolve error ${(err && err.message) || err}`);
      return null;
    }
  }

  async _startDownload(info) {
    if (info && info.kind === 'patch' && info.patch && this.patchApplyImpl) {
      const asset = info.patchAsset || extractPatchAsset(info.patch, this.feed, info.version);
      if (asset && asset.url) {
        return this._startPatchDownload(info, asset);
      }
    }
    return this._startFullDownload(info);
  }

  /** 下载几百 KB 的增量补丁，双重校验后落盘 app.asar.new；失败自动回退完整安装包 */
  async _startPatchDownload(info, asset) {
    const net = this.store.getSettingsInternal().updateNet;
    const version = (info && info.version) || this.state.version;
    const patch = info.patch;
    this._patch = patch;
    this._emit({
      status: 'downloading',
      percent: 0,
      error: '',
      errorKind: '',
      version,
      downloadEngine: 'multi-range',
      updateKind: 'patch',
      patchInfo: { size: asset.size || (patch.asset && patch.asset.size) || 0, asarSize: patch.asarSize || 0, version },
    });
    this._resetStallTimer();
    const destDir = this.downloadDir
      || (this.app && typeof this.app.getPath === 'function' ? this.app.getPath('userData') : require('os').tmpdir());
    const destPath = path.join(destDir, 'pending', asset.fileName);
    try {
      const apiUrl = await this.resolveApiAssetUrlImpl(asset.url).catch(() => '');
      const candidates = FD.buildCandidates(asset.url, net, apiUrl);
      this.log(`patch download start size=${asset.size} parts=${net.concurrency} candidates=${candidates.length}`);
      const res = await this.fastDownloadImpl({
        assetUrl: asset.url,
        destPath,
        size: asset.size,
        sha512: asset.sha512,
        net,
        candidates,
        onProgress: (p) => this._onProgress(p),
      });
      const patchBuf = fs.readFileSync(res.path);
      const asarBuf = PU.inflateAndVerifyPatch(patchBuf, patch);
      const newAsarPath = path.join(destDir, 'pending', 'app.asar.new');
      fs.writeFileSync(newAsarPath, asarBuf);
      this._clearStallTimer();
      this._patchApplyPayload = {
        newAsarPath,
        asarSha512: patch.asarSha512,
      };
      this._downloadedPath = newAsarPath;
      this.log(`patch download done size=${asarBuf.length} source=${res.source && res.source.id}`);
      this._emit({
        status: 'downloaded',
        version,
        percent: 100,
        downloadedAt: Date.now(),
        error: '',
        errorKind: '',
        downloadSource: res.source,
        downloadEngine: 'multi-range',
        downloadKind: 'patch',
        updateKind: 'patch',
        bytesPerSecond: res.speedBps,
        transferred: res.size,
        total: res.size,
        patchInfo: { size: res.size, asarSize: asarBuf.length, version },
      });
      return res;
    } catch (err) {
      this._clearStallTimer();
      this.log(`patch download failed, fallback to full installer: ${(err && err.message) || err}`);
      // 补丁失败不阻断用户：自动回退完整安装包
      const fullInfo = this._fullInfo || this._availableInfo || info;
      const fullAsset = FD.extractExeAsset(fullInfo, this.feed);
      if (fullAsset && fullAsset.url) {
        this._emit({ updateKind: 'full', patchInfo: null, error: '', errorKind: '' });
        return this._startFullDownload(fullInfo);
      }
      if (this.state.status !== 'error') this._handleError(err);
      return null;
    }
  }

  async _startFullDownload(info) {
    const asset = info ? FD.extractExeAsset(info, this.feed) : null;
    if (this.fastDownloadImpl && asset && asset.url) {
      const net = this.store.getSettingsInternal().updateNet;
      const version = (info && info.version) || this.state.version;
      this._emit({ status: 'downloading', percent: 0, error: '', errorKind: '', version, downloadEngine: 'multi-range', updateKind: 'full', downloadKind: 'full', patchInfo: null });
      this._resetStallTimer();
      try {
        const apiUrl = await this.resolveApiAssetUrlImpl(asset.url).catch(() => '');
        const candidates = FD.buildCandidates(asset.url, net, apiUrl);
        this.log(`fast download start mode=${net.mode} parts=${net.concurrency} candidates=${candidates.length}`);
        const destDir = this.downloadDir
          || (this.app && typeof this.app.getPath === 'function' ? this.app.getPath('userData') : require('os').tmpdir());
        const destPath = path.join(destDir, 'pending', asset.fileName);
        const res = await this.fastDownloadImpl({
          assetUrl: asset.url,
          destPath,
          size: asset.size,
          sha512: asset.sha512,
          net,
          candidates,
          onProgress: (p) => this._onProgress(p),
        });
        this._clearStallTimer();
        this._downloadedPath = res.path;
        this.log(`fast download done source=${res.source && res.source.id} speed=${res.speedBps}B/s parts=${res.parts}`);
        this._emit({
          status: 'downloaded',
          version,
          percent: 100,
          downloadedAt: Date.now(),
          error: '',
          errorKind: '',
          downloadSource: res.source,
          downloadEngine: res.engine,
          downloadKind: 'full',
          updateKind: 'full',
          patchInfo: null,
          bytesPerSecond: res.speedBps,
          transferred: res.size,
          total: res.size,
        });
        return res;
      } catch (err) {
        this._clearStallTimer();
        if (this.state.status !== 'error') this._handleError(err);
        return null;
      }
    }
    if (!this.autoUpdater) return;
    this._emit({ status: 'downloading', percent: 0, downloadKind: 'full', updateKind: 'full', patchInfo: null });
    this._resetStallTimer();
    try {
      await this.autoUpdater.downloadUpdate();
      this._clearStallTimer();
    } catch (err) {
      this._clearStallTimer();
      if (this.state.status !== 'error') this._handleError(err);
    }
  }

  async check({ manual = true } = {}) {
    if (!this.isEnabled()) {
      this._emit({ status: 'disabled', manual });
      return this.getState();
    }
    if (this.state.status === 'checking' || this.state.status === 'downloading') return this.getState();
    if (!manual && (this.state.status === 'downloaded' || this.state.status === 'available')) return this.getState();
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this._emit({ status: 'checking', manual, error: '', errorKind: '' });
    let timeout = null;
    try {
      // 优先用加速检查通道（可走镜像/代理读取 latest.yml），失败再回退 electron-updater
      let fastDone = false;
      if (this.fastFetchImpl && this.fastDownloadImpl) {
        const latest = await Promise.race([
          Promise.resolve(this.fastFetchImpl({ feed: this.feed, net: this.store.getSettingsInternal().updateNet })),
          new Promise((_, reject) => {
            timeout = setTimeout(() => reject(new Error('ETIMEDOUT check timeout')), this.checkTimeoutMs);
          }),
        ]);
        if (latest && latest.version) {
          fastDone = true;
          const cur = this.app.getVersion();
          if (compareVersions(latest.version, cur) <= 0) {
            this.log(`fast check no update (latest=${latest.version})`);
            this._emit({ status: 'not-available', version: cur, checkedAt: Date.now(), percent: 0 });
          } else {
            const info = {
              version: latest.version,
              releaseName: `v${latest.version}`,
              releaseNotes: '',
              releaseDate: '',
              files: [latest.asset],
              kind: 'full',
            };
            this._fullInfo = info;
            const resolved = await this._tryResolvePatch(latest.version);
            if (resolved) {
              info.kind = 'patch';
              info.patch = resolved.patch;
              info.patchAsset = resolved.asset;
              this.log(`fast check update available ${latest.version} via patch (${resolved.asset.size} bytes)`);
              this._availableInfo = info;
              this._emit({
                status: 'available',
                version: latest.version,
                releaseName: info.releaseName,
                percent: 0,
                error: '',
                errorKind: '',
                updateKind: 'patch',
                patchInfo: { size: resolved.asset.size || 0, asarSize: resolved.patch.asarSize || 0, version: latest.version },
              });
            } else {
              this.log(`fast check update available ${latest.version} via full installer`);
              this._availableInfo = info;
              this._emit({ status: 'available', version: latest.version, releaseName: info.releaseName, percent: 0, error: '', errorKind: '', updateKind: 'full', patchInfo: null });
            }
            this._startDownload(info).catch(() => {});
          }
        }
      }
      if (!fastDone) {
        if (timeout) { clearTimeout(timeout); timeout = null; }
        await Promise.race([
          Promise.resolve(this.autoUpdater.checkForUpdates()),
          new Promise((_, reject) => {
            timeout = setTimeout(() => reject(new Error('ETIMEDOUT check timeout')), this.checkTimeoutMs);
          }),
        ]);
      }
    } catch (err) {
      // 网络挂起超时或某些错误不会触发 error 事件，这里兜底
      if (this.state.status === 'checking') this._handleError(err);
    } finally {
      if (timeout) clearTimeout(timeout);
    }
    return this.getState();
  }

  async download() {
    if (!this.isEnabled()) return this.getState();
    if (this.state.status === 'downloading' || this.state.status === 'downloaded') return this.getState();
    if (this.state.status !== 'available' && this.state.status !== 'error') return this.getState();
    await this._startDownload(this._availableInfo);
    return this.getState();
  }

  install() {
    if (!this.isEnabled() || this.state.status !== 'downloaded') return false;
    try {
      if (this.state.downloadKind === 'patch' && this.patchApplyImpl && this._patchApplyPayload) {
        this.log('apply incremental patch ' + this._patchApplyPayload.newAsarPath);
        this.patchApplyImpl(this._patchApplyPayload);
        return true;
      }
      if (this.installRunner && this._downloadedPath) {
        this.log('launch installer ' + this._downloadedPath);
        this.installRunner(this._downloadedPath);
        return true;
      }
      this.log('quitAndInstall');
      this.autoUpdater.quitAndInstall(false, true);
      return true;
    } catch (err) {
      this._handleError(err);
      return false;
    }
  }

  /** 更新网络设置立即生效，并返回当前状态 */
  setNetConfig(net) {
    this.store.updateSettings({ updateNet: net });
    this._lastProbe = null;
    return this.getState();
  }

  /** 并发测速各候选通道，返回按速度排序的结果，供界面一键择优 */
  async probeSources() {
    const net = this.store.getSettingsInternal().updateNet;
    let assetUrl = (this._fullInfo && FD.extractExeAsset(this._fullInfo, this.feed).url) || '';
    if (!assetUrl) {
      try {
        const latest = this.fastFetchImpl
          ? await this.fastFetchImpl({ feed: this.feed, net })
          : await FD.fetchLatestRelease({ feed: this.feed, net });
        if (latest && latest.asset) assetUrl = latest.asset.url;
      } catch (_) {
        /* ignore */
      }
    }
    if (!assetUrl) {
      assetUrl = `https://github.com/${this.feed.owner}/${this.feed.repo}/releases/latest/download/fillhero-wps-autofill-setup-latest.exe`;
    }
    const apiUrl = await this.resolveApiAssetUrlImpl(assetUrl).catch(() => '');
    // 测速始终展示全部候选通道，便于用户一键挑选最优镜像（不受当前选定模式限制）
    const candidates = FD.buildCandidates(assetUrl, { ...net, mode: 'auto' }, apiUrl);
    const sel = await this.probeImpl(candidates, { proxy: net.proxy, insecure: net.insecure });
    this._lastProbe = {
      at: Date.now(),
      assetUrl,
      best: sel.best || null,
      results: (sel.results || []).map((r) => ({
        id: r.id,
        label: r.label,
        url: r.url,
        ok: !!r.ok,
        speedBps: Number(r.speedBps) || 0,
        bytes: Number(r.bytes) || 0,
        durationMs: Number(r.durationMs) || 0,
        error: r.error || '',
      })),
    };
    return { net, ...this._lastProbe };
  }

  dispose() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this._clearStallTimer();
    const au = this.autoUpdater;
    if (this.bound && au) {
      au.removeListener('checking-for-update', this._onChecking);
      au.removeListener('update-available', this._onAvailable);
      au.removeListener('update-not-available', this._onNotAvailable);
      au.removeListener('download-progress', this._onProgress);
      au.removeListener('update-downloaded', this._onDownloaded);
      au.removeListener('error', this._onError);
      this.bound = false;
    }
  }
}

module.exports = { UpdateManager, UPDATE_FEED, releasePageUrl, latestReleaseUrl, classifyUpdateError, normalizeNotes, compareVersions };
