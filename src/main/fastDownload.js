'use strict';

/**
 * GitHub Release 安装包加速下载模块。
 *
 * 背景：国内直连 github.com 的 Release 资产 CDN 常被限速到十几 KB/s。
 * 解决思路（不依赖用户手动配置即可显著提速）：
 *  1) 多候选通道（直连 / GitHub API 资产重定向 / 内置公共加速镜像 / 自定义镜像 / 用户代理）
 *     —— 自动并发测速择优，失效源自动跳过；
 *  2) HTTP Range 多段并发下载（默认 8 线程，支持每段断点续传），把单连接限速放大为多路吞吐；
 *  3) 完成后按 latest.yml 的 sha512 做完整性校验，校验不过绝不拉起安装。
 *
 * 纯 Node 标准库 + 系统自带 curl，无第三方依赖，所有外部调用均可注入以便单元测试。
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFileSync } = require('child_process');

/** 内置候选加速前缀（把原始 https://github.com/... 地址拼在后面） */
const BUILTIN_MIRRORS = [
  { id: 'gh-proxy.org', label: 'gh-proxy.org', prefix: 'https://gh-proxy.org/' },
  { id: 'ghproxy.net', label: 'ghproxy.net', prefix: 'https://ghproxy.net/' },
  { id: 'gh-proxy.com', label: 'gh-proxy.com', prefix: 'https://gh-proxy.com/' },
  { id: 'ghfast.top', label: 'ghfast.top', prefix: 'https://ghfast.top/' },
  { id: 'hub.gitmirror.com', label: 'hub.gitmirror.com', prefix: 'https://hub.gitmirror.com/' },
  { id: 'mirror.ghproxy.com', label: 'mirror.ghproxy.com', prefix: 'https://mirror.ghproxy.com/' },
];

const DEFAULT_UPDATE_NET = {
  mode: 'auto', // auto | direct | mirror | custom
  mirrorId: '',
  customPrefix: '',
  proxy: '',
  insecure: false,
  concurrency: 8,
};

function normalizeUpdateNet(raw = {}) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const mode = ['auto', 'direct', 'mirror', 'custom'].includes(r.mode) ? r.mode : 'auto';
  const mirrorId = BUILTIN_MIRRORS.some((m) => m.id === r.mirrorId) ? r.mirrorId : '';
  let customPrefix = typeof r.customPrefix === 'string' ? r.customPrefix.trim().replace(/\/+$/, '') : '';
  if (customPrefix && !/^https?:\/\//i.test(customPrefix)) customPrefix = '';
  let proxy = typeof r.proxy === 'string' ? r.proxy.trim() : '';
  if (proxy && !/^(https?|socks5h?):\/\/[^\s]+$/i.test(proxy)) proxy = '';
  const concurrency = Math.max(1, Math.min(16, parseInt(r.concurrency, 10) || DEFAULT_UPDATE_NET.concurrency));
  return { mode, mirrorId, customPrefix, proxy, insecure: r.insecure === true, concurrency };
}

function findCurl() {
  if (process.platform === 'win32') {
    const sys = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'curl.exe');
    if (fs.existsSync(sys)) return sys;
  }
  try {
    execFileSync('curl', ['--version'], { stdio: 'pipe', timeout: 5000 });
    return 'curl';
  } catch (_) {
    return '';
  }
}

function cleanEnv(base = process.env) {
  const env = { ...base };
  // 剔除宿主终端注入的失效本地代理变量；代理仅由网络设置里的 proxy 显式控制
  for (const k of ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy', 'ALL_PROXY', 'all_proxy']) {
    delete env[k];
  }
  return env;
}

function curlArgs(url, { range, proxy, insecure, headers = {}, maxTime = 60, connectTimeout = 10 } = {}) {
  const args = ['-sS', '-L', '--fail', '--connect-timeout', String(connectTimeout), '--max-time', String(maxTime)];
  if (proxy) args.push('--proxy', proxy);
  if (insecure) args.push('-k');
  if (range) args.push('-r', range);
  for (const [k, v] of Object.entries(headers || {})) args.push('-H', `${k}: ${v}`);
  args.push(url);
  return args;
}

