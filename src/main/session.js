'use strict';

/**
 * 个人金山文档「内嵌登录 + 持久化会话」管理。
 *
 * 用户只需在软件内嵌浏览器里扫码/登录一次个人金山文档，Cookie 由 Electron
 * 持久化分区（persist:fillhero-kdocs）保存在本机；之后 WpsClient 复用该会话
 * 调用网页端接口，无需复制代码、新建脚本或生成令牌。
 *
 * 首次接入真实账号时，内嵌窗口会注入只读网络探针，记录网页自身发出的
 * 读写接口请求（URL / 方法 / 关键请求头 / 请求体 / 响应摘要），导出为日志，
 * 供把接口层精确对齐到当前线上版本。
 */

const fs = require('fs');
const path = require('path');
const { BrowserWindow, session } = require('electron');

const PARTITION = 'persist:fillhero-kdocs';
const KDocs_ORIGIN = 'https://www.kdocs.cn';
const LOGIN_URL = 'https://www.kdocs.cn/';

/** 判定个人账号已登录的 Cookie 名称线索（可按真实账号补充） */
const LOGIN_COOKIE_HINTS = [
  'wps_sid',
  'kdocs_sid',
  'KDOCS_SESSION',
  'wps_uid',
  'uid',
  'wpstoken',
  'kdocs_token',
  'sessionid',
  'sid',
];

/** 只记录与表格数据读写相关的接口，避免日志被埋点淹没 */
const API_HINTS = ['/api/', '/cgi-bin/', '/v3/', '/ksheet', '/sheet', '/drive', '/office', '/pool'];

const PROBE_SCRIPT = `(() => {
  if (window.__fillheroProbeInstalled) return true;
  window.__fillheroProbeInstalled = true;
  window.__fillheroProbe = [];
  const HINTS = ${JSON.stringify(API_HINTS)};
  const MAX = 600;
  function push(rec) {
    try {
      if (window.__fillheroProbe.length >= MAX) return;
      const url = String(rec.url || '');
      if (!HINTS.some((h) => url.indexOf(h) !== -1)) return;
      if (/\.(png|jpg|jpeg|gif|svg|css|js|woff2?|ico)(\\?|$)/i.test(url)) return;
      window.__fillheroProbe.push(rec);
    } catch (e) {}
  }
  function summarise(body) {
    if (body == null) return '';
    try {
      const s = typeof body === 'string' ? body : JSON.stringify(body);
      return String(s).slice(0, 3000);
    } catch (e) {
      return '[unserializable]';
    }
  }
  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = function (input, init) {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      const method = (init && init.method) || (input && input.method) || 'GET';
      const headers = (init && init.headers) || (input && input.headers) || {};
      let headerObj = {};
      try {
        if (headers && typeof headers.forEach === 'function') headers.forEach((v, k) => { headerObj[k] = v; });
        else if (headers && typeof headers === 'object') headerObj = Object.assign({}, headers);
      } catch (e) {}
      const body = summarise(init && init.body);
      return origFetch.apply(this, arguments).then((res) => {
        let clone = null;
        try { clone = res.clone(); } catch (e) {}
        push({ via: 'fetch', url, method, headers: headerObj, body, status: res.status });
        if (clone) {
          clone.text().then((txt) => {
            const arr = window.__fillheroProbe;
            for (let i = arr.length - 1; i >= 0; i--) {
              if (arr[i].via === 'fetch' && arr[i].url === url && arr[i].response === undefined) {
                arr[i].response = String(txt || '').slice(0, 4000);
                break;
              }
            }
          }).catch(() => {});
        }
        return res;
      }, (err) => {
        push({ via: 'fetch', url, method, headers: headerObj, body, error: String(err && err.message || err) });
        throw err;
      });
    };
  }
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__fhMethod = method;
    this.__fhUrl = url;
    return origOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function (body) {
    const xhr = this;
    const rec = {
      via: 'xhr',
      url: String(xhr.__fhUrl || ''),
      method: String(xhr.__fhMethod || 'GET'),
      body: summarise(body),
    };
    xhr.addEventListener('load', () => {
      rec.status = xhr.status;
      try { rec.response = String(xhr.responseText || '').slice(0, 4000); } catch (e) {}
      push(rec);
    });
    xhr.addEventListener('error', () => { rec.error = 'network error'; push(rec); });
    return origSend.apply(this, arguments);
  };
  return true;
})()`;

