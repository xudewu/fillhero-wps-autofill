'use strict';

const http = require('http');
const crypto = require('crypto');
const { makeError } = require('./wps');

const AUTH_TIMEOUT_MS = 5 * 60 * 1000;

function pageHtml({ ok, title, message }) {
  const accent = ok ? '#0FA97F' : '#E5484D';
  const icon = ok
    ? '<path d="M22 30.5L28.5 37L42 23" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>'
    : '<path d="M24 17V31M24 38V39" stroke="#fff" stroke-width="5" stroke-linecap="round"/>';
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>
  *{box-sizing:border-box} body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#f2f6fc;font-family:"Microsoft YaHei UI","Segoe UI",sans-serif;color:#16294a}
  .card{width:min(480px,92vw);background:#fff;border-radius:24px;padding:44px 40px;box-shadow:0 24px 60px rgba(22,41,74,.14);text-align:center}
  .badge{width:64px;height:64px;border-radius:20px;background:${accent};display:flex;align-items:center;justify-content:center;margin:0 auto 22px}
  h1{font-size:22px;margin:0 0 10px} p{font-size:14px;line-height:1.8;color:#5b6b85;margin:0 0 22px}
  .brand{font-size:12px;color:#93a1b8;letter-spacing:.08em} .tip{display:inline-block;background:#f4f8ff;color:#2f6bff;border-radius:999px;padding:7px 16px;font-size:13px;font-weight:600}
</style></head><body><div class="card"><div class="badge"><svg width="48" height="48" viewBox="0 0 48 48" fill="none">${icon}</svg></div>
<h1>${title}</h1><p>${message}</p><div class="tip">${ok ? '现在可以关闭此页面，返回「填表侠」' : '请关闭此页面，回到「填表侠」重试'}</div><div style="margin-top:26px" class="brand">填表侠 · WPS 自动填表助手</div></div></body></html>`;
}

function isLoopbackHost(hostname) {
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1' || hostname === '[::1]';
}

class AuthManager {
  constructor({ store, wps, openExternal }) {
    this.store = store;
    this.wps = wps;
    this.openExternal = openExternal;
    this.pending = null;
  }

  _cleanup() {
    const p = this.pending;
    this.pending = null;
    if (!p) return;
    if (p.timer) clearTimeout(p.timer);
    if (p.server) {
      const srv = p.server;
      try {
        srv.close();
      } catch (_) {
        /* ignore */
      }
      try {
        if (typeof srv.closeIdleConnections === 'function') srv.closeIdleConnections();
      } catch (_) {
        /* ignore */
      }
      // 延迟强制关闭，保证当前回调响应能正常写回浏览器
      const timer = setTimeout(() => {
        try {
          if (typeof srv.closeAllConnections === 'function') srv.closeAllConnections();
        } catch (_) {
          /* ignore */
        }
      }, 800);
      if (timer.unref) timer.unref();
    }
  }

  _reject(err) {
    const p = this.pending;
    if (!p) return;
    this._cleanup();
    p.reject(err);
  }

  _startServer(redirect, state) {
    return new Promise((resolve, reject) => {
      const port = Number(redirect.port) || (redirect.protocol === 'https:' ? 443 : 80);
      const server = http.createServer(async (req, res) => {
        let url;
        try {
          url = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
        } catch (_) {
          res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Bad Request');
          return;
        }
        if (url.pathname !== redirect.pathname) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Not Found');
          return;
        }
        const send = (status, html) => {
          res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(html);
        };
        const err = url.searchParams.get('error');
        const errDesc = url.searchParams.get('error_description') || '';
        if (err) {
          const msg = `授权未完成：${errDesc || err}`;
          if (this.pending) this._reject(makeError('auth', msg));
          send(400, pageHtml({ ok: false, title: '授权未完成', message: 'WPS 返回了授权错误，请回到软件查看详情并重试。' }));
          return;
        }
        const code = url.searchParams.get('code');
        const returnedState = url.searchParams.get('state');
        if (!code) {
          send(400, pageHtml({ ok: false, title: '缺少授权码', message: '回调地址里没有 code 参数，请回到软件重新发起授权。' }));
          return;
        }
        if (!this.pending || returnedState !== state) {
          send(400, pageHtml({ ok: false, title: '授权校验失败', message: 'state 参数不匹配，可能是授权请求已过期。请回到软件重新发起授权。' }));
          return;
        }
        try {
          await this._complete(code);
          send(200, pageHtml({ ok: true, title: 'WPS 授权成功', message: '账号已成功连接，回到填表侠即可生成模板并自动回填在线表格。' }));
        } catch (e) {
          send(400, pageHtml({ ok: false, title: '获取授权凭证失败', message: '授权码已收到，但换取访问凭证失败。请回到软件查看错误提示后重试。' }));
        }
      });
      server.on('error', (err) => {
        if (err && err.code === 'EADDRINUSE') {
          reject(
            makeError(
              'config',
              `回调端口 ${port} 已被占用。请关闭占用该端口的程序，或在 WPS 开发者后台与软件设置中同时修改回调地址（例如改为 http://127.0.0.1:53683/callback）。`
            )
          );
        } else {
          reject(makeError('config', `无法启动本地授权回调服务：${err.message}`));
        }
      });
      server.listen(port, redirect.hostname === 'localhost' ? '127.0.0.1' : redirect.hostname, () => resolve(server));
    });
  }

  async begin() {
    if (this.pending) {
      // 重新发起：取消旧请求
      this.cancel('已发起新的授权');
    }
    this.wps.assertCredentials();
    const settings = this.store.getSettingsInternal();
    let redirect;
    try {
      redirect = new URL(settings.redirectUri);
    } catch (_) {
      throw makeError('config', '回调地址格式不正确，请填写完整的 http(s) 地址，例如 http://127.0.0.1:53682/callback');
    }
    if (redirect.protocol !== 'http:' && redirect.protocol !== 'https:') {
      throw makeError('config', '回调地址必须以 http:// 或 https:// 开头。');
    }
    if (redirect.hash) throw makeError('config', '回调地址不能包含 # 片段，请修改后重试。');

    const state = crypto.randomBytes(16).toString('hex');
    const authUrl = this.wps.buildAuthUrl(state);
    const loopback = redirect.protocol === 'http:' && isLoopbackHost(redirect.hostname);

    let server = null;
    if (loopback) {
      server = await this._startServer(redirect, state);
    }

    let resolveFn;
    let rejectFn;
    const promise = new Promise((resolve, reject) => {
      resolveFn = resolve;
      rejectFn = reject;
    });
    // 防止回调早于 wait() 时出现未处理的 Promise 拒绝
    promise.catch(() => {});

    const timer = setTimeout(() => {
      this._reject(makeError('auth', '授权超时（5 分钟），请重新点击「授权登录」。'));
    }, AUTH_TIMEOUT_MS);
    this.pending = {
      state,
      redirectUri: settings.redirectUri,
      authUrl,
      loopback,
      server,
      resolve: resolveFn,
      reject: rejectFn,
      promise,
      timer,
    };

    let openError = '';
    try {
      await this.openExternal(authUrl);
    } catch (err) {
      // 浏览器没打开时不终止流程：界面会展示授权链接，可手动复制到浏览器打开
      openError = err && err.message ? err.message : String(err);
    }
    return { authUrl, state, redirectUri: settings.redirectUri, loopback, openError };
  }

  async wait() {
    if (this.pending) return this.pending.promise;
    const pub = this.store.getAuthPublic();
    if (pub.authorized) return pub;
    throw makeError('auth', '当前没有正在进行的授权，请重新点击「授权登录」。');
  }

  async start() {
    await this.begin();
    return this.wait();
  }

  async _complete(code) {
    const p = this.pending;
    if (!p) throw makeError('auth', '当前没有正在进行的授权请求。');
    // 先阻止重复回调
    if (p.completing) throw makeError('auth', '授权正在处理中，请稍候。');
    p.completing = true;
    try {
      const auth = await this.wps.exchangeCode(code, p.redirectUri);
      this.store.addHistory({
        type: 'auth',
        status: 'success',
        schemeId: '',
        schemeName: 'WPS 授权',
        summary: '完成 WPS 账号授权',
        detail: p.redirectUri,
      });
      this._cleanup();
      p.resolve(auth);
      return auth;
    } catch (err) {
      this._cleanup();
      p.reject(err);
      throw err;
    }
  }

  extractCode(input) {
    const raw = String(input || '').trim();
    if (!raw) return { code: '', state: '' };
    if (/^https?:\/\//i.test(raw)) {
      try {
        const u = new URL(raw);
        return { code: u.searchParams.get('code') || '', state: u.searchParams.get('state') || '' };
      } catch (_) {
        return { code: '', state: '' };
      }
    }
    if (raw.includes('code=')) {
      const q = new URLSearchParams(raw.replace(/^\?/, ''));
      return { code: q.get('code') || '', state: q.get('state') || '' };
    }
    return { code: raw, state: '' };
  }

  async submitCallback(input) {
    const p = this.pending;
    if (!p) throw makeError('auth', '当前没有等待完成的授权，请先点击「授权登录」。');
    const { code, state } = this.extractCode(input);
    if (!code) {
      throw makeError('config', '没有识别到授权码。请粘贴浏览器地址栏里完整的回调地址（包含 code=...），或只粘贴 code 的值。');
    }
    if (state && state !== p.state) {
      throw makeError('config', '回调地址中的 state 与本次授权不一致，请重新复制浏览器地址栏里的完整回调地址。');
    }
    return this._complete(code);
  }

  cancel(reason = '已取消授权') {
    if (!this.pending) return;
    this._reject(makeError('auth', reason));
  }
}

module.exports = { AuthManager, isLoopbackHost };
