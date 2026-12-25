'use strict';

/**
 * 检查更新 / 自动更新。
 * 基于 electron-updater（GitHub Releases 作为更新源），状态机与 IO 解耦，便于单元测试。
 */

const UPDATE_FEED = {
  provider: 'github',
  owner: 'xudewu',
  repo: 'fillhero-wps-autofill',
};

function releasePageUrl(feed = UPDATE_FEED) {
  return `https://github.com/${feed.owner}/${feed.repo}/releases`;
}

function latestReleaseUrl(feed = UPDATE_FEED) {
  return `https://github.com/${feed.owner}/${feed.repo}/releases/latest`;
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
  constructor({ app, store, autoUpdater, onStatus, log, autoDelayMs = 6000, checkTimeoutMs = 30000, downloadStallMs = 120000, feed = UPDATE_FEED }) {
    this.app = app;
    this.store = store;
    this.autoUpdater = autoUpdater || null;
    this.onStatus = onStatus || (() => {});
    this.log = log || (() => {});
    this.autoDelayMs = autoDelayMs;
    this.checkTimeoutMs = checkTimeoutMs;
    this.downloadStallMs = downloadStallMs;
    this.feed = feed;
    this.timer = null;
    this.stallTimer = null;
    this.bound = false;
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
      this._emit({
        status: 'available',
        version,
        releaseName: (info && info.releaseName) || '',
        releaseNotes: normalizeNotes(info && info.releaseNotes),
        releaseDate: (info && info.releaseDate) || '',
        percent: 0,
        error: '',
        errorKind: '',
      });
      // 发现新版本后自动在后台下载
      this._startDownload().catch(() => {});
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

  async _startDownload() {
    if (!this.autoUpdater) return;
    this._emit({ status: 'downloading', percent: 0 });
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
      await Promise.race([
        Promise.resolve(this.autoUpdater.checkForUpdates()),
        new Promise((_, reject) => {
          timeout = setTimeout(() => reject(new Error('ETIMEDOUT check timeout')), this.checkTimeoutMs);
        }),
      ]);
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
    await this._startDownload();
    return this.getState();
  }

  install() {
    if (!this.isEnabled() || this.state.status !== 'downloaded') return false;
    try {
      this.log('quitAndInstall');
      this.autoUpdater.quitAndInstall(false, true);
      return true;
    } catch (err) {
      this._handleError(err);
      return false;
    }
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

module.exports = { UpdateManager, UPDATE_FEED, releasePageUrl, latestReleaseUrl, classifyUpdateError, normalizeNotes };
