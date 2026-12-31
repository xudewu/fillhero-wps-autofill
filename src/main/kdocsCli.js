'use strict';

/**
 * 金山文档官方 kdocs-cli 桥接层。
 * - 认证：官方 `kdocs-cli auth login`（仅支持 WPS 个人账号 OAuth 授权），Token 由官方 CLI 直接写入 Windows 系统密钥链（凭据管理器），软件全程不接触明文 Token。
 * - 调用：通过子进程调用官方 CLI，参数经 stdin 传入 JSON（避免命令行长度限制与转义问题），stdout 解析单行/多行 JSON。
 * - 分发：安装包通过 extraResources 内置官方原版 exe；若本机缺失（如开发环境直接 npm start），自动从金山官方 CDN 下载固定版本并做双重 SHA256 校验。
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { execFile, spawn } = require('child_process');
const { makeError } = require('./errors');

const CLI_VERSION = '2.10.4';
const CLI_ZIP_URL = `https://wpsai.wpscdn.cn/skillhub/pro/v${CLI_VERSION}/releases/kdocs-cli-${CLI_VERSION}-windows-amd64.zip`;
const CLI_ZIP_SHA256 = '0783d76d2e617c9dacb27fb2ba4d2774c032ea9c068d92cc196e44f4f0476b2b';
const CLI_EXE_SHA256 = '4a00fb17e2f27a6541858f77e3befbed8c76dbc11a4a994914b6ccec5e6b09a2';

const DEFAULT_CLI_SPEC = {
  version: CLI_VERSION,
  zipUrl: CLI_ZIP_URL,
  zipSha256: CLI_ZIP_SHA256,
  exeSha256: CLI_EXE_SHA256,
};

/**
 * 读取可选的外部 CLI 版本配置文件（用于官方升级组件版本而无需改代码重发软件）。
 * 路径优先级：环境变量 FILLHERO_KDOCS_CLI_SPEC 指向的 JSON > <userDataDir>/kdocs-cli-config.json。
 * 安全约束：自定义版本必须显式提供 64 位 zipSha256 与 exeSha256 且 zipUrl 为 https；
 * 缺哈希或格式非法一律回退内置默认版本，并在状态中给出警告说明，绝不下载未校验的二进制。
 */
function loadCliSpec(userDataDir, env = process.env) {
  const configFile = (env.FILLHERO_KDOCS_CLI_SPEC && String(env.FILLHERO_KDOCS_CLI_SPEC).trim())
    || (userDataDir ? path.join(userDataDir, 'kdocs-cli-config.json') : '');
  if (!configFile || !fs.existsSync(configFile)) {
    return { spec: { ...DEFAULT_CLI_SPEC }, source: 'default', configFile: configFile || '', warning: '' };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(configFile, 'utf8'));
    const version = String(raw.version || '').trim();
    const zipUrl = String(raw.zipUrl || '').trim() || `https://wpsai.wpscdn.cn/skillhub/pro/v${version}/releases/kdocs-cli-${version}-windows-amd64.zip`;
    const zipSha256 = String(raw.zipSha256 || '').trim().toLowerCase();
    const exeSha256 = String(raw.exeSha256 || '').trim().toLowerCase();
    if (!/^\d+\.\d+\.\d+$/.test(version)) {
      throw new Error('version 必须是形如 2.10.4 的版本号');
    }
    if (!/^https:\/\//i.test(zipUrl)) {
      throw new Error('zipUrl 必须是 https 地址');
    }
    if (!/^[0-9a-f]{64}$/.test(zipSha256) || !/^[0-9a-f]{64}$/.test(exeSha256)) {
      throw new Error('自定义组件版本必须同时提供有效的 zipSha256 和 exeSha256（64 位十六进制），缺失或不正确已回退内置安全版本');
    }
    return { spec: { version, zipUrl, zipSha256, exeSha256 }, source: 'override', configFile, warning: '' };
  } catch (err) {
    return {
      spec: { ...DEFAULT_CLI_SPEC },
      source: 'default',
      configFile,
      warning: `组件配置文件 ${path.basename(configFile)} 未生效（${err.message || err}），已使用内置默认 v${CLI_VERSION}。`,
    };
  }
}

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/** 无代理环境变量（避免宿主终端里残留的本地代理端口导致 CLI 网络失败） */
function cleanChildEnv(base = process.env) {
  const env = { ...base };
  for (const k of ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy', 'ALL_PROXY', 'all_proxy']) {
    delete env[k];
  }
  return env;
}

