'use strict';

/**
 * electron-builder afterPack 钩子：
 *  1) 裁剪 Electron 运行时自带的多余本地化语言包（仅保留 zh-CN / en-US），减小安装包体积；
 *  2) 打印 app.asar 与 unpacked 依赖体积，便于核查增量补丁结构。
 * 只做安全删除，绝不触碰业务代码或依赖。
 */

const fs = require('fs');
const path = require('path');

const KEEP_LOCALES = new Set(['zh-CN.pak', 'en-US.pak']);

function pruneLocales(appOutDir, log = () => {}) {
  const localesDir = path.join(appOutDir, 'locales');
  if (!fs.existsSync(localesDir)) return { removed: 0, bytes: 0, kept: [] };
  let removed = 0;
  let bytes = 0;
  const kept = [];
  for (const name of fs.readdirSync(localesDir)) {
    const full = path.join(localesDir, name);
    let stat;
    try {
      stat = fs.statSync(full);
    } catch (_) {
      continue;
    }
    if (!stat.isFile()) continue;
    if (KEEP_LOCALES.has(name)) {
      kept.push(name);
      continue;
    }
    try {
      bytes += stat.size;
      fs.unlinkSync(full);
      removed++;
    } catch (_) {
      /* 忽略占用中的文件 */
    }
  }
  log(`pruned locales: removed=${removed} bytes=${bytes} kept=${kept.join(',')}`);
  return { removed, bytes, kept };
}

function dirSize(dir) {
  if (!fs.existsSync(dir)) return 0;
  let total = 0;
  const walk = (d) => {
    for (const name of fs.readdirSync(d)) {
      const full = path.join(d, name);
      let st;
      try {
        st = fs.statSync(full);
      } catch (_) {
        continue;
      }
      if (st.isDirectory()) walk(full);
      else total += st.size;
    }
  };
  walk(dir);
  return total;
}

async function afterPack(context) {
  const appOutDir = context && context.appOutDir;
  if (!appOutDir) return;
  const log = (msg) => {
    try {
      console.log('[afterPack]', msg);
    } catch (_) {}
  };
  const res = pruneLocales(appOutDir, log);
  const resourcesDir = path.join(appOutDir, 'resources');
  const asar = path.join(resourcesDir, 'app.asar');
  const unpacked = path.join(resourcesDir, 'app.asar.unpacked');
  log(
    `app.asar=${fs.existsSync(asar) ? fs.statSync(asar).size : 0} bytes, ` +
      `app.asar.unpacked=${dirSize(unpacked)} bytes, ` +
      `locales removed=${res.removed} (${(res.bytes / 1048576).toFixed(1)} MB)`
  );
}

module.exports = afterPack;
module.exports.pruneLocales = pruneLocales;
module.exports.KEEP_LOCALES = KEEP_LOCALES;
