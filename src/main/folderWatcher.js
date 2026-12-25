'use strict';

/**
 * 文件夹自动导入服务（无人值守回填）
 *
 * 工作方式（纯 Node fs 轮询，兼容本地磁盘、U 盘、企业网盘同步目录）：
 *  - 用户在设置里指定一个「投放文件夹」，把填好的 .xlsx 模板放进去即可；
 *  - 每隔 intervalMs（默认 15 秒）扫描一次，并做「文件大小稳定 + mtime 静置时间」检查，
 *    避免把还没复制完成/正在写入的文件提前导入；自动跳过 Excel 打开的锁文件（~$ 开头）；
 *  - 自动识别模板属于哪个填表方案：优先按模板内「填写说明」页里的在线链接 / 方案名称，
 *    其次按文件名前缀（填报表_<方案名>_...xlsx）；
 *  - 默认开启「只填空白格」（skipExisting=true）：自动模式绝不覆盖在线表里已有数据；
 *  - 处理成功的文件移动到 `<文件夹>/已归档/`，有错误/未识别/全空模板移动到 `<文件夹>/需处理/`
 *    并生成 `<文件名>.原因.txt`（UTF-8 BOM，记事本直接可读）。归档移动后原目录不再残留，
 *    天然防止重复导入同一个文件。
 *  - 未登录金山文档时不处理任何文件、不报错移动文件，文件原样保留，登录后自动继续。
 */

const fs = require('fs');
const path = require('path');
const { readTemplateMeta, safeFileName } = require('./templateService');

const ARCHIVE_OK_DIR = '已归档';
const ARCHIVE_FAIL_DIR = '需处理';

function normLink(s) {
  return String(s || '').trim().replace(/\/+$/, '');
}

/** 识别一个模板文件对应的填表方案。返回 { scheme, meta, reason } */
async function matchSchemeForTemplate(filePath, schemes = []) {
  const meta = await readTemplateMeta(filePath);
  const metaLink = normLink(meta['在线表格']);
  const metaName = String(meta['方案名称'] || '').trim();
  const list = Array.isArray(schemes) ? schemes : [];

  if (metaLink) {
    const byLink = list.filter((s) => normLink(s.linkUrl) && normLink(s.linkUrl) === metaLink);
    if (byLink.length) return { scheme: byLink[0], meta, reason: 'meta_link' };
  }
  if (metaName) {
    const byName = list.filter((s) => String(s.name || '').trim() === metaName);
    if (byName.length) return { scheme: byName[0], meta, reason: 'meta_name' };
  }
  const base = path.basename(filePath);
  let best = null;
  for (const s of list) {
    const prefix = `填报表_${safeFileName(s.name)}_`;
    if (base.startsWith(prefix) && (!best || prefix.length > best.prefix.length)) {
      best = { scheme: s, prefix };
    }
  }
  if (best) return { scheme: best.scheme, meta, reason: 'filename' };
  return { scheme: null, meta, reason: 'no_match' };
}

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

class FolderWatchService {
  constructor({
    store,
    fillService,
    isLoggedIn = () => true,
    intervalMs = 15000,
    stableMs = 4000,
    onStatus = () => {},
  }) {
    this.store = store;
    this.fillService = fillService;
    this.isLoggedIn = isLoggedIn;
    this.intervalMs = Math.max(2000, Number(intervalMs) || 15000);
    this.stableMs = Math.max(0, Number(stableMs));
    this.onStatus = onStatus;
    this.timer = null;
    this.scanning = false;
    this.seenFiles = new Map();
    this.lastSummary = { archived: 0, failed: 0 };
    this.state = {
      lastScanAt: 0,
      lastMessage: '',
      archivedCount: 0,
      failedCount: 0,
      recent: [],
    };
  }

  _cfg() {
    const s = this.store.getSettingsInternal ? this.store.getSettingsInternal() : {};
    return {
      folder: String(s.watchFolder || '').trim(),
      enabled: s.watchEnabled === true,
      skipExisting: s.watchSkipExisting !== false,
    };
  }

