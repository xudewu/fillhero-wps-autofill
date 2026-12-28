'use strict';

/**
 * 构建业务增量补丁包（app.asar 热替换）。
 *
 * 原理：完整安装包里只有 Electron 运行时 + 依赖（app.asar.unpacked）较大且几乎不变，
 * 业务代码全在 resources/app.asar（约 2MB，gzip 后约 0.5MB）。
 * 因此发版时在完整 Setup.exe 之外额外产出一个「仅含新 app.asar」的补丁包与 patch.yml。
 * 客户端若检测到 Electron 版本与生产依赖均未变化、且安装目录可写，就只下载这个几百 KB 的补丁，
 * 退出后替换 resources/app.asar 并重启，从而把日常更新流量从 ~100MB 降到 ~0.5MB。
 *
 * 依赖变化（dependencies 签名不同）或 Electron 运行时变化时必须下发完整安装包，由客户端自动回退。
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');

function sha512Base64(bufOrBuffer) {
  return crypto.createHash('sha512').update(bufOrBuffer).digest('base64');
}

/** 由生产依赖（名称+版本，排序后）计算确定性签名 */
function computeDepsSignature(dependencies) {
  const deps = dependencies && typeof dependencies === 'object' ? dependencies : {};
  const pairs = Object.keys(deps)
    .sort()
    .map((k) => `${k}@${deps[k]}`);
  return crypto.createHash('sha256').update(pairs.join('\n')).digest('hex');
}

function readElectronVersion(root = ROOT) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, 'node_modules', 'electron', 'package.json'), 'utf8')).version;
  } catch (_) {
    return '';
  }
}

function buildPatch({
  root = ROOT,
  distDir = path.join(root, 'dist'),
  unpackedDir = '',
} = {}) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const version = pkg.version;
  const resourcesDir = unpackedDir || path.join(distDir, 'win-unpacked', 'resources');
  const asarPath = path.join(resourcesDir, 'app.asar');
  if (!fs.existsSync(asarPath)) {
    throw new Error(`找不到 app.asar：${asarPath}，请先执行 electron-builder 构建。`);
  }
  const asarBuf = fs.readFileSync(asarPath);
  const asarSha512 = sha512Base64(asarBuf);
  const patchBuf = zlib.gzipSync(asarBuf, { level: 9 });
  const patchSha512 = sha512Base64(patchBuf);
  const patchName = `fillhero-patch-${version}.bin`;
  const patchPath = path.join(distDir, patchName);
  fs.mkdirSync(distDir, { recursive: true });
  fs.writeFileSync(patchPath, patchBuf);

  const meta = {
    version,
    electron: readElectronVersion(root),
    depsSignature: computeDepsSignature(pkg.dependencies),
    asarSha512,
    asarSize: asarBuf.length,
    path: patchName,
    sha512: patchSha512,
    size: patchBuf.length,
    generatedAt: new Date().toISOString(),
  };
  const yml = [
    `version: ${meta.version}`,
    `electron: ${meta.electron}`,
    `depsSignature: ${meta.depsSignature}`,
    `asarSha512: ${meta.asarSha512}`,
    `asarSize: ${meta.asarSize}`,
    'files:',
    `  - url: ${meta.path}`,
    `    sha512: ${meta.sha512}`,
    `    size: ${meta.size}`,
    `generatedAt: '${meta.generatedAt}'`,
    '',
  ].join('\n');
  const ymlPath = path.join(distDir, 'patch.yml');
  fs.writeFileSync(ymlPath, yml, 'utf8');
  fs.writeFileSync(path.join(distDir, 'patch-meta.json'), JSON.stringify(meta, null, 2), 'utf8');
  return { ...meta, patchPath, ymlPath, yml };
}

if (require.main === module) {
  try {
    const result = buildPatch();
    console.log(
      `[build-patch] v${result.version} electron=${result.electron} ` +
        `app.asar=${(result.asarSize / 1024).toFixed(0)}KB -> ` +
        `patch=${(result.size / 1024).toFixed(0)}KB (${result.path}), patch.yml ready`
    );
  } catch (err) {
    console.error('[build-patch] failed:', err && err.message ? err.message : err);
    process.exitCode = 1;
  }
}

module.exports = { buildPatch, computeDepsSignature, sha512Base64, readElectronVersion };