/** 从单文件 zip 中提取 kdocs-cli.exe（纯 Node 实现，无需第三方解压依赖） */
function extractExeFromZip(zipBuf) {
  // 从尾部找 EOCD (0x06054b50)
  let eocd = -1;
  const minPos = Math.max(0, zipBuf.length - 65557);
  for (let i = zipBuf.length - 22; i >= minPos; i--) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('下载的 kdocs-cli 压缩包格式无效（缺少 ZIP 目录）。');
  const count = zipBuf.readUInt16LE(eocd + 10);
  let ptr = zipBuf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    if (zipBuf.readUInt32LE(ptr) !== 0x02014b50) break;
    const method = zipBuf.readUInt16LE(ptr + 10);
    const compSize = zipBuf.readUInt32LE(ptr + 20);
    const uncompSize = zipBuf.readUInt32LE(ptr + 24);
    const nameLen = zipBuf.readUInt16LE(ptr + 28);
    const extraLen = zipBuf.readUInt16LE(ptr + 30);
    const commentLen = zipBuf.readUInt16LE(ptr + 32);
    const localOffset = zipBuf.readUInt32LE(ptr + 42);
    const name = zipBuf.toString('utf8', ptr + 46, ptr + 46 + nameLen);
    if (name === 'kdocs-cli.exe') {
      if (zipBuf.readUInt32LE(localOffset) !== 0x04034b50) throw new Error('ZIP 本地文件头损坏。');
      const lName = zipBuf.readUInt16LE(localOffset + 26);
      const lExtra = zipBuf.readUInt16LE(localOffset + 28);
      const dataStart = localOffset + 30 + lName + lExtra;
      const raw = zipBuf.subarray(dataStart, dataStart + compSize);
      const out = method === 0 ? Buffer.from(raw) : method === 8 ? zlib.inflateRawSync(raw) : null;
      if (!out) throw new Error(`不支持的 ZIP 压缩方式：${method}`);
      if (out.length !== uncompSize) throw new Error('解压后的 kdocs-cli.exe 大小不一致。');
      return out;
    }
    ptr += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error('压缩包中未找到 kdocs-cli.exe。');
}

/** 由官方 auth-guide 链接提取 auth_code，拼出直达最终 WPS 登录回调的地址（浏览器已有个人 WPS 登录态时可自动完成授权，无需再点引导页按钮） */
function buildDirectLoginUrl(authGuideUrl) {
  const s = String(authGuideUrl || '');
  const m = s.match(/[?&]auth_code=([0-9a-f-]{36})/i);
  if (!m) return '';
  const cb = `https://api.wps.cn/office/v5/ai/skill_hub/users/callback?code=${m[1]}`;
  return `https://account.wps.cn/login?cb=${encodeURIComponent(cb)}`;
}

/** 内置授权窗口应优先加载直达 WPS 扫码/登录页的地址，其次才是官方引导页 */
function pickEmbeddedLoginUrl(authInfo = {}) {
  return String(authInfo.loginUrl || authInfo.authUrl || '').trim();
}

function parseJsonLoose(text) {
  const s = String(text || '').trim();
  if (!s) return null;
  try {
    return JSON.parse(s);
  } catch (_) {
    const first = s.indexOf('{');
    const last = s.lastIndexOf('}');
    if (first >= 0 && last > first) {
      try {
        return JSON.parse(s.slice(first, last + 1));
      } catch (__) {
        return null;
      }
    }
    return null;
  }
}