  getStatus() {
    const c = this._cfg();
    return {
      ...this.state,
      folder: c.folder,
      enabled: c.enabled,
      skipExisting: c.skipExisting,
      running: !!this.timer,
      scanning: !!this.scanning,
      intervalMs: this.intervalMs,
      archiveOkDirName: ARCHIVE_OK_DIR,
      archiveFailDirName: ARCHIVE_FAIL_DIR,
    };
  }

  _emit() {
    try {
      this.onStatus(this.getStatus());
    } catch (_) {
      /* renderer may not be ready */
    }
  }

  _pushRecent(item) {
    this.state.recent = [item, ...(this.state.recent || [])].slice(0, 20);
  }

  /** 根据 store 中当前设置启动、重配或停止监听（启动时与修改配置后调用） */
  syncFromSettings() {
    const c = this._cfg();
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (!c.enabled) {
      this.state.lastMessage = c.folder ? '自动导入已关闭' : '尚未开启自动导入';
      this._emit();
      return this.getStatus();
    }
    if (!c.folder) {
      this.state.lastMessage = '请先选择要监听的文件夹，再开启自动导入';
      this._emit();
      return this.getStatus();
    }
    this.timer = setInterval(() => {
      this._scan().catch(() => {});
    }, this.intervalMs);
    if (this.timer && typeof this.timer.unref === 'function') this.timer.unref();
    this.state.lastMessage = `自动导入已开启：每 ${Math.round(this.intervalMs / 1000)} 秒检查一次`;
    this._emit();
    // 启动后立即做一次扫描（不阻塞调用方）
    this._scan().catch(() => {});
    return this.getStatus();
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this._emit();
  }

  dispose() {
    this.stop();
  }

  async scanNow() {
    return this._scan();
  }

  async _scan() {
    if (this.scanning) return { ok: false, reason: 'busy' };
    const c = this._cfg();
    const folder = c.folder;
    if (!folder || !fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) {
      this.state.lastScanAt = Date.now();
      this.state.lastMessage = folder ? `监听文件夹不存在：${folder}` : '请先设置监听文件夹';
      this._emit();
      return { ok: false, reason: 'folder_missing' };
    }
    if (!this.isLoggedIn()) {
      this.state.lastScanAt = Date.now();
      this.state.lastMessage = '未登录个人金山文档：新放入的模板会保留在文件夹中，登录后自动导入';
      this._emit();
      return { ok: true, paused: true, reason: 'not_logged_in' };
    }

    this.scanning = true;
    this._emit();
    let okCount = 0;
    let failCount = 0;
    const errors = [];
    try {
      const entries = fs.readdirSync(folder, { withFileTypes: true });
      const candidates = entries.filter((e) => {
        if (!e.isFile()) return false;
        const n = e.name;
        if (n.startsWith('~$') || n.startsWith('.')) return false;
        return n.toLowerCase().endsWith('.xlsx');
      }).map((e) => e.name).sort();

      const currentSet = new Set();
      for (const name of candidates) {
        const full = path.join(folder, name);
        currentSet.add(full);
        let st;
        try {
          st = fs.statSync(full);
        } catch (_) {
          continue;
        }
        const nowMs = Date.now();
        const prev = this.seenFiles.get(full);
        if (prev && prev.size !== st.size) {
          this.seenFiles.set(full, { size: st.size, mtimeMs: st.mtimeMs });
          continue; // 文件大小还在变化，等下一轮
        }
        if (!prev) this.seenFiles.set(full, { size: st.size, mtimeMs: st.mtimeMs });
        if (this.stableMs > 0 && nowMs - st.mtimeMs < this.stableMs) continue; // 刚写入，等文件静置稳定

        try {
          const r = await this._processOne(full, c.skipExisting);
          if (r.archived) okCount++;
          if (!r.archived) failCount++;
        } catch (err) {
          const code = err && err.code;
          const msg = (err && err.message) || String(err);
          if (code === 'EBUSY' || code === 'EPERM' || /锁定|占用|resource busy/i.test(msg)) {
            this.state.lastMessage = `文件「${name}」正在被占用（可能已在 Excel 中打开），关闭文件后下次自动处理`;
          } else {
            failCount++;
            this.state.failedCount++;
            this.state.lastMessage = `自动导入「${name}」异常：${msg}`;
            errors.push(`${name}: ${msg}`);
          }
        }
      }
      // 清理已经移走的文件记录
      for (const k of Array.from(this.seenFiles.keys())) {
        if (!currentSet.has(k)) this.seenFiles.delete(k);
      }
      this.state.lastScanAt = Date.now();
      if (okCount || failCount) {
        this.state.lastMessage = `本次处理完成：成功归档 ${okCount} 个，需处理 ${failCount} 个`;
      } else if (!this.state.lastMessage.includes('正在被占用')) {
        this.state.lastMessage = candidates.length
          ? '已扫描：暂无新的已就绪模板（新文件需静置几秒稳定后再处理）'
          : '监听正常：把填好的 .xlsx 模板放进该文件夹即可自动导入';
      }
    } finally {
      this.scanning = false;
      this._emit();
    }
    return { ok: true, archived: okCount, failed: failCount, errors };
  }