/** 由 electron-updater 的 updateInfo 提取安装包资产描述 { url, sha512, size, fileName } */
function extractExeAsset(updateInfo, feed) {
  const files = (updateInfo && Array.isArray(updateInfo.files) ? updateInfo.files : []).filter(
    (f) => f && typeof f.url === 'string' && /\.exe$/i.test(f.url)
  );
  const file = files[0] || null;
  const version = (updateInfo && updateInfo.version) || '';
  let url = file ? file.url : '';
  if (url && !/^https?:\/\//i.test(url)) {
    const base = `https://github.com/${feed.owner}/${feed.repo}/releases/download/v${version}`;
    url = `${base}/${url.replace(/^\/+/, '')}`;
  }
  if (!url && version && feed && feed.owner && feed.repo) {
    url = `https://github.com/${feed.owner}/${feed.repo}/releases/download/v${version}/fillhero-wps-autofill-setup-${version}.exe`;
  }
  let fileName = file && file.fileName;
  if (!fileName) {
    try {
      fileName = decodeURIComponent(url.split('/').pop().split('?')[0]);
    } catch (_) {
      fileName = url.split('/').pop();
    }
  }
  return {
    url,
    fileName: fileName || `setup-${version}.exe`,
    sha512: file && file.sha512 ? String(file.sha512).replace(/\s+/g, '') : '',
    size: file && Number(file.size) > 0 ? Number(file.size) : 0,
  };
}