/** 把 CLI 错误码映射为统一的中文业务错误 */
function mapCliError({ code, message, stderrText, stdoutText, isTimeout, exitCode }) {
  const raw = String(message || stderrText || '').trim();
  const detail = [stderrText, stdoutText].filter(Boolean).join('\n').slice(0, 1500);
  if (isTimeout) {
    return makeError('network', '连接金山文档超时，请检查网络后重试。', { code: code || 'TIMEOUT', detail });
  }
  if (code === 400006 || /鉴权失败|token.*(过期|失效|无效)|未登录|登录已过期|请先登录|authentication/i.test(raw)) {
    return makeError('auth', '金山文档登录状态已失效，请在「WPS 配置」重新点击「登录金山文档」完成授权。', { code, detail });
  }
  if (code === 429001) {
    return makeError('quota', raw || '今日金山文档接口调用额度已用尽，请明日额度刷新后再试（或按提示升级会员）。', { code, detail });
  }
  if (code === 429002) {
    return makeError('rate', raw || '请求过于频繁触发了限流保护，请稍等片刻再试。', { code, detail });
  }
  if (code === 403001) {
    return makeError('permission', '检测到企业账号受控限制：本软件仅支持 WPS 个人账号授权，请切换到个人金山文档账号后重新登录。', { code, detail });
  }
  if (code === 403 || code === 401 || /权限不足|无权访问|没有.*权限|forbidden/i.test(raw)) {
    return makeError('permission', raw || '当前金山文档账号没有该表格的访问或编辑权限，请联系文件所有者开通权限。', { code, detail });
  }
  if (code === 404 || /文件.*不存在|链接不存在|链接失效|已删除|not found/i.test(raw)) {
    return makeError('notfound', '找不到这个在线表格或链接已失效，请确认链接正确、文件未删除且已开启分享。', { code, detail });
  }
  const fallback = raw || (exitCode !== undefined ? `金山文档工具执行失败（退出码 ${exitCode}）` : '金山文档工具执行失败');
  return makeError('api', fallback, { code, detail });
}

class KdocsCliBridge {
  constructor({ userDataDir, fetchImpl, execFileImpl, spawnImpl, resourcesPath, appDir, cliSpecConfig } = {}) {
    this.userDataDir = userDataDir;
    this.fetchImpl = fetchImpl || ((...args) => fetch(...args));
    this._execFile = execFileImpl || execFile;
    this._spawn = spawnImpl || spawn;
    this.resourcesPath = resourcesPath || process.resourcesPath || '';
    this.appDir = appDir || path.resolve(__dirname, '..', '..');
    const loaded = cliSpecConfig ? { spec: { ...cliSpecConfig }, source: 'override', configFile: '', warning: '' } : loadCliSpec(userDataDir);
    this._cliSpec = loaded.spec;
    this._cliSpecSource = loaded.source;
    this._cliConfigFile = loaded.configFile;
    this._cliSpecWarning = loaded.warning;
    this._cliPath = null;
    this._cliProbeCache = { time: 0, path: null };
    // 二进制校验缓存：同一路径且 mtime/size 未变化时跳过 13MB 文件的重复 SHA256
    this._verifiedBinary = null;
    this._downloadPromise = null;
    this._cliProgress = { downloading: false, percent: 0, received: 0, total: 0, error: '' };
    this._cliListener = null;
    this._authStatusCache = { time: 0, value: null };

    // 登录状态（推送给渲染层展示）
    this._loginProc = null;
    this._authInfo = { loggingIn: false, authUrl: '', loginUrl: '', lastError: '', startedAt: 0 };
    this._authListener = null;
  }

  setCliListener(fn) {
    this._cliListener = fn;
  }

  _emitCli(patch = {}) {
    this._cliProgress = { ...this._cliProgress, ...patch };
    if (this._cliListener) {
      try {
        this._cliListener(this.getCliStatus());
      } catch (_) {
        /* ignore */
      }
    }
  }

  reloadCliSpec() {
    const loaded = loadCliSpec(this.userDataDir);
    const changed = loaded.spec.exeSha256 !== this._cliSpec.exeSha256 || loaded.spec.version !== this._cliSpec.version;
    this._cliSpec = loaded.spec;
    this._cliSpecSource = loaded.source;
    this._cliConfigFile = loaded.configFile;
    this._cliSpecWarning = loaded.warning;
    if (changed) {
      this._cliPath = null;
      this._cliProbeCache = { time: 0, path: null };
      this._verifiedBinary = null;
    }
    return this.getCliStatus();
  }

  getCliStatus() {
    const probedPath = this._probeLocalBinary();
    return {
      version: this._cliSpec.version,
      defaultVersion: DEFAULT_CLI_SPEC.version,
      specSource: this._cliSpecSource,
      configFile: this._cliConfigFile,
      warning: this._cliSpecWarning,
      installed: !!probedPath,
      binaryPath: probedPath || this._cliPath || '',
      downloading: !!this._cliProgress.downloading,
      percent: Number(this._cliProgress.percent) || 0,
      received: Number(this._cliProgress.received) || 0,
      total: Number(this._cliProgress.total) || 0,
      error: this._cliProgress.error || '',
    };
  }

