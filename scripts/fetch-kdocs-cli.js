'use strict';

/**
 * 构建前获取金山文档官方 kdocs-cli 到 vendor/kdocs-cli/kdocs-cli.exe（该目录不入 git）。
 * 官方下载地址与 SHA256 均锁定版本，下载后双重校验，确保安装包内置组件完整可信。
 */
const fs = require('fs');
const path = require('path');
const https = require('https');
const { createHash } = require('crypto');
const { extractExeFromZip, CLI_VERSION, CLI_ZIP_URL, CLI_ZIP_SHA256, CLI_EXE_SHA256 } = require('../src/main/kdocsCli');

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

function downloadBuffer(url, redirects = 0) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { timeout: 120000 }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects < 5) {
        res.resume();
        resolve(downloadBuffer(res.headers.location, redirects + 1));
        return;
      }
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`下载失败 HTTP ${res.statusCode}: ${url}`));
        return;
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('下载超时')));
    req.on('error', reject);
  });
}

async function main() {
  const targetDir = path.resolve(__dirname, '..', 'vendor', 'kdocs-cli');
  const target = path.join(targetDir, 'kdocs-cli.exe');
  if (fs.existsSync(target)) {
    const existingHash = sha256(fs.readFileSync(target));
    if (existingHash === CLI_EXE_SHA256) {
      console.log(`[fetch-cli] kdocs-cli ${CLI_VERSION} 已就绪（SHA256 校验一致），跳过下载。`);
      return;
    }
    console.log('[fetch-cli] 本地缓存版本或哈希不一致，重新下载。');
  }
  console.log(`[fetch-cli] 正在从官方 CDN 下载 kdocs-cli ${CLI_VERSION} ...`);
  const zipBuf = await downloadBuffer(CLI_ZIP_URL);
  if (sha256(zipBuf) !== CLI_ZIP_SHA256) {
    throw new Error('kdocs-cli 压缩包 SHA256 校验失败，已中止。');
  }
  const exeBuf = extractExeFromZip(zipBuf);
  if (sha256(exeBuf) !== CLI_EXE_SHA256) {
    throw new Error('kdocs-cli.exe SHA256 校验失败，已中止。');
  }
  fs.mkdirSync(targetDir, { recursive: true });
  fs.writeFileSync(target, exeBuf);
  console.log(`[fetch-cli] 已保存至 ${target}（${exeBuf.length} 字节，SHA256 校验通过）。`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`[fetch-cli] 失败：${err.message || err}`);
    process.exit(1);
  });
}

module.exports = { main };