function domainMatches(cookieDomain, target) {
  const d = String(cookieDomain || '').replace(/^\./, '').toLowerCase();
  return d === target || d.endsWith('.' + target);
}

class KdocsSession {
  constructor({ userDataDir, onStateChange, onProbe } = {}) {
    this.userDataDir = userDataDir;
    this.onStateChange = onStateChange || (() => {});
    this.onProbe = onProbe || (() => {});
    this.ses = session.fromPartition(PARTITION);
    this.probeEnabled = true;
    this.probeRecords = [];
    this.windows = new Set();
    this._loggedIn = false;
    this._cookieListener = null;
    this.probeFile = path.join(userDataDir || process.cwd(), 'logs', 'kdocs-probe.jsonl');
    this._init();
  }

  _init() {
    this._cookieListener = (event, cookie, cause, removed) => {
      if (!removed && domainMatches(cookie.domain, 'kdocs.cn')) {
        const now = this.isLoggedInSync();
        if (now && !this._loggedIn) {
          this._loggedIn = true;
          this.closeLoginWindows();
          this.onStateChange(this.getState());
        }
      }
    };
    this.ses.cookies.on('changed', this._cookieListener);
    this.getCookies().then((cookies) => {
      this._loggedIn = this._checkCookies(cookies);
      this.onStateChange(this.getState());
    }).catch(() => {});
  }

  async getCookies(url = KDocs_ORIGIN) {
    try {
      return await this.ses.cookies.get({ url }) || [];
    } catch (_) {
      try {
        return await this.ses.cookies.get({}) || [];
      } catch (__) {
        return [];
      }
    }
  }

  _checkCookies(cookies) {
    const hints = LOGIN_COOKIE_HINTS.map((h) => h.toLowerCase());
    return (cookies || []).some((c) => {
      if (!domainMatches(c.domain, 'kdocs.cn') && !domainMatches(c.domain, 'wps.cn')) return false;
      if (!hints.includes(String(c.name || '').toLowerCase())) return false;
      const v = String(c.value || '');
      return v.length >= 6 && !/^(0|false|null|undefined|deleted)$/i.test(v);
    });
  }

  async isLoggedIn() {
    const cookies = await this.getCookies();
    this._loggedIn = this._checkCookies(cookies);
    return this._loggedIn;
  }

  isLoggedInSync() {
    // 供 cookie 变更回调里快速判断；异步结果随后校正
    return this._loggedIn;
  }

