'use strict';

/**
 * 业务增量补丁更新（app.asar 热替换）。
 *
 * 仅在满足全部条件时启用，否则客户端自动回退完整安装包：
 *  - patch.yml 中的版本高于本机版本，且与最新完整包版本一致；
 *  - Electron 运行时版本与构建补丁时一致；
 *  - 生产依赖签名（dependencies 名称+版本）与构建补丁时一致；
 *  - 安装目录存在 app.asar 与 app.asar.unpacked/node_modules，且可写。
 *
 * 补丁包本身是「新 app.asar」的 gzip（约 0.5MB）。下载后先按 patch.yml 的 sha512 校验补丁，
 * 解压后再按 asarSha512 校验 app.asar，双重校验通过才落盘为 app.asar.new。
 *
 * 替换时机：运行中 app.asar 被 Electron 占用，必须在主进程退出后替换。
 * 做法是用安装目录自带的 exe 以 ELECTRON_RUN_AS_NODE=1 启动一段纯 ASCII 的 Node 替换脚本，
 * 中文路径通过 UTF-8 JSON 参数文件传递（避免 cmd/bat 代码页乱码），
 * 退出后等待主进程 PID 结束 → 备份 → 覆盖 app.asar → 重启应用。
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const zlib = require('zlib');
const crypto = require('crypto');
const { spawn } = require('child_process');

const PATCH_YML_NAME = 'patch.yml';

function sha512Base64(buf) {
  return crypto.createHash('sha512').update(buf).digest('base64');
}

function computeDepsSignature(dependencies) {
  const deps = dependencies && typeof dependencies === 'object' ? dependencies : {};
  const pairs = Object.keys(deps)
    .sort()
    .map((k) => `${k}@${deps[k]}`);
  return crypto.createHash('sha256').update(pairs.join('\n')).digest('hex');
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

/** 解析 patch.yml，返回 null 表示格式无效 */
function readPatchYml(text) {
  const s = String(text || '');
  const get = (key) => {
    const m = s.match(new RegExp(`^${key}:\\s*(\\S+)`, 'm'));
    return m ? m[1].trim().replace(/^['"]|['"]$/g, '') : '';
  };
  const version = get('version');
  const file = /^\s*-\s*url:\s*(\S+)\s*\r?\n\s*sha512:\s*(\S+)\s*\r?\n\s*size:\s*(\d+)/im.exec(s);
  if (!version || !file) return null;
  const electron = get('electron');
  const depsSignature = get('depsSignature');
  const asarSha512 = get('asarSha512');
  const asarSize = parseInt(get('asarSize'), 10) || 0;
  return {
    version,
    electron,
    depsSignature,
    asarSha512,
    asarSize,
    asset: {
      fileName: file[1].trim(),
      sha512: file[2].trim(),
      size: Number(file[3]),
    },
  };
}

/** 探测安装目录是否满足热替换条件 */
function probeInstallDir({ resourcesDir, appAsarPath, unpackedDir }) {
  const resDir = resourcesDir || (appAsarPath ? path.dirname(appAsarPath) : '');
  const asar = appAsarPath || (resDir ? path.join(resDir, 'app.asar') : '');
  const unpacked = unpackedDir || (resDir ? path.join(resDir, 'app.asar.unpacked') : '');
  const nodeModules = path.join(unpacked, 'node_modules');
  if (!resDir || !fs.existsSync(asar) || !fs.existsSync(nodeModules)) {
    return { ok: false, reason: 'missing-structure', resourcesDir: resDir, appAsarPath: asar, unpackedDir: unpacked };
  }
  // 用探针文件验证可写（安装到 Program Files 且未提权时会失败）
  const probe = path.join(resDir, `.fh-write-${process.pid}-${Date.now()}`);
  try {
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
  } catch (_) {
    return { ok: false, reason: 'not-writable', resourcesDir: resDir, appAsarPath: asar, unpackedDir: unpacked };
  }
  return { ok: true, reason: '', resourcesDir: resDir, appAsarPath: asar, unpackedDir: unpacked };
}

/**
 * 判断补丁是否适用于当前安装。
 * runtimeInfo: { currentVersion, electronVersion, depsSignature, installProbe }
 * fullVersion: 最新完整包版本号（必须与补丁版本一致，避免 patch.yml 与 latest.yml 脱节）
 */
function isPatchApplicable(patch, runtimeInfo = {}, fullVersion = '') {
  if (!patch || !patch.version || !patch.asset || !patch.asset.sha512) {
    return { ok: false, reason: 'invalid-patch' };
  }
  const full = String(fullVersion || '').trim();
  if (full && compareVersions(patch.version, full) !== 0) {
    return { ok: false, reason: 'version-mismatch' };
  }
  if (compareVersions(patch.version, runtimeInfo.currentVersion || '0') <= 0) {
    return { ok: false, reason: 'not-newer' };
  }
  if (!patch.electron || !runtimeInfo.electronVersion || patch.electron !== runtimeInfo.electronVersion) {
    return { ok: false, reason: 'electron-mismatch' };
  }
  if (!patch.depsSignature || !runtimeInfo.depsSignature || patch.depsSignature !== runtimeInfo.depsSignature) {
    return { ok: false, reason: 'deps-mismatch' };
  }
  if (!patch.asarSha512) return { ok: false, reason: 'missing-asar-hash' };
  const probe = runtimeInfo.installProbe || {};
  if (!probe.ok) return { ok: false, reason: probe.reason || 'install-not-ready' };
  return { ok: true, reason: '' };
}

/** 校验 gzip 补丁并解压出 app.asar，双重 sha512 校验 */
function inflateAndVerifyPatch(patchBuf, patch) {
  const actualPatchSha = sha512Base64(patchBuf);
  if (patch && patch.asset && patch.asset.sha512 && actualPatchSha !== patch.asset.sha512) {
    throw new Error('增量补丁校验未通过（补丁包 SHA512 不匹配）。');
  }
  let asarBuf;
  try {
    asarBuf = zlib.gunzipSync(patchBuf);
  } catch (_) {
    throw new Error('增量补丁解压失败，文件可能已损坏。');
  }
  if (patch && patch.asarSha512 && sha512Base64(asarBuf) !== patch.asarSha512) {
    throw new Error('增量补丁校验未通过（app.asar SHA512 不匹配）。');
  }
  if (patch && patch.asarSize && asarBuf.length !== patch.asarSize) {
    throw new Error(`增量补丁大小不一致：期望 ${patch.asarSize}，实际 ${asarBuf.length}。`);
  }
  return asarBuf;
}

/**
 * 纯 ASCII 的 Node 替换器源码（以 ELECTRON_RUN_AS_NODE=1 运行安装目录的 exe）。
 * 所有含中文的路径都从 argv[2] 指向的 UTF-8 JSON 参数文件读取，避免代码页问题。
 */
const REPLACER_SCRIPT = [
  "'use strict';",
  "const fs=require('fs'),path=require('path'),crypto=require('crypto');",
  "const cfg=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));",
  "const sleep=(ms)=>new Promise((r)=>setTimeout(r,ms));",
  "function alive(pid){try{process.kill(pid,0);return true;}catch(e){return e&&e.code==='EPERM';}}",
  "function sha512(p){return crypto.createHash('sha512').update(fs.readFileSync(p)).digest('base64');}",
  "(async()=>{",
  "  const deadline=Date.now()+20000;",
  "  while(alive(cfg.pid)&&Date.now()<deadline) await sleep(250);",
  "  if(alive(cfg.pid)) process.exit(3);",
  "  let backedUp=false;",
  "  try{",
  "    fs.copyFileSync(cfg.asar,cfg.backup);backedUp=true;",
  "    fs.copyFileSync(cfg.newAsar,cfg.asar);",
  "    if(cfg.asarSha512&&sha512(cfg.asar)!==cfg.asarSha512) throw new Error('sha512 mismatch after replace');",
  "    try{fs.unlinkSync(cfg.tempDir+'/patch.bin');}catch(e){}",
  "    try{fs.unlinkSync(cfg.argsFile);}catch(e){}",
  "    try{fs.unlinkSync(process.argv[1]);}catch(e){}",
  "    if(cfg.exe) spawnDetached(cfg.exe);",
  "    process.exit(0);",
  "  }catch(err){",
  "    if(backedUp){try{fs.copyFileSync(cfg.backup,cfg.asar);}catch(e){}}",
  "    process.exit(4);",
  "  }",
  "})();",
  "function spawnDetached(exe){",
  "  const env=Object.assign({},process.env);delete env.ELECTRON_RUN_AS_NODE;",
  "  const cp=require('child_process').spawn(exe,[],{detached:true,stdio:'ignore',windowsHide:false,env:env});",
  "  cp.on('error',()=>{});cp.unref();",
  "}",
  '',
].join('\n');

function buildReplacerScript() {
  return REPLACER_SCRIPT;
}

/**
 * 启动独立替换进程；调用方应在调用后尽快 app.quit()。
 * 依赖注入 spawnImpl 便于单元测试。
 */
function applyPatch({
  newAsarPath,
  asarSha512,
  resourcesDir,
  appAsarPath,
  exePath,
  pid = process.pid,
  tempDir = '',
  spawnImpl = spawn,
  now = Date.now,
} = {}) {
  const dir = tempDir || path.join(os.tmpdir(), 'fillhero-patch');
  fs.mkdirSync(dir, { recursive: true });
  const asar = appAsarPath || path.join(resourcesDir || '', 'app.asar');
  const backup = `${asar}.bak`;
  const scriptPath = path.join(dir, `apply-${pid}-${now()}.js`);
  const argsPath = path.join(dir, `args-${pid}-${now()}.json`);
  const cfg = {
    pid,
    asar,
    backup,
    newAsar: newAsarPath,
    asarSha512: asarSha512 || '',
    exe: exePath || '',
    argsFile: argsPath,
    tempDir: dir,
  };
  fs.writeFileSync(scriptPath, REPLACER_SCRIPT, 'ascii');
  fs.writeFileSync(argsPath, JSON.stringify(cfg), 'utf8');
  const child = spawnImpl(process.execPath, [scriptPath, argsPath], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  if (child && typeof child.unref === 'function') child.unref();
  return { scriptPath, argsPath, cfg, child };
}

module.exports = {
  PATCH_YML_NAME,
  computeDepsSignature,
  compareVersions,
  readPatchYml,
  probeInstallDir,
  isPatchApplicable,
  inflateAndVerifyPatch,
  buildReplacerScript,
  applyPatch,
  sha512Base64,
};