  _moveUnique(srcPath, destDir, reasonText) {
    fs.mkdirSync(destDir, { recursive: true });
    const ext = path.extname(srcPath) || '.xlsx';
    const base = path.basename(srcPath, ext);
    let target = path.join(destDir, `${base}${ext}`);
    let n = 1;
    while (fs.existsSync(target)) {
      target = path.join(destDir, `${base}_${stamp()}${n > 1 ? '_' + n : ''}${ext}`);
      n++;
    }
    // 先复制校验再删除源文件，或直接 rename（同盘 rename 原子安全）；失败抛给上层保留原文件
    fs.renameSync(srcPath, target);
    if (reasonText) {
      fs.writeFileSync(`${target}.原因.txt`, '\uFEFF' + `文件：${path.basename(srcPath)}\r\n处理时间：${new Date().toLocaleString('zh-CN', { hour12: false })}\r\n\r\n原因说明：\r\n${reasonText}\r\n`, 'utf8');
    }
    return target;
  }

  _archiveDir(kind) {
    const c = this._cfg();
    return path.join(c.folder, kind === 'ok' ? ARCHIVE_OK_DIR : ARCHIVE_FAIL_DIR);
  }

  async _processOne(full, skipExisting) {
    const fileName = path.basename(full);
    const schemes = this.store.listSchemes();
    const matched = await matchSchemeForTemplate(full, schemes);

    if (!matched.scheme) {
      const reason = '无法识别该模板属于哪个填表方案。请使用填表侠生成且未改名/未修改「填写说明」页的模板；或确认对应方案仍存在于软件中。';
      const dest = this._moveUnique(full, this._archiveDir('fail'), reason);
      this.state.failedCount++;
      this._pushRecent({ time: Date.now(), fileName, status: 'failed', schemeName: '未识别', summary: '未识别方案，已移入「需处理」' });
      this.store.addHistory({
        type: 'write',
        status: 'failed',
        schemeName: '未识别方案',
        summary: `[自动导入] ${fileName} 未识别方案，已移入需处理`,
        detail: reason,
      });
      return { archived: false, dest };
    }

    const scheme = matched.scheme;
    const preview = await this.fillService.previewImport({ schemeId: scheme.id, filePath: full, skipExisting });

    if (preview.issues && preview.issues.length > 0) {
      const lines = preview.issues.slice(0, 10).map((it, i) => `${i + 1}. ${it.message}`);
      const reason = `模板存在 ${preview.issues.length} 个校验问题，未写入任何数据（避免填错位置）：\n${lines.join('\n')}\n请修改模板后重新放入文件夹（或手动在「模板与回填」导入预览）。`;
      const dest = this._moveUnique(full, this._archiveDir('fail'), reason);
      this.state.failedCount++;
      this._pushRecent({ time: Date.now(), fileName, status: 'failed', schemeName: scheme.name, summary: `${preview.issues.length} 个校验错误未写入，已移入「需处理」` });
      this.store.addHistory({
        type: 'write',
        status: 'failed',
        schemeId: scheme.id,
        schemeName: scheme.name,
        summary: `[自动导入] ${fileName} 校验未通过（${preview.issues.length} 项），未写入`,
        detail: preview.issues[0].message,
      });
      return { archived: false, dest, schemeName: scheme.name };
    }

    if (!preview.canWrite) {
      if (preview.cannotReason === 'all_skipped') {
        const skipN = preview.summary.skipExistingCount || 0;
        const dest = this._moveUnique(full, this._archiveDir('ok'), '');
        this.state.archivedCount++;
        this._pushRecent({ time: Date.now(), fileName, status: 'success', schemeName: scheme.name, summary: `在线已有值跳过 ${skipN} 格（0 覆盖），已归档` });
        this.store.addHistory({
          type: 'write',
          status: 'success',
          schemeId: scheme.id,
          schemeName: scheme.name,
          summary: `[自动导入] ${fileName}：在线对应格均已有数据，跳过 ${skipN} 格未覆盖，已归档`,
          detail: '只填空白格模式保护生效',
        });
        return { archived: true, dest, skippedOnly: true };
      }
      // 数值全空
      const reason = '模板里「数值」列全部为空，没有可写入的数据。请先填写数值再导入。';
      const dest = this._moveUnique(full, this._archiveDir('fail'), reason);
      this.state.failedCount++;
      this._pushRecent({ time: Date.now(), fileName, status: 'failed', schemeName: scheme.name, summary: '模板数值全空，已移入「需处理」' });
      this.store.addHistory({
        type: 'write',
        status: 'failed',
        schemeId: scheme.id,
        schemeName: scheme.name,
        summary: `[自动导入] ${fileName} 数值全空未导入`,
        detail: reason,
      });
      return { archived: false, dest, schemeName: scheme.name };
    }

    const result = await this.fillService.executeImport({ previewId: preview.previewId });
    if (result.success) {
      const dest = this._moveUnique(full, this._archiveDir('ok'), '');
      this.state.archivedCount++;
      const skipNote = preview.summary.skipExistingCount ? `（另跳过已有值 ${preview.summary.skipExistingCount} 格）` : '';
      this._pushRecent({ time: Date.now(), fileName, status: 'success', schemeName: scheme.name, summary: `写入 ${result.written} 格、回读通过 ${result.verified} 格${skipNote}，已归档` });
      return { archived: true, dest, result };
    }

    const detail = [
      `本次写入 ${result.written}/${result.total} 格，回读通过 ${result.verified} 格（部分失败或回读不一致）。`,
      '注意：可能有部分数据已写入在线表！请先打开在线表核对后再处理，不要直接原样重复投放。',
      ...(result.failed || []).slice(0, 8).map((f) => `失败 ${f.cellRef}（${f.label}）：${f.reason}`),
      ...(result.mismatches || []).slice(0, 8).map((m) => `不一致 ${m.cellRef}（${m.label}）：期望 ${m.expected}，实际 ${m.actual}`),
    ].join('\n');
    const dest = this._moveUnique(full, this._archiveDir('fail'), detail);
    this.state.failedCount++;
    this._pushRecent({ time: Date.now(), fileName, status: result.status || 'partial', schemeName: scheme.name, summary: `部分/失败写入（${result.written}/${result.total}），已移入「需处理」` });
    return { archived: false, dest, result };
  }
}

module.exports = { FolderWatchService, matchSchemeForTemplate, ARCHIVE_OK_DIR, ARCHIVE_FAIL_DIR };