  /** 校验候选二进制是否与当前锁定版本 SHA256 一致（带 mtime+size 缓存，避免每次调用重读 13MB） */
  _isVerifiedBinary(p) {
    if (!p) return false;
    try {
      const st = fs.statSync(p);
      const c = this._verifiedBinary;
      if (c && c.path === p && c.mtimeMs === st.mtimeMs && c.size === st.size && c.sha256 === this._cliSpec.exeSha256) {
        return true;
      }
      if (!st.isFile()) return false;
      const actual = sha256Hex(fs.readFileSync(p));
      if (actual !== this._cliSpec.exeSha256) return false;
      this._verifiedBinary = { path: p, mtimeMs: st.mtimeMs, size: st.size, sha256: actual };
      return true;
    } catch (_) {
      return false;
    }
  }

  _probeLocalBinary() {
    const now = Date.now();
    if (this._cliPath && fs.existsSync(this._cliPath)) return this._cliPath;
    if (now - this._cliProbeCache.time < 3000) return this._cliProbeCache.path;
    let found = null;
    for (const p of this._candidatePaths()) {
      if (this._isVerifiedBinary(p)) {
        found = p;
        break;
      }
    }
    this._cliProbeCache = { time: now, path: found };
    return found;
  }

  setAuthListener(fn) {
    this._authListener = fn;
  }

  _emitAuth(extra = {}) {
    const st = { ...this._authInfo, ...extra };
    if (this._authListener) {
      try {
        this._authListener(st);
      } catch (_) {
        /* ignore */
      }
    }
  }

  getAuthState() {
    return { ...this._authInfo };
  }

  _candidatePaths() {
    const list = [];
    if (process.env.FILLHERO_KDOCS_CLI) list.push(process.env.FILLHERO_KDOCS_CLI);
    if (this.resourcesPath) list.push(path.join(this.resourcesPath, 'kdocs-cli', 'kdocs-cli.exe'));
    list.push(path.join(this.appDir, 'vendor', 'kdocs-cli', 'kdocs-cli.exe'));
    if (this.userDataDir) {
      list.push(path.join(this.userDataDir, 'bin', `kdocs-cli-${this._cliSpec.version}.exe`));
      list.push(path.join(this.userDataDir, 'bin', 'kdocs-cli.exe'));
    }
    return list;
  }

  async ensureBinary({ force = false } = {}) {
    if (force) {
      this._cliPath = null;
      this._verifiedBinary = null;
    }
    for (const p of this._candidatePaths()) {
      if (this._isVerifiedBinary(p)) {
        this._cliPath = p;
        this._cliProbeCache = { time: Date.now(), path: p };
        if (this._cliProgress.error || this._cliProgress.percent !== 100) {
          this._emitCli({ downloading: false, error: '', percent: 100 });
        }
        return p;
      }
    }
    if (!this.userDataDir) {
      throw makeError('config', '找不到官方金山文档工具 kdocs-cli，且未配置下载目录。');
    }
    if (!this._downloadPromise) {
      this._downloadPromise = this._downloadAndInstall().finally(() => {
        this._downloadPromise = null;
      });
    }
    return this._downloadPromise;
  }

  async retryDownload() {
    this._emitCli({ error: '' });
    try {
      const p = await this.ensureBinary({ force: true });
      return { ok: true, path: p, status: this.getCliStatus() };
    } catch (err) {
      return { ok: false, message: (err && err.message) || String(err), status: this.getCliStatus() };
    }
  }