/** 把 GitHub 资产地址按加速源前缀改写 */
function applyMirrorPrefix(url, prefix) {
  const clean = String(prefix || '').trim().replace(/\/+$/, '');
  if (!clean || !/^https?:\/\//i.test(url)) return url;
  // 公共 GitHub 加速镜像普遍要求保留原始 https:// 协议：https://mirror/https://github.com/...
  return `${clean}/${url}`;
}

function mirrorById(id) {
  return BUILTIN_MIRRORS.find((m) => m.id === id) || null;
}

/**
 * 把 github.com 的 Release 资产地址解析为 api.github.com 资产地址。
 * 价值：github.com:443 被重置/超时但 api.github.com 可达时，仍可下载安装包。
 */
async function resolveApiAssetUrl(assetUrl, { curlImpl } = {}) {
  const m = String(assetUrl || '').match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/releases\/download\/([^/]+)\/(.+)$/i);
  if (!m) return '';
  const [, owner, repo, tag, rawName] = m;
  let fileName = rawName;
  try { fileName = decodeURIComponent(rawName); } catch (_) {}
  const api = `https://api.github.com/repos/${owner}/${repo}/releases/tags/${encodeURIComponent(tag)}`;
  const curl = curlImpl || findCurl();
  if (!curl) return '';
  const text = await new Promise((resolve) => {
    try {
      const p = spawn(curl, ['-sS', '-L', '--fail', '--connect-timeout', '8', '--max-time', '15', '-H', 'Accept: application/vnd.github+json', api], {
        env: cleanEnv(),
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      let out = '';
      if (p.stdout) p.stdout.on('data', (d) => (out += d.toString()));
      p.on('error', () => resolve(''));
      p.on('close', (code) => resolve(code === 0 ? out : ''));
    } catch (_) {
      resolve('');
    }
  });
  if (!text) return '';
  try {
    const rel = JSON.parse(text);
    const asset = (rel.assets || []).find((a) => a.name === fileName);
    return asset ? `https://api.github.com/repos/${owner}/${repo}/releases/assets/${asset.id}` : '';
  } catch (_) {
    return '';
  }
}

/** 列出当前设置下参与测速的候选通道 */
function buildCandidates(assetUrl, net, apiAssetUrl) {
  const cfg = normalizeUpdateNet(net);
  const list = [];
  const push = (id, label, url, headers = {}) => {
    if (url && !list.some((x) => x.id === id && x.url === url)) {
      list.push({ id, label, url, headers });
    }
  };
  const apiHeaders = { Accept: 'application/octet-stream' };
  if (cfg.mode === 'auto') {
    // GitHub API 资产重定向：github.com 主域不通但 api.github.com 可通时的关键通道
    if (apiAssetUrl) push('api-asset', 'GitHub API 通道', apiAssetUrl, apiHeaders);
    push('direct', '直连 GitHub', assetUrl);
    for (const m of BUILTIN_MIRRORS) push(m.id, m.label, applyMirrorPrefix(assetUrl, m.prefix));
    if (cfg.customPrefix) push('custom', '自定义加速源', applyMirrorPrefix(assetUrl, cfg.customPrefix));
  } else if (cfg.mode === 'direct') {
    push('direct', '直连 GitHub', assetUrl);
  } else if (cfg.mode === 'mirror') {
    const m = mirrorById(cfg.mirrorId);
    if (m) push(m.id, m.label, applyMirrorPrefix(assetUrl, m.prefix));
    else push('direct', '直连 GitHub', assetUrl);
  } else if (cfg.mode === 'custom') {
    if (cfg.customPrefix) push('custom', '自定义加速源', applyMirrorPrefix(assetUrl, cfg.customPrefix));
    else push('direct', '直连 GitHub', assetUrl);
  }
  return list;
}

/**
 * 对单个通道做小范围 HTTP Range 测速。
 * 返回 { ok, id, label, url, headers, speedBps, bytes, durationMs, httpCode, error }
 */
async function probeSource(candidate, { proxy = '', insecure = false, timeoutMs = 12000, sampleBytes = 262144, curlImpl } = {}) {
  const curl = curlImpl || findCurl();
  if (!curl) return { ...candidate, ok: false, error: '找不到 curl，无法测速' };
  const out = path.join(require('os').tmpdir(), `fh-probe-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const start = Date.now();
  const args = curlArgs(candidate.url, {
    range: `0-${Math.max(1, sampleBytes - 1)}`,
    proxy,
    insecure,
    headers: candidate.headers,
    connectTimeout: Math.min(8, Math.floor(timeoutMs / 1000)),
    maxTime: Math.ceil(timeoutMs / 1000),
  });
  const runner = typeof curlImpl === 'function'
    ? curlImpl
    : (cmd, argv, opts) =>
        new Promise((resolve) => {
          try {
            const p = spawn(cmd, argv, { ...opts, stdio: ['ignore', 'ignore', 'pipe'] });
            let err = '';
            if (p.stderr) p.stderr.on('data', (d) => (err += d.toString()));
            p.on('error', (e) => resolve({ exitCode: -1, stderr: String(e.message || e) }));
            p.on('close', (code) => resolve({ exitCode: code, stderr: err }));
          } catch (e) {
            resolve({ exitCode: -1, stderr: String(e && e.message ? e.message : e) });
          }
        });
  try {
    // 写临时文件由 curl -o 完成，避免 stdout 大块缓冲
    const oIdx = args.length - 1;
    args.splice(oIdx, 0, '-o', out);
    const res = await runner(curl, args, { env: cleanEnv() });
    let bytes = 0;
    try {
      bytes = fs.statSync(out).size;
    } catch (_) {}
    const durationMs = Math.max(1, Date.now() - start);
    // 慢通道可能在探测窗口内超时但已收到有效数据：只要收到足够字节就按实收字节计速
    const ok = (res && res.exitCode === 0 && bytes > 1024) || bytes > 32768;
    return {
      ...candidate,
      ok,
      bytes,
      durationMs,
      speedBps: ok ? Math.round((bytes / durationMs) * 1000) : 0,
      httpCode: ok ? 206 : 0,
      error: ok ? '' : (res && res.stderr ? res.stderr.trim().split('\n').slice(-1)[0].slice(0, 160) : '连接失败或超时'),
    };
  } catch (err) {
    return { ...candidate, ok: false, error: String((err && err.message) || err), speedBps: 0, bytes: 0, durationMs: Date.now() - start };
  } finally {
    try {
      if (fs.existsSync(out)) fs.unlinkSync(out);
    } catch (_) {}
  }
}

/** 并发测速所有候选通道，按速度从快到慢排序 */
async function selectFastestSource(candidates, opts = {}) {
  const results = await Promise.all(candidates.map((c) => probeSource(c, opts)));
  results.sort((a, b) => {
    if (a.ok !== b.ok) return a.ok ? -1 : 1;
    return b.speedBps - a.speedBps;
  });
  return { best: results.find((r) => r.ok) || null, results };
}

/**
 * 把单段下载任务的 stdout 追加写入目标分片（支持断点续传）。
 * 返回 { exitCode, stderr }。
 */
function streamCurlToFile(curl, args, targetPath, { append = false } = {}) {
  return new Promise((resolve) => {
    try {
      const child = spawn(curl, args, { env: cleanEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
      const out = fs.createWriteStream(targetPath, { flags: append ? 'a' : 'w' });
      let err = '';
      if (child.stderr) child.stderr.on('data', (d) => (err += d.toString()));
      child.stdout.on('error', () => {});
      child.on('error', (e) => {
        try { out.destroy(); } catch (_) {}
        resolve({ exitCode: -1, stderr: String(e.message || e) });
      });
      child.stdout.pipe(out);
      let childDone = false;
      let streamDone = false;
      let code = -1;
      const done = () => {
        if (childDone && streamDone) resolve({ exitCode: code, stderr: err });
      };
      child.on('close', (c) => {
        code = c;
        childDone = true;
        if (c !== 0) {
          try { out.destroy(); } catch (_) {}
          streamDone = true;
        }
        done();
      });
      out.on('finish', () => {
        streamDone = true;
        done();
      });
      out.on('error', (e) => {
        err += String(e.message || e);
        streamDone = true;
        done();
      });
    } catch (e) {
      resolve({ exitCode: -1, stderr: String(e && e.message ? e.message : e) });
    }
  });
}

function partPathFor(destPath, index, partDir) {
  return path.join(partDir || path.dirname(destPath), `${path.basename(destPath)}.part${index}`);
}

/** 合并有序分片并清理临时分片 */
async function mergeParts(partFiles, destPath) {
  await new Promise((resolve, reject) => {
    const out = fs.createWriteStream(destPath, { flags: 'w' });
    let i = 0;
    const next = () => {
      if (i >= partFiles.length) {
        out.end();
        return;
      }
      const p = partFiles[i++];
      const inp = fs.createReadStream(p);
      inp.on('error', reject);
      inp.on('end', next);
      inp.pipe(out, { end: false });
    };
    out.on('error', reject);
    out.on('finish', resolve);
    next();
  });
  for (const p of partFiles) {
    try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch (_) {}
  }
}

function sha512Base64(filePath) {
  return crypto.createHash('sha512').update(fs.readFileSync(filePath)).digest('base64');
}

/** 解析 electron-builder 生成的 latest.yml，取出版本号与安装包资产描述 */
function readLatestYml(text, feed) {
  const s = String(text || '');
  const vm = s.match(/^version:\s*([^\s\r\n]+)/m);
  if (!vm) return null;
  const version = vm[1].trim();
  const exe = /^\s*-\s*url:\s*(\S+\.exe)\s*\r?\n\s*sha512:\s*(\S+)\s*\r?\n\s*size:\s*(\d+)/im.exec(s);
  if (!exe) return null;
  const rawUrl = exe[1].trim();
  const url = /^https?:\/\//i.test(rawUrl)
    ? rawUrl
    : `https://github.com/${feed.owner}/${feed.repo}/releases/download/v${version}/${rawUrl}`;
  let fileName = rawUrl;
  try { fileName = decodeURIComponent(url.split('/').pop()); } catch (_) {}
  return {
    version,
    asset: { url, fileName, sha512: exe[2].trim(), size: Number(exe[3]) },
  };
}

/** 通过候选通道拉取指定发布元数据文件（latest.yml / patch.yml），可走镜像/代理 */
async function fetchReleaseYml({ feed, net = DEFAULT_UPDATE_NET, curlImpl, fileName = 'latest.yml', parser = readLatestYml } = {}) {
  const cfg = normalizeUpdateNet(net);
  const curl = curlImpl || findCurl();
  if (!curl) return null;
  const ymlUrl = `https://github.com/${feed.owner}/${feed.repo}/releases/latest/download/${fileName}`;
  const urls = [ymlUrl];
  if (cfg.mode === 'mirror') {
    const m = mirrorById(cfg.mirrorId);
    if (m) urls.unshift(applyMirrorPrefix(ymlUrl, m.prefix));
  } else if (cfg.mode === 'custom' && cfg.customPrefix) {
    urls.unshift(applyMirrorPrefix(ymlUrl, cfg.customPrefix));
  } else if (cfg.mode === 'auto') {
    for (const m of BUILTIN_MIRRORS.slice(0, 3)) urls.push(applyMirrorPrefix(ymlUrl, m.prefix));
    if (cfg.customPrefix) urls.push(applyMirrorPrefix(ymlUrl, cfg.customPrefix));
  }
  for (const u of urls) {
    const text = await new Promise((resolve) => {
      try {
        const args = curlArgs(u, { proxy: cfg.proxy, insecure: cfg.insecure, connectTimeout: 8, maxTime: 20 });
        const p = spawn(curl, args, { env: cleanEnv(), stdio: ['ignore', 'pipe', 'ignore'] });
        let out = '';
        if (p.stdout) p.stdout.on('data', (d) => (out += d.toString()));
        p.on('error', () => resolve(''));
        p.on('close', (code) => resolve(code === 0 ? out : ''));
      } catch (_) {
        resolve('');
      }
    });
    const info = parser(text, feed);
    if (info) return { ...info, sourceUrl: u };
  }
  return null;
}

/** 通过候选通道拉取 latest.yml（比 electron-updater 直连检查更快、可走镜像/代理） */
function fetchLatestRelease(opts = {}) {
  return fetchReleaseYml({ ...opts, fileName: 'latest.yml', parser: readLatestYml });
}

/** 通过候选通道拉取增量补丁元数据 patch.yml */
function fetchPatchYml(opts = {}) {
  const PU = require('./patchUpdate');
  return fetchReleaseYml({ ...opts, fileName: PU.PATCH_YML_NAME, parser: (text) => PU.readPatchYml(text) });
}

/**
 * 多段并发下载安装包并校验 sha512。
 * 参数：assetUrl, destPath, size, sha512, net, candidates, onProgress, curlImpl, streamImpl, partDir
 * 返回 { ok, path, size, sha512, speedBps, durationMs, engine, source, bytesPerSecond }
 */
async function downloadAsset({
  assetUrl,
  destPath,
  size = 0,
  sha512 = '',
  net = DEFAULT_UPDATE_NET,
  candidates = null,
  onProgress = () => {},
  curlImpl,
  streamImpl,
  partDir,
  maxPartAttempts = 3,
}) {
  const cfg = normalizeUpdateNet(net);
  const curl = curlImpl || findCurl();
  if (!curl) throw new Error('找不到系统 curl 工具，无法下载更新包。');
  const start = Date.now();
  let source = candidates && candidates.length ? candidates[0] : { id: 'direct', label: '直连 GitHub', url: assetUrl, headers: {} };

  // 自动模式先并发测速择优；指定模式直接用该通道（不额外浪费测速时间）
  if (cfg.mode === 'auto' && (!candidates || candidates.length > 1)) {
    const list = candidates || [{ id: 'direct', label: '直连 GitHub', url: assetUrl, headers: {} }];
    const sel = await selectFastestSource(list, {
      proxy: cfg.proxy,
      insecure: cfg.insecure,
      curlImpl: typeof curlImpl === 'function' ? curlImpl : undefined,
    });
    if (sel.best) source = sel.best;
    else if (list.length > 1) source = list[1] || list[0]; // 测速全败时退回第二个尝试（多半是镜像）
  } else if (candidates && candidates.length) {
    source = candidates[0];
  }

  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const dir = partDir || path.dirname(destPath);
  fs.mkdirSync(dir, { recursive: true });

  const total = Number(size) > 0 ? Number(size) : 0;
  const partsCount = total > 1024 * 1024 ? Math.max(1, Math.min(16, cfg.concurrency)) : 1;
  const chunk = partsCount > 1 ? Math.ceil(total / partsCount) : total;
  const ranges = [];
  if (partsCount > 1) {
    for (let i = 0; i < partsCount; i++) {
      const from = i * chunk;
      const to = Math.min(total - 1, from + chunk - 1);
      if (from <= to) ranges.push({ index: i, from, to });
    }
  } else {
    ranges.push({ index: 0, from: 0, to: total > 0 ? total - 1 : -1 });
  }

  const fileOf = (r) => partPathFor(destPath, r.index, dir);
  const expectedLen = (r) => (r.to >= 0 ? r.to - r.from + 1 : 0);
  const runner = streamImpl || ((cmd, args, target, opts) => streamCurlToFile(cmd, args, target, opts));

  // 每个分片独立重试；进度由各分片当前大小汇总
  const progressTimer = setInterval(() => {
    let transferred = 0;
    for (const r of ranges) {
      try {
        transferred += fs.statSync(fileOf(r)).size;
      } catch (_) {}
    }
    const elapsed = Math.max(1, Date.now() - start);
    const pct = total ? Math.min(99, Math.round((transferred / total) * 100)) : 0;
    onProgress({ percent: pct, transferred, total, bytesPerSecond: Math.round((transferred / elapsed) * 1000) });
  }, 250);
  if (progressTimer && typeof progressTimer.unref === 'function') progressTimer.unref();

  try {
    await Promise.all(
      ranges.map(async (r) => {
        const target = fileOf(r);
        for (let attempt = 1; attempt <= maxPartAttempts; attempt++) {
          let existing = 0;
          try { existing = fs.statSync(target).size; } catch (_) {}
          if (expectedLen(r) && existing >= expectedLen(r)) return; // 已完成分片，断点跳过
          let range;
          if (r.to >= 0) {
            const from = r.from + existing;
            if (from > r.to) return;
            range = `${from}-${r.to}`;
          } else {
            range = existing > 0 ? `${existing}-` : null;
          }
          const args = curlArgs(source.url, {
            range,
            proxy: cfg.proxy,
            insecure: cfg.insecure,
            headers: source.headers,
            maxTime: 600,
            connectTimeout: 12,
          });
          const res = await runner(curl, args, target, { append: existing > 0 });
          const nowSize = (() => { try { return fs.statSync(target).size; } catch (_) { return 0; } })();
          const ok = res && res.exitCode === 0 && (!expectedLen(r) ? nowSize > 0 : nowSize >= existing + 1);
          if (ok && (!expectedLen(r) || nowSize >= expectedLen(r))) return;
          if (attempt === maxPartAttempts) {
            throw new Error(`下载分片 ${r.index + 1}/${ranges.length} 失败（${(res && res.stderr ? res.stderr.trim().split('\n').slice(-1)[0] : '连接中断').slice(0, 120)}）`);
          }
          await new Promise((rr) => setTimeout(rr, 600 * attempt));
        }
      })
    );
    clearInterval(progressTimer);
    await mergeParts(ranges.map(fileOf), destPath);
    const finalSize = fs.statSync(destPath).size;
    if (total && finalSize !== total) {
      throw new Error(`安装包大小不一致：期望 ${total} 字节，实际 ${finalSize} 字节。请点「重试下载」。`);
    }
    if (sha512) {
      const actual = sha512Base64(destPath);
      if (actual !== sha512) {
        try { fs.unlinkSync(destPath); } catch (_) {}
        throw new Error('更新包 SHA512 校验未通过，已删除损坏文件以确保安全。请点击「重试下载」。');
      }
    }
    const durationMs = Math.max(1, Date.now() - start);
    onProgress({ percent: 100, transferred: finalSize, total: finalSize, bytesPerSecond: Math.round((finalSize / durationMs) * 1000) });
    return {
      ok: true,
      path: destPath,
      size: finalSize,
      sha512,
      durationMs,
      speedBps: Math.round((finalSize / durationMs) * 1000),
      source: { id: source.id, label: source.label, url: source.url },
      parts: ranges.length,
      engine: 'multi-range',
    };
  } catch (err) {
    clearInterval(progressTimer);
    throw err;
  }
}

module.exports = {
  BUILTIN_MIRRORS,
  DEFAULT_UPDATE_NET,
  normalizeUpdateNet,
  findCurl,
  curlArgs,
  extractExeAsset,
  applyMirrorPrefix,
  mirrorById,
  buildCandidates,
  probeSource,
  selectFastestSource,
  resolveApiAssetUrl,
  readLatestYml,
  fetchReleaseYml,
  fetchLatestRelease,
  fetchPatchYml,
  downloadAsset,
  sha512Base64,
};