  async getCookieHeader(url = KDocs_ORIGIN) {
    const cookies = await this.getCookies(url);
    const map = new Map();
    for (const c of cookies) {
      if (!domainMatches(c.domain, 'kdocs.cn')) continue;
      map.set(c.name, c.value);
    }
    return Array.from(map.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
  }

  getState() {
    return {
      loggedIn: !!this._loggedIn,
      partition: PARTITION,
      loginUrl: LOGIN_URL,
      probeCount: this.probeRecords.length,
    };
  }

  _createWindow(url, { width = 1180, height = 800, title = '登录个人金山文档' } = {}) {
    const win = new BrowserWindow({
      width,
      height,
      minWidth: 900,
      minHeight: 620,
      show: true,
      title,
      backgroundColor: '#FFFFFF',
      autoHideMenuBar: true,
      webPreferences: {
        partition: PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: false,
      },
    });
    this.windows.add(win);
    win.on('closed', () => {
      this.windows.delete(win);
    });
    const attach = () => {
      if (this.probeEnabled) {
        win.webContents.executeJavaScript(PROBE_SCRIPT).catch(() => {});
      }
      this.scheduleProbeDrain(win);
    };
    win.webContents.on('did-finish-load', attach);
    win.webContents.on('did-navigate-in-page', attach);
    win.loadURL(url).catch(() => {});
    return win;
  }

  /** 打开内嵌登录窗口，用户扫码/登录一次即可 */
  startLogin() {
    const existing = Array.from(this.windows).find((w) => !w.isDestroyed());
    if (existing) {
      existing.focus();
      return existing;
    }
    return this._createWindow(LOGIN_URL);
  }

  /** 打开目标在线表格，触发页面自身的数据请求以便采集真实接口 */
  openSheetForProbe(linkUrl) {
    const url = String(linkUrl || '').trim();
    if (!/^https?:\/\//i.test(url)) throw new Error('请填写有效的在线表格链接（https://www.kdocs.cn/l/...）。');
    return this._createWindow(url, { title: '采集表格接口（可关闭）' });
  }

  closeLoginWindows() {
    for (const w of Array.from(this.windows)) {
      if (!w.isDestroyed()) w.close();
    }
    this.windows.clear();
  }

  scheduleProbeDrain(win) {
    setTimeout(() => this.drainProbe(win).catch(() => {}), 2500);
    setTimeout(() => this.drainProbe(win).catch(() => {}), 8000);
  }

  async drainProbe(win) {
    if (!win || win.isDestroyed()) return [];
    let list = [];
    try {
      list = await win.webContents.executeJavaScript('window.__fillheroProbe ? window.__fillheroProbe.splice(0) : []') || [];
    } catch (_) {
      return [];
    }
    if (!Array.isArray(list) || !list.length) return [];
    this.probeRecords.push(...list);
    this._writeProbe(list);
    this.onProbe(list);
    this.onStateChange(this.getState());
    return list;
  }

  _writeProbe(list) {
    try {
      fs.mkdirSync(path.dirname(this.probeFile), { recursive: true });
      const lines = list.map((r) => JSON.stringify({ t: new Date().toISOString(), ...r })).join('\n') + '\n';
      fs.appendFileSync(this.probeFile, lines, 'utf8');
    } catch (_) {
      /* ignore */
    }
  }

  getProbeSummary() {
    const seen = new Set();
    const endpoints = [];
    for (const r of this.probeRecords) {
      let pathname = '';
      try {
        pathname = new URL(r.url).pathname;
      } catch (_) {
        pathname = String(r.url || '').slice(0, 120);
      }
      const key = `${r.method || ''} ${pathname}`;
      if (seen.has(key)) continue;
      seen.add(key);
      endpoints.push({
        method: r.method || 'GET',
        url: String(r.url || '').slice(0, 400),
        pathname,
        status: r.status,
        hasBody: !!r.body,
        bodySample: String(r.body || '').slice(0, 240),
        responseSample: String(r.response || '').slice(0, 300),
      });
    }
    return { file: this.probeFile, total: this.probeRecords.length, endpoints };
  }

  /** 退出登录：清除持久化会话 Cookie */
  async logout() {
    this.closeLoginWindows();
    try {
      const cookies = await this.getCookies();
      for (const c of cookies) {
        if (!domainMatches(c.domain, 'kdocs.cn')) continue;
        const url = `https://${String(c.domain).replace(/^\./, '')}${c.path || '/'}`;
        await this.ses.cookies.remove(url, c.name).catch(() => {});
      }
    } catch (_) {
      /* ignore */
    }
    this._loggedIn = false;
    this.onStateChange(this.getState());
    return this.getState();
  }

  dispose() {
    if (this._cookieListener) {
      try {
        this.ses.cookies.off('changed', this._cookieListener);
      } catch (_) {
        /* ignore */
      }
      this._cookieListener = null;
    }
    this.closeLoginWindows();
  }
}

module.exports = { KdocsSession, PARTITION, LOGIN_COOKIE_HINTS, PROBE_SCRIPT };