  async _fetchZipBuffer(url) {
    const spec = this._cliSpec;
    const controller = new AbortController();
    let stallTimer = null;
    const bumpStall = (ms = 60000) => {
      if (stallTimer) clearTimeout(stallTimer);
      stallTimer = setTimeout(() => controller.abort(new Error('下载停滞超时（60 秒无数据）')), ms);
      if (stallTimer && typeof stallTimer.unref === 'function') stallTimer.unref();
    };
    bumpStall(30000); // 初始连接与首字节最多等 30s，之后每个数据块续期 60s

    const totalExpected = () => Number(this._cliProgress.total) || 0;
    try {
      let res;
      try {
        res = await this.fetchImpl(url, { signal: controller.signal });
      } catch (err) {
        throw makeError('network', `下载金山文档官方组件（v${spec.version}，约 4MB）失败：当前网络连接失败，请检查网络后点击「重试下载组件」。`, {
          detail: String(err && err.message ? err.message : err),
        });
      }
      if (!res || !res.ok) {
        throw makeError('network', `下载金山文档官方组件失败（HTTP ${res ? res.status : '无响应'}），请稍后点击「重试下载组件」。`);
      }
      const contentLength = Number(res.headers && typeof res.headers.get === 'function' ? res.headers.get('content-length') : 0) || 0;
      let received = 0;
      const chunks = [];
      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        let lastEmit = Date.now();
        for (;;) {
          bumpStall(60000);
          const { done, value } = await reader.read();
          if (done) break;
          const buf = Buffer.from(value);
          chunks.push(buf);
          received += buf.length;
          const now = Date.now();
          if (now - lastEmit >= 150 || (contentLength && received === contentLength)) {
            lastEmit = now;
            this._emitCli({
              percent: contentLength ? Math.min(99, Math.round((received / contentLength) * 100)) : 0,
              received,
              total: contentLength,
            });
          }
        }
      } else {
        const buf = Buffer.from(await res.arrayBuffer());
        chunks.push(buf);
        received = buf.length;
      }
      return Buffer.concat(chunks, received);
    } finally {
      if (stallTimer) clearTimeout(stallTimer);
    }
  }

  async _downloadAndInstall() {
    const spec = this._cliSpec;
    this._emitCli({ downloading: true, percent: 0, received: 0, total: 0, error: '' });
    const targetDir = path.join(this.userDataDir, 'bin');
    const target = path.join(targetDir, `kdocs-cli-${spec.version}.exe`);
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
    try {
      const zipBuf = await this._fetchZipBuffer(spec.zipUrl);
      this._emitCli({ percent: 100, received: zipBuf.length, total: zipBuf.length });
      if (sha256Hex(zipBuf) !== spec.zipSha256) {
        throw makeError('api', '官方组件压缩包 SHA256 校验未通过，为确保安全已中止使用，请点击「重试下载组件」重新下载。');
      }
      let exeBuf;
      try {
        exeBuf = extractExeFromZip(zipBuf);
      } catch (err) {
        throw makeError('api', `解压官方组件失败：${err.message}`);
      }
      if (sha256Hex(exeBuf) !== spec.exeSha256) {
        throw makeError('api', '官方组件程序 SHA256 校验未通过，已中止使用。');
      }
      fs.mkdirSync(targetDir, { recursive: true });
      fs.writeFileSync(tmp, exeBuf);
      fs.renameSync(tmp, target);
      this._cliPath = target;
      this._cliProbeCache = { time: Date.now(), path: target };
      try {
        const st = fs.statSync(target);
        this._verifiedBinary = { path: target, mtimeMs: st.mtimeMs, size: st.size, sha256: spec.exeSha256 };
      } catch (_) {
        /* ignore */
      }
      this._emitCli({ downloading: false, error: '', percent: 100 });
      return target;
    } catch (err) {
      try {
        if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
      } catch (_) {
        /* ignore */
      }
      const msg = (err && err.message) || String(err);
      this._emitCli({ downloading: false, error: msg });
      throw err;
    }
  }

  _execCli(args, { input, timeoutMs = 45000 } = {}) {
    return new Promise((resolve) => {
      let child;
      try {
        child = this._execFile(
          this._cliPath,
          args,
          {
            encoding: 'utf8',
            timeout: timeoutMs,
            maxBuffer: 64 * 1024 * 1024,
            windowsHide: true,
            env: cleanChildEnv(),
          },
          (err, stdout, stderr) => {
            const code = err ? (typeof err.code === 'number' ? err.code : 1) : 0;
            const isTimeout = !!(err && (err.killed || err.signal === 'SIGTERM') && timeoutMs);
            resolve({ code: err ? code : 0, stdout: stdout || '', stderr: stderr || '', isTimeout, err });
          }
        );
      } catch (err) {
        resolve({ code: 1, stdout: '', stderr: String(err && err.message ? err.message : err), isTimeout: false, err });
        return;
      }
      try {
        if (input !== undefined) child.stdin.write(input);
        child.stdin.end();
      } catch (_) {
        /* stdin 已关闭时忽略 */
      }
    });
  }

  /** 调用官方 API 工具（tool 形如 sheet.get_sheets_info），成功返回 stdout JSON */
  async callTool(tool, params = {}, { timeoutMs = 45000 } = {}) {
    const cliPath = await this.ensureBinary();
    const payload = JSON.stringify(params || {});
    let out = await this._execCli([tool], { input: payload, timeoutMs });
    // 可执行文件被外部清理或覆盖时自动恢复一次
    if (out.err && out.err.code === 'ENOENT') {
      this._cliPath = null;
      await this.ensureBinary();
      out = await this._execCli([tool], { input: payload, timeoutMs });
    }

    if (out.code !== 0 || out.isTimeout) {
      const errJson = parseJsonLoose(out.stderr);
      const mapped = mapCliError({
        code: errJson && errJson.code !== undefined ? Number(errJson.code) : undefined,
        message: errJson && (errJson.message || errJson.msg) ? String(errJson.message || errJson.msg) : '',
        stderrText: out.stderr,
        stdoutText: out.stdout,
        isTimeout: out.isTimeout,
        exitCode: out.code,
      });
      if (mapped.kind === 'auth') this.invalidateAuthCache();
      throw mapped;
    }

    const json = parseJsonLoose(out.stdout);
    if (json === null) {
      throw makeError('api', '金山文档工具返回了无法解析的响应，请稍后重试。', { detail: out.stdout.slice(0, 500) });
    }
    // 少数业务错误在退出码 0 时仍可能带错误码字段
    if (json && typeof json === 'object' && !Array.isArray(json)) {
      const c = Number(json.code);
      if (json.error || [400006, 429001, 429002, 403, 403001].includes(c)) {
        const mapped = mapCliError({ code: c || undefined, message: json.message || json.msg || String(json.error || ''), stderrText: out.stderr, stdoutText: out.stdout });
        if (mapped.kind === 'auth') this.invalidateAuthCache();
        throw mapped;
      }
    }
    return json;
  }

  /** 查询密钥链中的登录状态（绝不向外返回 token 字符串） */
  async getAuthStatus({ verify = false, force = false } = {}) {
    const now = Date.now();
    // 登录态会话缓存：非强制校验结果缓存 5 分钟，登录/登出/接口返回鉴权错误时立即失效
    const AUTH_CACHE_TTL = 5 * 60 * 1000;
    if (!force && !verify && this._authStatusCache.value && now - this._authStatusCache.time < AUTH_CACHE_TTL) {
      return this._authStatusCache.value;
    }
    await this.ensureBinary();
    const args = ['auth', 'status'];
    if (verify) args.push('--verify');
    const out = await this._execCli(args, { timeoutMs: 20000 });
    if (out.code !== 0) {
      throw mapCliError({ stderrText: out.stderr, exitCode: out.code });
    }
    const j = parseJsonLoose(out.stdout) || {};
    const authenticated = !!j.authenticated;
    const tokenValid = j.token_valid !== undefined ? !!j.token_valid : null;
    const value = {
      loggedIn: authenticated && tokenValid !== false,
      authenticated,
      tokenValid,
      keychainAvailable: !!(j.keychain && j.keychain.available),
      source: j.source || '',
    };
    this._authStatusCache = { time: now, value };
    return value;
  }

  invalidateAuthCache() {
    this._authStatusCache = { time: 0, value: null };
  }

  /**
   * 启动官方 OAuth 登录：
   * 官方 CLI 会生成 auth_code 引导页链接并自动唤起系统默认浏览器；
   * 同时我们把链接捕获出来交给主进程，方便需要时用内置窗口打开或手动重开浏览器。
   */
  async startLogin({ timeoutMs = 300000 } = {}) {
    if (this._loginProc) {
      if (this._authInfo.authUrl) return { ...this._authInfo };
      this.cancelLogin();
    }
    this.invalidateAuthCache();
    await this.ensureBinary();
    const self = this;

    return new Promise((resolve, reject) => {
      let proc;
      try {
        proc = self._spawn(self._cliPath, ['auth', 'login', '--oauth-timeout', String(timeoutMs)], {
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
          env: cleanChildEnv(),
        });
      } catch (err) {
        reject(makeError('auth', `启动登录组件失败：${err.message || err}`));
        return;
      }
      self._loginProc = proc;
      self._authInfo = { loggingIn: true, authUrl: '', loginUrl: '', lastError: '', startedAt: Date.now() };
      let urlResolved = false;
      let settled = false;
      let buf = '';

      const timer = setTimeout(() => {
        if (!urlResolved && !settled) {
          settled = true;
          self.cancelLogin();
          reject(makeError('auth', '生成登录授权链接超时，请检查网络后重试。'));
        }
      }, 20000);

      const onChunk = (chunk) => {
        buf += chunk.toString('utf8');
        if (buf.length > 16384) buf = buf.slice(-16384);
        const m = buf.match(/https?:\/\/(?:mcp-center\.wps\.cn|account\.wps\.cn)[^\s"']+/);
        if (m && !self._authInfo.authUrl) {
          self._authInfo.authUrl = m[0];
          self._authInfo.loginUrl = buildDirectLoginUrl(m[0]);
          self._emitAuth();
        }
        if (!urlResolved && self._authInfo.authUrl) {
          urlResolved = true;
          clearTimeout(timer);
          resolve({ ...self._authInfo });
        }
      };
      if (proc.stderr) proc.stderr.on('data', onChunk);
      if (proc.stdout) proc.stdout.on('data', onChunk);

      proc.on('error', (err) => {
        clearTimeout(timer);
        if (self._loginProc === proc) self._loginProc = null;
        if (!urlResolved && !settled) {
          settled = true;
          self._authInfo.loggingIn = false;
          self._authInfo.lastError = `登录进程启动失败：${err.message || err}`;
          self._emitAuth();
          reject(makeError('auth', self._authInfo.lastError));
        }
      });

      proc.on('close', async (code) => {
        clearTimeout(timer);
        const wasCancelledByUs = self._loginCancelRequested === true;
        self._loginCancelRequested = false;
        if (self._loginProc === proc) self._loginProc = null;
        self._authInfo.loggingIn = false;
        self.invalidateAuthCache();
        self._emitAuth();

        if (code === 0) {
          try {
            const st = await self.getAuthStatus({ verify: true, force: true });
            if (st.loggedIn) {
              self._authInfo.lastError = '';
              self._emitAuth({ loggedIn: true, loggingIn: false, lastError: '' });
            } else {
              self._authInfo.lastError = '授权已完成但未读取到有效凭据，请重试登录。';
              self._emitAuth();
            }
          } catch (err) {
            self._authInfo.lastError = `验证登录状态失败：${err.message || err}`;
            self._emitAuth();
          }
        } else if (!wasCancelledByUs && !self._authInfo.lastError) {
          const j = parseJsonLoose(buf);
          const lines = String(buf || '')
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter((l) => l && !/^=+$/.test(l) && !/^https?:\/\//.test(l) && !/请在浏览器中打开/.test(l) && !/Token.*密钥链/.test(l) && !/Token 已保存/.test(l));
          const msg = (j && (j.message || j.msg)) || lines.slice(-2).join(' ') || '';
          if (!wasCancelledByUs) {
            self._authInfo.lastError = /取消|409/.test(msg)
              ? '你取消了本次授权，未进行任何更改。'
              : msg && msg.length < 200
                ? `登录未完成：${msg}`
                : '登录未完成或授权超时，请重新点击「登录金山文档」。';
            self._emitAuth();
          }
        }
        if (!urlResolved && !settled) {
          settled = true;
          reject(makeError('auth', self._authInfo.lastError || '登录已提前结束，请重试。'));
        }
      });
    });
  }

  cancelLogin() {
    if (this._loginProc) {
      this._loginCancelRequested = true;
      try {
        this._loginProc.kill();
      } catch (_) {
        /* ignore */
      }
      this._loginProc = null;
    }
    if (this._authInfo.loggingIn) {
      this._authInfo.loggingIn = false;
      this._emitAuth();
    }
    return { ...this._authInfo };
  }

  async logout() {
    this.cancelLogin();
    this.invalidateAuthCache();
    try {
      await this.ensureBinary();
      await this._execCli(['auth', 'logout'], { timeoutMs: 20000 });
    } catch (_) {
      /* ignore */
    }
    this._authInfo = { loggingIn: false, authUrl: '', loginUrl: '', lastError: '', startedAt: 0 };
    this._emitAuth({ loggedOut: true });
    return this.getAuthState();
  }
}

module.exports = {
  KdocsCliBridge,
  CLI_VERSION,
  CLI_ZIP_URL,
  CLI_ZIP_SHA256,
  CLI_EXE_SHA256,
  DEFAULT_CLI_SPEC,
  loadCliSpec,
  extractExeFromZip,
  buildDirectLoginUrl,
  pickEmbeddedLoginUrl,
  mapCliError,
  cleanChildEnv,
};
