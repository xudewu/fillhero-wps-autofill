'use strict';

/* ============================================================
 * 图标与基础工具
 * ============================================================ */

const ICONS = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  upload: '<path d="M12 16V4M7.5 8.5L12 4l4.5 4.5"/><path d="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>',
  download: '<path d="M12 4v12M7.5 11.5L12 16l4.5-4.5"/><path d="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.9-3M4 5v4h4"/><path d="M4 13a8 8 0 0 0 14.9 3M20 19v-4h-4"/>',
  trash: '<path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6.5 7l.8 12a2 2 0 0 0 2 1.8h5.4a2 2 0 0 0 2-1.8L17.5 7"/><path d="M10 11v5M14 11v5"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  checkCircle: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.7 2.7L16.2 9.5"/>',
  alert: '<path d="M12 3.5L2.8 19a1.5 1.5 0 0 0 1.3 2.2h15.8a1.5 1.5 0 0 0 1.3-2.2z"/><path d="M12 9v4.5M12 17v.5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.5v.5"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  arrowRight: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  table: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 9h18M3 14.5h18M9 4v16M15 4v16"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.2 2"/>',
  key: '<path d="M15 7a4 4 0 1 1-3.9 5H4v3h2v2h3v-2h2.1A4 4 0 0 0 15 7z"/><circle cx="16" cy="10" r="1" fill="currentColor" stroke="none"/>',
  book: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z"/><path d="M4 20.5A2.5 2.5 0 0 1 6.5 18H20v3H6.5A2.5 2.5 0 0 1 4 20.5z"/><path d="M9 8h7M9 11.5h5"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.2 1.2"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.2-1.2"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
  shield: '<path d="M12 3l7.5 3v5.5c0 4.6-3.2 8-7.5 9.5-4.3-1.5-7.5-4.9-7.5-9.5V6z"/><path d="M8.7 12l2.3 2.3 4.4-4.5"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M3 3l18 18"/><path d="M10.6 6.1A9.6 9.6 0 0 1 12 6c6 0 9.5 6 9.5 6a16 16 0 0 1-3 3.7M6.2 7.6A16 16 0 0 0 2.5 12S6 18 12 18c1.2 0 2.3-.2 3.3-.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  lock: '<rect x="5" y="10" width="14" height="10" rx="2.5"/><path d="M8 10V7.5a4 4 0 0 1 8 0V10"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9"/><path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/>',
  save: '<path d="M5 3h11l3 3v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M7 3v6h8V3M8 21v-6h8v6"/>',
  edit: '<path d="M4 20h4l11-11a2.8 2.8 0 0 0-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
  duplicate: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  zap: '<path d="M13 2L4.5 13.5H11L10 22l8.5-11.5H12z"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="16" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  spark: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/>',
  bolt: '<path d="M13 2L4.5 13.5H11L10 22l8.5-11.5H12z"/>',
  code: '<path d="M8.5 7L3.5 12l5 5M15.5 7l5 5-5 5M13.5 4l-3 16"/>',
};

function icon(name, cls = '') {
  return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
}

function esc(v) {
  return String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function parseYmd(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return { y, m: mo, d };
}

function ymdKey(dt) {
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

function addDays(key, n) {
  const p = parseYmd(key);
  if (!p) return key;
  return ymdKey(new Date(Date.UTC(p.y, p.m - 1, p.d + n)));
}

function diffDays(startKey, endKey) {
  const a = parseYmd(startKey);
  const b = parseYmd(endKey);
  if (!a || !b) return 0;
  return Math.round((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 86400000);
}

function fmtDateTime(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function fmtDate(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function fmtRelative(ts) {
  if (!ts) return '—';
  const diff = Date.now() - ts;
  if (diff < 60000) return '刚刚';
  if (diff < 3600000) return `${Math.floor(diff / 60000)} 分钟前`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} 小时前`;
  return fmtDateTime(ts);
}

function isSameLocalDay(ts, todayKey) {
  return fmtDate(ts) === todayKey;
}

function colLetter(col) {
  let n = Number(col);
  if (!Number.isInteger(n) || n < 1) return '?';
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch (_) {
    return url || '未填写链接';
  }
}

/* ============================================================
 * 全局状态
 * ============================================================ */

const state = {
  view: 'dashboard',
  app: { version: '1.0.0', today: '' },
  settings: { apiBase: 'https://www.kdocs.cn', autoCheckUpdates: true, hasCustomEndpoints: false },
  auth: { authorized: false, loggedIn: false, loggingIn: false, lastError: '', hasAuthUrl: false },
  schemes: [],
  history: [],
  update: null,

  activeSchemeId: null,
  schemeDraft: null,
  schemeDirty: false,
  schemeAnalyzing: false,
  schemeSaving: false,
  schemeAnalyzeError: '',

  wb: {
    schemeId: null,
    startDate: '',
    endDate: '',
    generating: false,
    genResult: null,
    preview: null,
    previewLoading: false,
    writing: false,
    result: null,
    error: '',
    errorKind: '',
    skipExisting: false,
  },
  cli: null,
  watch: null,
  update: null,
  updateNetOpen: false,
  updateNetDraft: null,
  updateProbe: null,
  updateProbeLoading: false,
  updateNetSaving: false,

  settingsDraft: { apiBase: 'https://www.kdocs.cn' },
  settingsDirty: false,
  settingsSaving: false,
  testing: false,
  testResult: null,
  probeInfo: null,
  modal: null,
  historyFilter: 'all',
};

let toastSeq = 0;

/* ============================================================
 * 启动
 * ============================================================ */

async function boot() {
  try {
    const s = await window.api.getState();
    applyServerState(s);
    const today = state.app.today || fmtDate(Date.now());
    state.wb.startDate = today;
    state.wb.endDate = today;
    if (state.schemes.length) {
      state.activeSchemeId = state.schemes[0].id;
      selectDraft(state.schemes[0]);
      state.wb.schemeId = state.schemes[0].id;
    }
    syncSettingsDraft();
    renderAll();
    if (window.api.onUpdateStatus) {
      window.api.onUpdateStatus((st) => handleUpdateStatus(st));
    }
    if (window.api.onCliStatus) {
      window.api.onCliStatus((st) => {
        state.cli = st;
        const el = document.getElementById('cli-panel');
        if (el) el.innerHTML = renderCliPanel();
      });
    }
    if (window.api.onWatchStatus) {
      window.api.onWatchStatus((st) => {
        state.watch = st;
        const el = document.getElementById('watch-panel');
        if (el) el.innerHTML = renderWatchPanel();
      });
    }
    if (window.api.onLoginStatus) {
      window.api.onLoginStatus(() => {
        refreshServerState().then(() => renderAll()).catch(() => {});
      });
    }
  } catch (err) {
    document.getElementById('view').innerHTML = `<div class="page"><div class="banner error">${icon('alert')} 应用初始化失败：${esc(err.message || err)}</div></div>`;
  }
}

function applyServerState(s) {
  if (!s) return;
  state.app = s.app || state.app;
  state.settings = s.settings || state.settings;
  state.auth = s.auth || state.auth;
  state.schemes = Array.isArray(s.schemes) ? s.schemes : [];
  state.history = Array.isArray(s.history) ? s.history : [];
  if (s.update) {
    state.update = s.update;
    if (s.update.net && !state.updateNetDraft) state.updateNetDraft = clone(s.update.net);
  }
  if (s.cli) state.cli = s.cli;
  if (s.watch) state.watch = s.watch;
}

async function refreshServerState() {
  const s = await window.api.getState();
  applyServerState(s);
  return s;
}

function syncSettingsDraft() {
  state.settingsDraft = {};
  state.settingsDirty = false;
}

const STYLE_FONTS = ['微软雅黑', '等线', '宋体', '黑体', '楷体', '仿宋', 'Arial', 'Calibri', 'Times New Roman'];
const STYLE_SIZES = [9, 10, 11, 12, 14, 16, 18, 20, 24];
const DEFAULT_STYLE = {
  enabled: false, forceReplace: true, fontName: '', fontSize: 0,
  bold: '', italic: '', underline: '', strikeout: '',
  fontColor: '', fillColor: '', decimals: null, thousands: false, percent: false,
  customNumFmt: '', alignH: '', alignV: '', wrap: '',
};

function styleSpecOf(d) {
  return Object.assign({}, DEFAULT_STYLE, (d && d.styleSpec) || {});
}

function triOptions(current, onLabel, offLabel) {
  return `<option value="" ${!current ? 'selected' : ''}>不改（沿用原样式）</option>
    <option value="on" ${current === 'on' ? 'selected' : ''}>${onLabel}</option>
    <option value="off" ${current === 'off' ? 'selected' : ''}>${offLabel}</option>`;
}

function selectDraft(scheme) {
  const d = clone(scheme);
  d.styleSpec = styleSpecOf(d);
  d._snapshotLink = String(scheme.linkUrl || '').trim();
  d._snapshotFileId = String(scheme.fileId || '').trim();
  d._warnings = [];
  d._isNew = false;
  state.schemeDraft = d;
  state.schemeDirty = false;
  state.schemeAnalyzeError = '';
}

function getScheme(id) {
  return state.schemes.find((s) => s.id === id) || null;
}

function getWbScheme() {
  return getScheme(state.wb.schemeId);
}

function enabledRowsOf(scheme) {
  return ((scheme && scheme.rows) || []).filter((r) => r.enabled !== false && !String(r.formula || '').trim() && String(r.label || '').trim());
}

function getNested(obj, path) {
  return path.split('.').reduce((o, k) => (o === null || o === undefined ? undefined : o[k]), obj);
}

function setNested(obj, path, value) {
  const keys = path.split('.');
  let cur = obj;
  for (let i = 0; i < keys.length - 1; i++) {
    const k = keys[i];
    if (cur[k] === undefined || cur[k] === null) cur[k] = /^\d+$/.test(keys[i + 1]) ? [] : {};
    cur = cur[k];
  }
  cur[keys[keys.length - 1]] = value;
}

function syncDraftSnapshotFields(draft) {
  draft._snapshotLink = String(draft.linkUrl || '').trim();
  draft._snapshotFileId = String(draft.fileId || '').trim();
}

/* ============================================================
 * 渲染：侧栏 / 顶栏
 * ============================================================ */

function isConnected() {
  return !!(state.auth && (state.auth.loggedIn || state.auth.authorized));
}

function renderSidebar() {
  document.querySelectorAll('#nav .nav-item').forEach((el) => {
    el.classList.toggle('active', el.dataset.view === state.view);
  });
  const ready = isConnected();
  const dot = document.getElementById('status-dot');
  const title = document.getElementById('status-title');
  const sub = document.getElementById('status-sub');
  dot.classList.toggle('on', ready);
  if (ready) {
    title.textContent = '金山文档已登录';
    sub.textContent = '开箱即用，可直接读写表格';
  } else {
    title.textContent = '尚未登录金山文档';
    sub.textContent = '点「扫码登录金山文档」授权一次';
  }
  const upd = state.update;
  document.getElementById('sidebar-version').textContent = `填表侠 v${state.app.version || '1.3.0'}${upd && upd.status === 'downloaded' ? ' · 新版本已就绪' : ''}`;
}

const VIEW_META = {
  dashboard: { title: '工作台', sub: '把 Excel 里的数据，一键填进在线表格。' },
  schemes: { title: '填表方案', sub: '一个方案对应一张在线表格：设置要填的行，之后就能反复生成模板、导入回填。' },
  workbench: { title: '模板与回填', sub: '生成模板 → 填写数据 → 导入预览 → 一键写入，日期会自动对应到在线表格的列。' },
  history: { title: '执行记录', sub: '查看模板生成、数据回填和授权操作的历史记录。' },
  settings: { title: 'WPS 配置', sub: '官方授权登录个人金山文档一次即可开箱即用，无需脚本、代码或令牌，凭据存于系统凭据管理器。' },
  help: { title: '使用帮助', sub: '几分钟了解完整流程、模板规则和常见问题。' },
};

/* ============================================================
 * 软件更新（检查更新 / 自动更新）
 * ============================================================ */

function fmtBytes(n) {
  const v = Number(n) || 0;
  if (v < 1024) return `${v} B`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(0)} KB`;
  return `${(v / 1024 / 1024).toFixed(1)} MB`;
}

function updateBadge() {
  const u = state.update;
  if (!u || !u.enabled) return '';
  switch (u.status) {
    case 'downloaded':
      return `<button class="btn btn-teal btn-sm" data-action="install-update" title="新版本 v${esc(u.version)} 已下载，点击重启并安装">${icon('download')}${u.downloadKind === 'patch' ? '重启应用补丁' : `重启更新 v${esc(u.version)}`}</button>`;
    case 'downloading':
      return `<button class="btn btn-soft btn-sm" disabled title="正在后台下载新版本">${icon('refresh')}正在下载更新 ${Number(u.percent) || 0}%</button>`;
    case 'available':
      return `<button class="btn btn-soft btn-sm" disabled>${icon('download')}发现新版本 v${esc(u.version)}</button>`;
    case 'checking':
      return `<button class="btn btn-ghost btn-sm" disabled>${icon('refresh')}检查更新中…</button>`;
    default:
      return '';
  }
}

function updateKindTag(u) {
  if (u.updateKind === 'patch' || u.downloadKind === 'patch') {
    const kb = u.patchInfo && u.patchInfo.size ? ` · 仅 ${fmtBytes(u.patchInfo.size)}` : '';
    return `【增量补丁${kb}】`;
  }
  return '';
}

function updateStatusText(u) {
  const tag = updateKindTag(u);
  switch (u.status) {
    case 'disabled':
      return '当前是开发模式或免安装运行，只有安装版才支持自动更新。';
    case 'checking':
      return '正在检查新版本…';
    case 'available':
      return `发现新版本 v${u.version}${tag ? `，${tag}正在准备下载…` : '，正在准备下载…'}`;
    case 'downloading':
      return `正在后台下载新版本 v${u.version}${tag ? ` ${tag}` : ''}… ${Number(u.percent) || 0}%${u.downloadEngine === 'multi-range' ? '（多路并发加速）' : ''}${u.bytesPerSecond ? ` · ${fmtBytes(u.bytesPerSecond)}/s` : ''}`;
    case 'downloaded':
      return `新版本 v${u.version}${tag ? ` ${tag}` : ''} 已下载完成${u.downloadSource ? `（通道：${esc(u.downloadSource.label || u.downloadSource.id)}${u.bytesPerSecond ? ` · ${fmtSpeed(u.bytesPerSecond)}` : ''}）` : ''}，重启软件即可自动安装。`;
    case 'not-available':
      return `当前已是最新版本 v${u.currentVersion}${u.checkedAt ? `（${fmtDateTime(u.checkedAt)} 检查）` : ''}。`;
    case 'error':
      return u.error || '检查更新失败，请稍后重试。';
    default:
      return '尚未检查更新。软件启动后会自动检查。';
  }
}

function renderUpdatePanel() {
  const u = state.update || { status: 'idle', currentVersion: state.app.version || '', enabled: false, autoCheck: true };
  const status = u.status;
  const tone = status === 'error' ? 'error' : status === 'downloaded' || status === 'not-available' ? 'success' : status === 'disabled' ? 'warn' : 'info';
  const busy = status === 'checking' || status === 'downloading';
  const canInstall = status === 'downloaded';
  const canCheck = u.enabled && !busy && status !== 'downloaded';
  const pct = Math.max(0, Math.min(100, Number(u.percent) || 0));
  const progress = status === 'downloading' || status === 'available'
    ? `<div class="update-progress"><div class="update-progress-bar" style="width:${pct}%"></div></div>
       <div class="update-progress-meta"><span>${status === 'available' ? '准备下载…' : `已下载 ${pct}%`}</span><span>${u.total ? `${fmtBytes(u.transferred)} / ${fmtBytes(u.total)}${u.bytesPerSecond ? ` · ${fmtBytes(u.bytesPerSecond)}/s` : ''}` : ''}</span></div>`
    : '';
  const notes = status === 'downloaded' || status === 'available'
    ? (u.releaseNotes ? `<div class="update-notes"><b>更新内容</b><div>${esc(u.releaseNotes).slice(0, 600)}</div></div>` : '')
    : '';
  const latestUrl = u.latestReleaseUrl || 'https://github.com/xudewu/fillhero-wps-autofill/releases/latest';
  const manualFallback = status === 'error'
    ? `<div class="mini-tip" style="margin-top:10px;padding:10px 12px;background:#fff7ed;border:1px solid #fed7aa;border-radius:8px">
        <strong>网络受限也能更新：</strong>当前网络访问 GitHub 不稳定时，点下方「手动下载最新版」在浏览器下载安装包后覆盖安装（方案与登录凭据都会保留）。如果电脑浏览器也打不开 GitHub，可用手机浏览器打开链接下载，或复制链接到下载工具。
       </div>`
    : '';
  return `
    <div class="update-current">
      <span class="update-ver">v${esc(u.currentVersion || state.app.version || '')}</span>
      <span class="update-ver-sub">当前版本${u.feed ? ` · 更新源 GitHub · ${esc(u.feed.owner)}/${esc(u.feed.repo)}` : ''}</span>
    </div>
    <div class="banner ${tone} update-banner">${icon(status === 'error' ? 'alert' : status === 'downloaded' ? 'checkCircle' : status === 'downloading' || status === 'checking' ? 'refresh' : 'info')}<div class="flex-1">${esc(updateStatusText(u))}</div></div>
    ${progress}
    ${notes}
    ${manualFallback}
    <div class="update-actions">
      <button class="btn btn-primary btn-sm" data-action="check-update" ${canCheck ? '' : 'disabled'}>${icon('refresh')}${busy ? '检查中…' : '检查更新'}</button>
      ${canInstall ? `<button class="btn btn-teal btn-sm" data-action="install-update">${icon('download')}立即重启安装</button>` : ''}
      ${status === 'error' ? `<button class="btn btn-teal btn-sm" data-action="open-latest-release">${icon('external')}手动下载最新版</button>` : ''}
      ${u.releaseUrl ? `<button class="btn btn-ghost btn-sm" data-action="open-release">${icon('external')}${status === 'error' ? '全部版本' : '发布页'}</button>` : ''}
      ${status === 'error' ? `<button class="btn btn-ghost btn-sm" data-action="copy-download-link">复制下载链接</button>` : ''}
    </div>
    <label class="update-auto"><input type="checkbox" data-change="auto-check-update" ${u.autoCheck ? 'checked' : ''} ${u.enabled ? '' : 'disabled'}> 启动时自动检查并后台下载更新</label>
    ${renderUpdateNetPanel()}`;
}

const UPDATE_MIRRORS = [
  { id: 'gh-proxy.org', label: 'gh-proxy.org' },
  { id: 'ghproxy.net', label: 'ghproxy.net' },
  { id: 'gh-proxy.com', label: 'gh-proxy.com' },
  { id: 'ghfast.top', label: 'ghfast.top' },
  { id: 'hub.gitmirror.com', label: 'hub.gitmirror.com' },
  { id: 'mirror.ghproxy.com', label: 'mirror.ghproxy.com' },
];

function fmtSpeed(bps) {
  const v = Number(bps) || 0;
  if (v >= 1024 * 1024) return `${(v / 1024 / 1024).toFixed(1)} MB/s`;
  return `${(v / 1024).toFixed(1)} KB/s`;
}

function renderUpdateNetPanel() {
  const u = state.update || {};
  const def = { mode: 'auto', mirrorId: '', customPrefix: '', proxy: '', insecure: false, concurrency: 8 };
  const net = state.updateNetDraft || u.net || def;
  const open = !!state.updateNetOpen;
  const modeLabel = { auto: '自动测速择优', direct: '直连 GitHub', mirror: '指定加速镜像', custom: '自定义加速源' }[net.mode] || '自动测速择优';
  const probe = state.updateProbe || u.lastProbe || null;
  const mirrorOptions = UPDATE_MIRRORS.map((m) => `<option value="${esc(m.id)}" ${net.mirrorId === m.id ? 'selected' : ''}>${esc(m.label)}</option>`).join('');
  const probeRows = probe && Array.isArray(probe.results)
    ? probe.results.map((r) => {
        const pickable = r.ok && (r.id === 'direct' || UPDATE_MIRRORS.some((m) => m.id === r.id) || /^custom/i.test(String(r.id)));
        let prefix = '';
        if (/^custom/i.test(String(r.id))) {
          // 形如 https://mirror.example.com/https://github.com/... -> 取第一段作为前缀
          const m2 = String(r.url || '').match(/^(https?:\/\/[^/]+\/?)/i);
          prefix = m2 ? m2[1] : '';
        }
        return `<tr>
          <td>${esc(r.label || r.id)}</td>
          <td>${r.ok ? `<b style="color:var(--teal,#0d9488)">${fmtSpeed(r.speedBps)}</b>` : '<span class="muted">不可用</span>'}</td>
          <td class="muted" style="font-size:11.5px">${r.ok ? `${fmtBytes(r.bytes)} / ${r.durationMs}ms` : esc(String(r.error || '').slice(0, 42))}</td>
          <td>${pickable ? `<button class="btn btn-link btn-sm" data-action="pick-update-source" data-id="${esc(r.id)}" data-prefix="${esc(prefix)}">选用</button>` : ''}</td>
        </tr>`;
      }).join('')
    : '';
  return `
    <div style="margin-top:12px;border-top:1px dashed var(--line,#e2e8f0);padding-top:10px">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
        <button class="btn btn-ghost btn-sm" data-action="toggle-update-net">${icon('bolt')}网络加速设置${open ? '（收起）' : '（下载慢？点此一键提速）'}</button>
        <span class="pill ${net.mode === 'auto' ? 'teal' : 'blue'}">${esc(modeLabel)} · ${net.concurrency || 8} 路并发</span>
      </div>
      ${open ? `
        <div class="mini-tip" style="margin-top:8px">软件默认<b>自动测速择优 + 多路并发分段下载</b>（实测约比单连接快 8~9 倍），一般无需设置即可明显提速。若仍偏慢或需要走自己的代理，可一键测速并选用最快通道。</div>
        <div class="form-grid" style="margin-top:10px">
          <div class="field">
            <label>下载模式</label>
            <select class="select sm" data-change="update-net-mode">
              <option value="auto" ${net.mode === 'auto' ? 'selected' : ''}>自动测速择优（推荐）</option>
              <option value="direct" ${net.mode === 'direct' ? 'selected' : ''}>直连 GitHub</option>
              <option value="mirror" ${net.mode === 'mirror' ? 'selected' : ''}>指定内置加速镜像</option>
              <option value="custom" ${net.mode === 'custom' ? 'selected' : ''}>自定义加速源</option>
            </select>
          </div>
          ${net.mode === 'mirror' ? `<div class="field"><label>内置加速镜像</label><select class="select sm" data-change="update-net-mirror">${mirrorOptions}</select></div>` : ''}
          ${net.mode === 'custom' ? `<div class="field span-2"><label>自定义加速源前缀</label><input type="text" class="input sm" data-bind="updateNetDraft.customPrefix" value="${esc(net.customPrefix || '')}" placeholder="https://your-gh-mirror.example.com/" spellcheck="false"></div>` : ''}
          <div class="field"><label>HTTP / SOCKS5 代理（可选）</label><input type="text" class="input sm" data-bind="updateNetDraft.proxy" value="${esc(net.proxy || '')}" placeholder="http://127.0.0.1:7890" spellcheck="false"></div>
          <div class="field"><label>并发分段数</label>
            <select class="select sm" data-change="update-net-concurrency">
              ${[4, 8, 12, 16].map((n) => `<option value="${n}" ${Number(net.concurrency) === n ? 'selected' : ''}>${n} 路${n === 8 ? '（推荐）' : ''}</option>`).join('')}
            </select>
          </div>
        </div>
        <label class="update-auto" style="margin-top:6px"><input type="checkbox" data-change="update-net-insecure" ${net.insecure ? 'checked' : ''}> 跳过 TLS 证书校验（仅当出现证书拦截错误时勾选）</label>
        <div class="row" style="gap:8px;margin-top:10px;flex-wrap:wrap">
          <button class="btn btn-ghost btn-sm" data-action="probe-update-sources" ${state.updateProbeLoading ? 'disabled' : ''}>${state.updateProbeLoading ? '<span class="spinner"></span>测速中…' : `${icon('zap')}一键测速各通道`}</button>
          <button class="btn btn-primary btn-sm" data-action="save-update-net" ${state.updateNetSaving ? 'disabled' : ''}>${state.updateNetSaving ? '<span class="spinner"></span>保存中…' : '保存并应用'}</button>
          <button class="btn btn-link btn-sm" data-action="reset-update-net">恢复默认</button>
        </div>
        ${probeRows ? `<table class="rows-table" style="margin-top:10px"><thead><tr><th>通道</th><th>实测速度</th><th>详情</th><th></th></tr></thead><tbody>${probeRows}</tbody></table>
          ${probe && probe.best ? `<div class="mini-tip" style="margin-top:6px">最快通道：<b>${esc(probe.best.label || probe.best.id)}</b>（${fmtSpeed(probe.best.speedBps)}）。点「选用」后会切换为该通道并自动保存。</div>` : ''}` : ''}
      ` : ''}
    </div>`;
}

function handleUpdateStatus(st) {
  if (!st) return;
  const prev = state.update || {};
  state.update = st;
  if (st.status === 'downloaded' && prev.status !== 'downloaded') {
    toast(`新版本 v${st.version} 已下载完成，点击右上角「重启更新」即可安装。`, 'success');
  } else if (st.status === 'error' && prev.status !== 'error' && st.manual) {
    toast(st.error || '检查更新失败', 'error');
  }
  renderSidebar();
  renderTopbar();
  const panel = document.getElementById('update-panel');
  if (panel) panel.innerHTML = renderUpdatePanel();
}

function renderTopbar() {
  const meta = VIEW_META[state.view] || VIEW_META.dashboard;
  const ready = isConnected();
  let actions = updateBadge() + `<button class="btn btn-ghost btn-sm" data-action="goto" data-view="settings"><span class="status-dot ${ready ? 'on' : ''}" style="width:8px;height:8px;box-shadow:none;background:${ready ? '#0fa97f' : '#e6a23c'}"></span>${ready ? '金山文档已登录' : '未登录 · 点此登录'}</button>`;
  if (state.view === 'dashboard' || state.view === 'schemes') {
    actions += `<button class="btn btn-primary" data-action="new-scheme">${icon('plus')}新建方案</button>`;
  } else if (state.view === 'workbench') {
    actions += `<button class="btn btn-ghost" data-action="goto" data-view="history">${icon('clock')}执行记录</button>`;
  } else if (state.view === 'history' && state.history.length) {
    actions += `<button class="btn btn-ghost" data-action="clear-history">${icon('trash')}清空记录</button>`;
    } else if (state.view === 'help') {
      actions += `<button class="btn btn-ghost" data-action="goto" data-view="settings">${icon('key')}登录文档</button>`;
    }
  document.getElementById('topbar').innerHTML = `
    <div>
      <h1 class="page-title">${esc(meta.title)}</h1>
      <p class="page-sub">${esc(meta.sub)}</p>
    </div>
    <div class="top-actions">${actions}</div>`;
}

/* ============================================================
 * 渲染：工作台
 * ============================================================ */

function renderDashboard() {
  const ready = isConnected();
  const today = state.app.today || fmtDate(Date.now());
  const schemes = state.schemes;
  const writeHistory = state.history.filter((h) => h.type === 'write' && h.status === 'success');
  const todayWrites = writeHistory.filter((h) => isSameLocalDay(h.time, today));
  const cellsToday = todayWrites.reduce((sum, h) => sum + (Number(h.count) || 0), 0);
  const lastWrite = writeHistory[0] || null;
  const templateCount = state.history.filter((h) => h.type === 'template').length;

  const cards = schemes.slice(0, 4).map((s) => {
    const rows = enabledRowsOf(s).length;
    const dates = (s.dateColumns || []).length;
    return `
      <div class="scheme-card">
        <div class="scheme-card-top">
          <div class="scheme-avatar">${icon('table')}</div>
          <div class="flex-1">
            <h4 class="truncate">${esc(s.name)}</h4>
            <div class="scheme-link truncate">${esc(hostOf(s.linkUrl))}${s.linkUrl && s.linkUrl.length > 42 ? '…' : ''}</div>
          </div>
          <span class="pill ${rows ? 'teal' : 'amber'}">${rows ? `已选 ${rows} 行` : '未设置行'}</span>
        </div>
        <div class="scheme-meta">
          <span class="meta-chip">${icon('table')}工作表 ${esc(s.worksheetName || '未设置')}</span>
          <span class="meta-chip">${icon('layers')}${rows} 个指标行</span>
          <span class="meta-chip">${icon('calendar')}${dates} 列日期</span>
        </div>
        <div class="scheme-card-foot">
          <button class="btn btn-soft btn-sm" data-action="goto-workbench" data-id="${esc(s.id)}" data-mode="generate">${icon('download')}生成模板</button>
          <button class="btn btn-ghost btn-sm" data-action="goto-workbench" data-id="${esc(s.id)}" data-mode="import">${icon('upload')}导入填表</button>
          <span class="spacer"></span>
          <button class="btn btn-link" data-action="goto-scheme" data-id="${esc(s.id)}">编辑方案</button>
        </div>
      </div>`;
  }).join('');

  const listHtml = schemes.length
    ? `<div class="scheme-cards">${cards}</div>${schemes.length > 4 ? `<div style="text-align:center;margin-top:12px"><button class="btn btn-ghost btn-sm" data-action="goto" data-view="schemes">查看全部 ${schemes.length} 个方案 ${icon('arrowRight')}</button></div>` : ''}`
    : `<div class="empty-state">
         <div class="empty-icon">${icon('table')}</div>
         <h4>还没有填表方案</h4>
         <p>新建一个方案，粘贴金山文档链接，勾选要填的行。之后就能反复生成模板、导入数据并自动回填。</p>
         <button class="btn btn-primary" data-action="new-scheme">${icon('plus')}新建第一个方案</button>
       </div>`;

  const tipHtml = ready
    ? `<div class="mini-tip"><strong>个人金山文档已登录。</strong>授权凭据已保存在 Windows 凭据管理器，打开软件即可直接读写你的在线表格，无需再配置脚本或令牌。</div>`
    : `<div class="mini-tip"><strong>还差一步：登录个人金山文档。</strong>生成模板不需要登录；导入预览和写入在线表格前，授权登录一次即可长期使用。<br><button class="btn btn-link" style="padding-left:0" data-action="goto" data-view="settings">去登录 →</button></div>`;

  const lastWriteText = lastWrite ? fmtRelative(lastWrite.time) : '—';
  const lastWriteHint = lastWrite ? `${lastWrite.schemeName || ''} · ${lastWrite.summary || ''}` : '完成第一次回填后会显示在这里';

  return `
  <div class="page">
    <section class="hero">
      <div class="hero-copy">
        <div class="hero-eyebrow">WPS AUTO-FILL WORKBENCH</div>
        <h2>把 Excel 里的数据，<br>稳稳填进在线表格。</h2>
        <p>设置好要填的行，一键生成模板；填完数据导入，按日期自动对应列、预览确认后写入，并逐格回读校验。</p>
        <div class="hero-actions">
          <button class="btn btn-primary btn-lg" data-action="hero-start">${icon('download')}生成填报模板</button>
          <button class="btn btn-hero-ghost btn-lg" data-action="hero-import">${icon('upload')}导入填好的模板</button>
        </div>
      </div>
      <div class="hero-art" aria-hidden="true">
        <div class="art-card">
          <div class="art-row head"><span>指标</span><span>12/22</span><span>12/23</span><span>12/24</span></div>
          <div class="art-row"><span class="metric">官旗消耗</span><span class="cell filled"></span><span class="cell hot"></span><span class="cell filled"></span></div>
          <div class="art-row"><span class="metric">官旗成交</span><span class="cell filled"></span><span class="cell filled deep"></span><span class="cell"></span></div>
          <div class="art-row"><span class="metric">专卖店消耗</span><span class="cell"></span><span class="cell filled"></span><span class="cell filled"></span></div>
          <div class="art-row"><span class="metric">专卖店成交</span><span class="cell filled"></span><span class="cell filled"></span><span class="cell"></span></div>
        </div>
        <div class="art-chip chip-a">2026-12-23 <span style="color:#93a5c2">→</span> C 列</div>
        <div class="art-chip chip-b"><span class="chip-dot"></span>已回填并校验 12 格</div>
      </div>
    </section>

    <section class="stats-grid">
      <div class="stat-card">
        <div class="stat-icon blue">${icon('table')}</div>
        <div class="flex-1">
          <div class="stat-label">填表方案</div>
          <div class="stat-value">${schemes.length}<small>个</small></div>
          <div class="stat-hint">${schemes.length ? '可随时切换不同链接与表格' : '点击新建你的第一个方案'}</div>
        </div>
      </div>
      <div class="stat-card">
          <div class="stat-icon ${ready ? 'teal' : 'amber'}">${icon(ready ? 'shield' : 'key')}</div>
        <div class="flex-1">
          <div class="stat-label">文档登录</div>
          <div class="stat-value" style="font-size:19px">${ready ? '已登录' : '未登录'}</div>
          <div class="stat-hint">${ready ? '凭据已保存，开箱即用' : '授权登录一次即可'}</div>
        </div>
      </div>
      <div class="stat-card">
        <div class="stat-icon violet">${icon('upload')}</div>
        <div class="flex-1">
          <div class="stat-label">今日已回填</div>
          <div class="stat-value">${cellsToday}<small>格</small></div>
          <div class="stat-hint">${todayWrites.length ? `成功写入 ${todayWrites.length} 次` : '今天还没有写入记录'}</div>
        </div>
      </div>
      <div class="stat-card">
        <div class="stat-icon ${lastWrite ? 'teal' : 'blue'}">${icon('clock')}</div>
        <div class="flex-1">
          <div class="stat-label">最近写入</div>
          <div class="stat-value" style="font-size:19px">${esc(lastWriteText)}</div>
          <div class="stat-hint" title="${esc(lastWriteHint)}">${esc(lastWriteHint)}</div>
        </div>
      </div>
    </section>

    <div class="dash-grid">
      <div>
        <div class="section-head">
          <h3>我的填表方案<span class="hint">${schemes.length ? `共 ${schemes.length} 个 · 已生成模板 ${templateCount} 次` : '还没有方案'}</span></h3>
          ${schemes.length ? `<button class="btn btn-link" data-action="goto" data-view="schemes">管理全部 ${icon('arrowRight')}</button>` : ''}
        </div>
        ${listHtml}
      </div>
      <div class="steps-card card">
        <h3>三步完成一次回填</h3>
        <p>设置一次，之后每天只需填模板、导入。</p>
        <div class="how-step">
          <div class="how-num">1</div>
          <div class="how-body"><strong>选方案 · 设好要填的行</strong><span>粘贴在线表格链接，自动识别日期表头和数据行，勾选要填的指标。</span></div>
        </div>
        <div class="how-step">
          <div class="how-num">2</div>
          <div class="how-body"><strong>生成模板 · 填入数值</strong><span>选择日期（支持一次生成多天），在 Excel 模板的「数值」列填写数据。</span></div>
        </div>
        <div class="how-step">
          <div class="how-num">3</div>
          <div class="how-body"><strong>导入 · 预览 · 写入并校验</strong><span>模板里的日期自动匹配在线列，预览确认后写入，再逐格回读校验。</span></div>
        </div>
        ${tipHtml}
      </div>
    </div>
  </div>`;
}

/* ============================================================
 * 渲染：填表方案
 * ============================================================ */

function renderSchemes() {
  if (!state.schemes.length && !state.schemeDraft) {
    return `
    <div class="page">
      <div class="empty-state" style="padding:64px 24px">
        <div class="empty-icon">${icon('table')}</div>
        <h4>还没有填表方案</h4>
        <p>一个方案对应一张在线表格。粘贴金山文档链接，勾选要填的行，保存后即可生成模板并自动回填。</p>
        <button class="btn btn-primary btn-lg" data-action="new-scheme">${icon('plus')}新建第一个方案</button>
      </div>
    </div>`;
  }
  const d = state.schemeDraft;
  const listItems = state.schemes.map((s) => {
    const active = d && d.id && s.id === d.id;
    return `
      <button class="scheme-item ${active ? 'active' : ''}" data-action="select-scheme" data-id="${esc(s.id)}">
        <div class="scheme-item-name">${esc(s.name)}</div>
        <div class="scheme-item-meta"><span>${esc(s.worksheetName || '未设置工作表')}</span><span class="dot"></span><span>${enabledRowsOf(s).length} 行</span><span class="dot"></span><span>${(s.dateColumns || []).length} 列日期</span></div>
      </button>`;
  }).join('');

  const left = `
    <div class="scheme-list-card card">
      <div class="scheme-list-head"><span>方案列表 · ${state.schemes.length}</span><button class="btn btn-soft btn-sm" data-action="new-scheme">${icon('plus')}新建</button></div>
      <div class="scheme-list">${listItems || '<div class="muted" style="font-size:12px;padding:12px 6px">暂无已保存方案</div>'}</div>
    </div>`;

  if (!d) {
    return `<div class="page"><div class="schemes-layout">${left}<div class="editor-card card"><div class="empty-state" style="border:none"><div class="empty-icon">${icon('edit')}</div><h4>选择一个方案开始编辑</h4><p>或点击左上角「新建」创建一个新方案。</p></div></div></div></div>`;
  }

  const isNew = !d.id;
  if (!d.styleSpec) d.styleSpec = styleSpecOf(d);
  const st = styleSpecOf(d);
  const hasSnapshot = !!d.loadedAt;
  const dates = d.dateColumns || [];
  const rows = d.rows || [];
  const enabledCount = rows.filter((r) => r.enabled !== false && String(r.label || '').trim()).length;
  const warnings = d._warnings || [];

  const aliasText = (r) => Array.isArray(r.aliases) ? r.aliases.join(', ') : String(r.aliases || '');
  const rowsHtml = rows.length
    ? rows.map((r, i) => {
        const isFormula = !!String(r.formula || '').trim();
        const hasWriteFormula = !!String(r.writeFormula || '').trim();
        return `
        <tr class="${r.enabled === false ? 'disabled' : ''}">
          <td class="col-check"><label class="check"><input type="checkbox" data-change="row-enabled" data-index="${i}" ${r.enabled !== false ? 'checked' : ''}></label></td>
          <td class="col-rowno"><input type="number" min="1" class="input sm" data-bind="schemeDraft.rows.${i}.row" data-number="1" value="${esc(r.row)}" title="在线表格中的参考行号（从 1 开始）；智能匹配模式下会自动跟随行号变动"></td>
          <td><input type="text" class="input sm row-label-input" data-bind="schemeDraft.rows.${i}.label" value="${esc(r.label)}" placeholder="${isFormula ? '衍生指标名称' : '指标名称，需与在线表格一致'}"></td>
          <td><input type="text" class="input sm" data-bind="schemeDraft.rows.${i}.aliases" value="${esc(aliasText(r))}" placeholder="可选，如 营收,营业收入" title="数据源里叫法不同时，用逗号分隔多个别名"></td>
          <td class="col-formula"><input type="text" class="input sm mono ${hasWriteFormula ? 'formula-active' : ''}" data-bind="schemeDraft.rows.${i}.writeFormula" value="${esc(r.writeFormula || '')}" placeholder="留空=填数值；如 {v}/1.06" title="写入公式：模板数值用 {v} 代入，把公式本身写入在线表格（如填 100、写 {v}/1.06 → 在线格为 =100/1.06）"></td>
          <td class="col-formula"><input type="text" class="input sm mono" data-bind="schemeDraft.rows.${i}.formula" value="${esc(r.formula || '')}" placeholder="${isFormula ? '如 SUM(R3,R4)' : '留空=手填；填公式=算好结果'}" title="自动计算指标：由软件算出结果数字写入，无需手填（与「写入公式」不同）"></td>
          <td class="col-type">
            <select class="select sm" data-change="row-type" data-index="${i}">
              <option value="number" ${r.type !== 'text' ? 'selected' : ''}>数值</option>
              <option value="text" ${r.type === 'text' ? 'selected' : ''}>文本</option>
            </select>
          </td>
          <td class="col-del"><button class="icon-btn" data-action="remove-row" data-index="${i}" title="删除这一行">${icon('trash')}</button></td>
        </tr>`;
      }).join('')
    : '';

  const snapshotHtml = hasSnapshot
    ? `
      <div class="info-strip">
        <span>文件 ID：<b class="mono">${esc(d.fileId ? d.fileId.slice(0, 18) + (d.fileId.length > 18 ? '…' : '') : '—')}</b></span>
        <span>工作表：<b>${esc(d.worksheetName || '—')}</b></span>
        <span>最近解析：<b>${esc(fmtDateTime(d.loadedAt))}</b></span>
        ${d.fileId ? `<button class="btn btn-link" style="margin-left:auto;padding:0" data-action="copy-text" data-text="${esc(d.fileId)}">${icon('copy')}复制文件 ID</button>` : ''}
      </div>`
    : `<div class="banner info">${icon('info')}<div>粘贴在线表格链接后点击「解析并读取」，软件会自动读取工作表、识别日期表头和指标行。${d.fileId ? '' : '也可以直接填写文件 ID 跳过链接解析。'}</div></div>`;

  const warningsHtml = warnings.length
    ? `<div class="banner warn mt-14">${icon('alert')}<div>${warnings.map((w) => esc(w)).join('<br>')}</div></div>`
    : '';

  const datesHtml = dates.length
    ? `<div class="date-chips">${dates.map((dc) => `<span class="date-chip"><b>${colLetter(dc.col)}</b>${esc(dc.header)}</span>`).join('')}</div>`
    : hasSnapshot
      ? `<div class="banner warn">${icon('alert')}<div>没有识别到日期列。请确认「表头所在行」是否正确，表头格式支持 12月22日、2026-12-22、12/22 等；修改后可点击「刷新工作表结构」。</div></div>`
      : `<div class="banner info">${icon('info')}<div>解析在线表格后，这里会列出识别到的日期列，例如「B 12月22日」。模板里的日期就是靠这些表头匹配列的。</div></div>`;

  const sheetOptions = (d.sheets && d.sheets.length ? d.sheets : d.worksheetName ? [{ name: d.worksheetName }] : []).map((s) => `<option value="${esc(s.name)}" ${s.name === d.worksheetName ? 'selected' : ''}>${esc(s.name)}${s.hidden ? '（隐藏）' : ''}</option>`).join('');

  return `
  <div class="page">
    <div class="schemes-layout">
      ${left}
      <div class="editor-card card">
        <div class="editor-title-row">
          <div>
            <h3>${isNew ? '新建填表方案' : '编辑方案'}</h3>
            <div class="muted" id="dirty-label" style="font-size:12px;margin-top:4px">${state.schemeDirty ? '有未保存的修改' : (isNew ? '填写信息后点击「保存方案」' : '修改后请点击「保存方案」')}</div>
          </div>
          <div class="row">
            ${!isNew ? `<button class="btn btn-ghost btn-sm" data-action="duplicate-scheme" data-id="${esc(d.id)}">${icon('duplicate')}复制方案</button>` : ''}
            ${!isNew ? `<button class="btn btn-danger-soft btn-sm" data-action="delete-scheme" data-id="${esc(d.id)}" data-name="${esc(d.name)}">${icon('trash')}删除</button>` : ''}
          </div>
        </div>

        <div class="editor-section">
          <div class="editor-section-title"><span class="step-mini">1</span>方案与在线表格</div>
          <div class="form-grid">
            <div class="field">
              <label>方案名称</label>
              <input type="text" class="input" data-bind="schemeDraft.name" value="${esc(d.name)}" placeholder="例如：每日经营数据回填" maxlength="60">
            </div>
            <div class="field">
              <label>工作表</label>
              <select class="select" data-change="scheme-sheet" ${sheetOptions ? '' : 'disabled'}>
                ${sheetOptions || '<option value="">解析后选择工作表</option>'}
              </select>
            </div>
            <div class="field span-2">
              <label>在线表格链接 <span class="optional">金山文档 / WPS 云文档分享链接</span></label>
              <div class="input-group">
                <input type="text" class="input" data-bind="schemeDraft.linkUrl" data-change="scheme-link" value="${esc(d.linkUrl)}" placeholder="https://www.kdocs.cn/l/xxxxxxxx" spellcheck="false">
                <button class="btn btn-primary" data-action="analyze-link" ${state.schemeAnalyzing ? 'disabled' : ''}>
                  ${state.schemeAnalyzing ? `<span class="spinner"></span>读取中…` : `${icon('refresh')}解析并读取`}
                </button>
              </div>
              <div class="help">支持 https://www.kdocs.cn/l/xxxx 形式的链接。修改链接后会自动清空旧的解析结果，需要重新解析。</div>
            </div>
            <div class="field span-2">
              <label>文件 ID <span class="optional">可选 · 链接解析失败或不想申请链接权限时直接填写</span></label>
              <input type="text" class="input mono" data-bind="schemeDraft.fileId" data-change="scheme-fileid" value="${esc(d.fileId)}" placeholder="粘贴云文档 file_id；填写后将直接读取该文件" spellcheck="false">
              <div class="help">链接末尾的 /l/xxxx 是分享 ID，不是文件 ID。首次解析链接后软件会自动填入；如果应用没有 kso.file_link.readwrite 权限，可以在这里手动填写 file_id 再点击「解析并读取」。</div>
            </div>
          </div>
          <div class="mt-14">${snapshotHtml}</div>
          ${state.schemeAnalyzeError ? `<div class="banner error mt-14">${icon('alert')}<div>${esc(state.schemeAnalyzeError)}</div></div>` : ''}
          ${warningsHtml}
        </div>

        <div class="editor-section">
          <div class="editor-section-title"><span class="step-mini">2</span>表头与日期列<span class="hint" style="font-weight:400;color:var(--muted);font-size:11.5px;margin-left:4px">表头行和指标列改变后会自动重新读取</span></div>
          <div class="form-grid three">
            <div class="field">
              <label>表头所在行</label>
              <input type="number" min="1" max="100" class="input" data-bind="schemeDraft.headerRow" data-number="1" data-change="scheme-structure" value="${esc(d.headerRow)}">
              <div class="help">日期表头所在的 Excel 行号，例如第 1 行。</div>
            </div>
            <div class="field">
              <label>指标名称所在列</label>
              <input type="number" min="1" max="100" class="input" data-bind="schemeDraft.labelCol" data-number="1" data-change="scheme-structure" value="${esc(d.labelCol)}">
              <div class="help">行标题所在列号：A=1、B=2、C=3…</div>
            </div>
            <div class="field">
              <label>同步在线结构</label>
              <button class="btn btn-ghost" data-action="refresh-sheet" ${state.schemeAnalyzing || (!d.linkUrl && !d.fileId) ? 'disabled' : ''}>${state.schemeAnalyzing ? `<span class="spinner"></span>读取中…` : `${icon('refresh')}刷新工作表结构`}</button>
              <div class="help">重新读取表头与数据行，保留已勾选行和类型。</div>
            </div>
          </div>
          <div class="mt-14">
            <div class="field"><label>识别到的日期列 <span class="optional">${dates.length ? `共 ${dates.length} 列` : ''}</span></label></div>
            ${datesHtml}
          </div>
        </div>

        <div class="editor-section">
          <div class="editor-section-title"><span class="step-mini">3</span>指标行 · 别名与公式<span class="hint" style="font-weight:400;color:var(--muted);font-size:11.5px;margin-left:4px">「写入公式」保留公式本身；「自动计算」由软件算好填结果（表格可左右滑动查看全部列）</span></div>
          ${rows.length ? `
          <div class="rows-wrap">
            <div class="rows-scroll">
              <table class="rows-table">
                <thead><tr><th class="col-check"></th><th class="col-rowno">参考行号</th><th>指标名称</th><th>数据源别名（可选）</th><th class="col-formula">写入公式·保留公式</th><th class="col-formula">自动计算·填结果</th><th class="col-type">数据类型</th><th class="col-del"></th></tr></thead>
                <tbody>${rowsHtml}</tbody>
              </table>
            </div>
          </div>
          <div class="row between mt-8">
            <div class="row" style="gap:8px">
              <button class="btn btn-ghost btn-sm" data-action="add-row">${icon('plus')}添加手填行</button>
              <button class="btn btn-ghost btn-sm" data-action="add-formula-row">${icon('plus')}添加自动计算行</button>
            </div>
            <span class="muted" style="font-size:12px">已启用 <b style="color:var(--primary-700)">${enabledCount}</b> / ${rows.length} 行（写入公式 ${rows.filter((r) => r.enabled !== false && String(r.writeFormula || '').trim()).length} 行 · 自动计算 ${rows.filter((r) => r.enabled !== false && String(r.formula || '').trim()).length} 行）</span>
          </div>` : `
          <div class="banner info">${icon('info')}<div>还没有数据行。解析在线表格后会自动识别指标名称列里的行；也可以点击下方按钮手动添加。</div></div>
          <div class="mt-14"><button class="btn btn-ghost btn-sm" data-action="add-row">${icon('plus')}手动添加一行</button></div>`}
          <details class="rules-help mt-8" ${rows.some((r) => String(r.writeFormula || '').trim()) ? 'open' : ''}>
            <summary>公式怎么用？「写入公式」vs「自动计算」点开看例子</summary>
            <div class="rules-help-body">
              <p><b>① 写入公式（保留公式，推荐给「100 → 100÷1.06」这类换算）：</b>模板里照常填原始数值，软件把数值代入公式，<b>把公式本身写进在线表格</b>，由在线表格计算显示。</p>
              <ul>
                <li>用 <code>{v}</code> 代表模板数值：填 <code>{v}/1.06</code>，模板填 100 → 在线格写入 <code>=100/1.06</code>；填 <code>{v}*1.06</code> → <code>=100*1.06</code>。也支持中文 <code>÷ ×</code> 和 <code>{值}</code>。</li>
                <li>可套任意表格函数与多步运算：<code>ROUND({v}/1.06,2)</code>、<code>({v}-100)*0.15</code>、<code>IF({v}&gt;0,{v}/1.06,0)</code>。</li>
                <li>也能直接写引用其他单元格的公式（不含 <code>{v}</code> 时原样写入）：<code>=C2/1.06</code>、<code>=SUM(C2:C5)</code>、<code>={v}+B2</code>。</li>
                <li>占位符还有 <code>{row}</code>（目标行号）、<code>{col}</code>（目标列字母）、<code>{ref}</code>（目标单元格）、<code>{date}</code>（日期）。</li>
              </ul>
              <div class="preset-row"><span class="muted">点一下填入当前选中的「写入公式」输入框：</span>
                <button class="quick-chip" data-action="preset-write-formula" data-value="{v}/1.06">{v}/1.06（÷1.06）</button>
                <button class="quick-chip" data-action="preset-write-formula" data-value="{v}*1.06">{v}*1.06（×1.06）</button>
                <button class="quick-chip" data-action="preset-write-formula" data-value="ROUND({v}/1.06,2)">ROUND({v}/1.06,2)</button>
                <button class="quick-chip" data-action="preset-write-formula" data-value="{v}*100">{v}*100</button>
              </div>
              <p style="margin-top:10px"><b>② 自动计算（由软件算好填数字）：</b>填在「自动计算·填结果」列，软件按日期算出结果数字写入，<b>不出现在手填模板</b>，适合汇总/差额/环比等派生指标。</p>
              <ul>
                <li>用 <code>R3</code> 引用参考行号 3 的数值，如 <code>SUM(R3, R4) - R5</code>；支持 <code>SUM / AVG / MAX / MIN / DIFF / RATIO / ROUND / ABS / PREV / PREV_RATIO</code>。</li>
                <li><code>PREV</code> 为本指标上一日值，如 <code>ROUND((R3 - PREV) / PREV * 100, 2)</code> 自动算环比增幅（%）。</li>
              </ul>
            </div>
          </details>
        </div>

        <div class="editor-section">
          <div class="editor-section-title"><span class="step-mini">4</span>自动化规则<span class="hint" style="font-weight:400;color:var(--muted);font-size:11.5px;margin-left:4px">让表格行号变动、新日期、不同数据源都能自动适配</span></div>
          <div class="form-grid three">
            <div class="field">
              <label>行定位方式</label>
              <select class="select" data-change="scheme-match-mode">
                <option value="label" ${d.matchMode !== 'row' ? 'selected' : ''}>按指标名智能匹配（推荐）</option>
                <option value="row" ${d.matchMode === 'row' ? 'selected' : ''}>按固定行号</option>
              </select>
              <div class="help">在线表插入/删除行后，按名称+别名自动跟随，不用重新数行号。</div>
            </div>
            <div class="field">
              <label>写入策略</label>
              <select class="select" data-change="scheme-write-mode">
                <option value="overwrite" ${(d.writeMode || 'overwrite') === 'overwrite' ? 'selected' : ''}>覆盖更新（新值写入）</option>
                <option value="skipExisting" ${d.writeMode === 'skipExisting' ? 'selected' : ''}>只填空白格（保护已有值）</option>
                <option value="onlyChanged" ${d.writeMode === 'onlyChanged' ? 'selected' : ''}>仅写有变化的值</option>
              </select>
              <div class="help">每次导入也可在工作台临时覆盖此设置。</div>
            </div>
            <div class="field">
              <label>新日期列</label>
              <label class="switch-line"><input type="checkbox" data-change="scheme-auto-date" ${d.autoAddDateColumn !== false ? 'checked' : ''}> <span>在线缺列时自动补日期列</span></label>
              <div class="help">数据源里出现在线表还没有的日期时，自动新增表头列再写入。</div>
            </div>
          </div>
        </div>

        <div class="editor-section">
          <div class="editor-section-title"><span class="step-mini">5</span>强制样式与数字格式<span class="hint" style="font-weight:400;color:var(--muted);font-size:11.5px;margin-left:4px">写入时强制设置字体、字号、小数位数、加粗等，替换在线表原有样式</span></div>
          <label class="switch-line"><input type="checkbox" data-change="scheme-style-enabled" ${st.enabled ? 'checked' : ''}> <span><b>启用强制样式</b>（不勾选则完全沿用在线表格原有样式）</span></label>
          ${st.enabled ? `
          <div class="style-panel mt-10">
            <div class="row between style-panel-head">
              <label class="switch-line"><input type="checkbox" data-change="scheme-style-force" ${st.forceReplace !== false ? 'checked' : ''}> <span><b>强制替换</b>原有单元格样式</span></label>
              <span class="muted" style="font-size:11.5px">取消则只对原本空白的格应用样式</span>
            </div>
            <div class="form-grid three">
              <div class="field">
                <label>字体</label>
                <select class="select" data-change="scheme-style-field" data-field="fontName">
                  <option value="" ${!st.fontName ? 'selected' : ''}>不改（沿用原字体）</option>
                  ${STYLE_FONTS.map((f) => `<option value="${esc(f)}" ${st.fontName === f ? 'selected' : ''}>${esc(f)}</option>`).join('')}
                </select>
              </div>
              <div class="field">
                <label>字号（pt）</label>
                <select class="select" data-change="scheme-style-field" data-field="fontSize">
                  <option value="0" ${!st.fontSize ? 'selected' : ''}>不改</option>
                  ${STYLE_SIZES.map((n) => `<option value="${n}" ${Number(st.fontSize) === n ? 'selected' : ''}>${n} pt</option>`).join('')}
                </select>
              </div>
              <div class="field">
                <label>粗细</label>
                <select class="select" data-change="scheme-style-field" data-field="bold">${triOptions(st.bold, '强制加粗', '强制常规（去粗）')}</select>
              </div>
              <div class="field">
                <label>斜体</label>
                <select class="select" data-change="scheme-style-field" data-field="italic">${triOptions(st.italic, '强制斜体', '强制不斜体')}</select>
              </div>
              <div class="field">
                <label>下划线</label>
                <select class="select" data-change="scheme-style-field" data-field="underline">${triOptions(st.underline, '加下划线', '去下划线')}</select>
              </div>
              <div class="field">
                <label>删除线</label>
                <select class="select" data-change="scheme-style-field" data-field="strikeout">${triOptions(st.strikeout, '加删除线', '去删除线')}</select>
              </div>
              <div class="field">
                <label>小数位数</label>
                <select class="select" data-change="scheme-style-field" data-field="decimals">
                  <option value="" ${st.decimals === null ? 'selected' : ''}>不改</option>
                  ${[0, 1, 2, 3, 4, 6].map((n) => `<option value="${n}" ${st.decimals === n ? 'selected' : ''}>${n} 位小数${n === 0 ? '（整数）' : ''}</option>`).join('')}
                </select>
              </div>
              <div class="field">
                <label>数字格式增强</label>
                <div class="row" style="gap:12px;flex-wrap:wrap;padding-top:4px">
                  <label class="switch-line"><input type="checkbox" data-change="scheme-style-field" data-field="thousands" ${st.thousands ? 'checked' : ''}> <span>千分位</span></label>
                  <label class="switch-line"><input type="checkbox" data-change="scheme-style-field" data-field="percent" ${st.percent ? 'checked' : ''}> <span>百分比 %</span></label>
                </div>
                <div class="help">百分比会把数值 ×100 显示（如 0.12 → 12%）。</div>
              </div>
              <div class="field">
                <label>自定义数字格式（优先）</label>
                <input type="text" class="input sm mono" data-bind="schemeDraft.styleSpec.customNumFmt" value="${esc(st.customNumFmt)}" placeholder="如 0.00%、#,##0.00、yyyy-mm-dd、@">
                <div class="help">留空则按上面的小数位/千分位/百分比自动生成。</div>
              </div>
              <div class="field">
                <label>字体颜色</label>
                <div class="row" style="gap:6px">
                  <input type="text" class="input sm mono" data-bind="schemeDraft.styleSpec.fontColor" value="${esc(st.fontColor)}" placeholder="不改，如 #FF0000">
                  <input type="color" class="style-color" data-change="scheme-style-color" data-field="fontColor" value="${esc(st.fontColor || '#000000')}" style="${st.fontColor ? '' : 'opacity:.55'}" title="点此选色并填入左侧输入框；左侧留空则不改字体颜色">
                </div>
              </div>
              <div class="field">
                <label>单元格底色</label>
                <div class="row" style="gap:6px">
                  <input type="text" class="input sm mono" data-bind="schemeDraft.styleSpec.fillColor" value="${esc(st.fillColor)}" placeholder="不改，如 #FFF2CC">
                  <input type="color" class="style-color" data-change="scheme-style-color" data-field="fillColor" value="${esc(st.fillColor || '#FFFFFF')}" style="${st.fillColor ? '' : 'opacity:.55'}" title="点此选色并填入左侧输入框；左侧留空则不改单元格底色">
                </div>
              </div>
              <div class="field">
                <label>水平对齐</label>
                <select class="select" data-change="scheme-style-field" data-field="alignH">
                  <option value="" ${!st.alignH ? 'selected' : ''}>不改</option>
                  <option value="left" ${st.alignH === 'left' ? 'selected' : ''}>左对齐</option>
                  <option value="center" ${st.alignH === 'center' ? 'selected' : ''}>居中</option>
                  <option value="right" ${st.alignH === 'right' ? 'selected' : ''}>右对齐</option>
                </select>
              </div>
              <div class="field">
                <label>垂直对齐</label>
                <select class="select" data-change="scheme-style-field" data-field="alignV">
                  <option value="" ${!st.alignV ? 'selected' : ''}>不改</option>
                  <option value="top" ${st.alignV === 'top' ? 'selected' : ''}>靠上</option>
                  <option value="center" ${st.alignV === 'center' ? 'selected' : ''}>垂直居中</option>
                  <option value="bottom" ${st.alignV === 'bottom' ? 'selected' : ''}>靠下</option>
                </select>
              </div>
              <div class="field">
                <label>自动换行</label>
                <select class="select" data-change="scheme-style-field" data-field="wrap">${triOptions(st.wrap, '开启换行', '关闭换行')}</select>
              </div>
            </div>
            <div class="row between mt-8 style-preset-bar">
              <div class="row" style="gap:6px;flex-wrap:wrap">
                <span class="muted" style="font-size:11.5px">快捷套用：</span>
                <button class="btn btn-ghost btn-sm" data-action="style-preset" data-preset="finance">财务两位小数</button>
                <button class="btn btn-ghost btn-sm" data-action="style-preset" data-preset="integer">整数千分位</button>
                <button class="btn btn-ghost btn-sm" data-action="style-preset" data-preset="percent">百分比</button>
                <button class="btn btn-ghost btn-sm" data-action="style-preset" data-preset="emphasis">加粗强调</button>
                <button class="btn btn-ghost btn-sm" data-action="style-clear">清空样式项</button>
              </div>
            </div>
            <details class="rules-help mt-8">
              <summary>样式怎么写进在线表格？</summary>
              <div class="rules-help-body">
                <p>通过金山文档官方「单元格格式」接口，在写入数据后对<b>本次写入的目标单元格</b>设置样式与数字格式，替换这些格原有的字体/字号/数字格式等设置；不勾选「强制替换」时，只对原本空白的格生效，不影响其他未写入区域。</p>
                <p class="muted">字号按 pt 换算为官方 Twip（1pt=20Twip）；颜色用 #RRGGBB；自定义数字格式支持 Excel 语法，如 <code>0.00</code>、<code>#,##0.00</code>、<code>0.00%</code>、<code>¥#,##0.00</code>、<code>yyyy-mm-dd</code>、<code>@</code>（文本）。</p>
              </div>
            </details>
          </div>` : ''}
        </div>

        <div class="editor-foot">
          <div class="left">${isNew ? '保存后会出现在左侧方案列表和工作台中。' : `最后保存：${esc(fmtDateTime(d.updatedAt))}`}</div>
          <div class="right">
            ${!isNew ? `<button class="btn btn-ghost" data-action="reset-scheme">还原修改</button>` : ''}
            <button class="btn btn-primary" data-action="save-scheme" ${state.schemeSaving ? 'disabled' : ''}>${state.schemeSaving ? `<span class="spinner"></span>保存中…` : `${icon('save')}保存方案`}</button>
          </div>
        </div>
      </div>
    </div>
  </div>`;
}

/* ============================================================
 * 渲染：模板与回填
 * ============================================================ */

function wbDateInfo(scheme) {
  const start = state.wb.startDate;
  const end = state.wb.endDate || state.wb.startDate;
  const ps = parseYmd(start);
  const pe = parseYmd(end);
  const rows = enabledRowsOf(scheme).length;
  let error = '';
  let days = 0;
  if (!ps || !pe) error = '请选择开始日期和结束日期。';
  else {
    const diff = diffDays(start, end);
    if (diff < 0) error = '结束日期不能早于开始日期。';
    else if (diff > 365) error = '一次最多生成 366 天的模板，请缩小日期范围。';
    else days = diff + 1;
  }
  const total = days * rows;
  if (!error && rows === 0) error = '这个方案还没有勾选要填的行，请先到「填表方案」设置。';
  else if (!error && total > 5000) error = '模板行数超过 5000 行，请缩小日期范围或减少勾选的行。';
  return { start, end, ps, pe, error, days, rows, total };
}

function renderWorkbench() {
  if (!state.schemes.length) {
    return `
    <div class="page">
      <div class="empty-state" style="padding:64px 24px">
        <div class="empty-icon">${icon('upload')}</div>
        <h4>先创建一个填表方案</h4>
        <p>方案里会设置在线表格链接和要填的行，有了方案才能生成模板并自动回填。</p>
        <button class="btn btn-primary btn-lg" data-action="new-scheme">${icon('plus')}新建填表方案</button>
      </div>
    </div>`;
  }
  const scheme = getWbScheme() || state.schemes[0];
  if (!scheme) return '';
  if (state.wb.schemeId !== scheme.id) state.wb.schemeId = scheme.id;
  const info = wbDateInfo(scheme);
  const ready = isConnected();
  const wb = state.wb;
  const rows = enabledRowsOf(scheme).length;
  const dates = (scheme.dateColumns || []).length;

  const options = state.schemes.map((s) => `<option value="${esc(s.id)}" ${s.id === scheme.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('');

  const derivedCount = ((scheme && scheme.rows) || []).filter((r) => r.enabled !== false && String(r.formula || '').trim()).length;
  const genResultHtml = wb.genResult
    ? `<div class="banner success mt-14">${icon('checkCircle')}<div class="flex-1"><b>模板已生成：</b>${esc(wb.genResult.fileName)}<br>共 ${wb.genResult.totalRows} 行（${wb.genResult.days} 天 × ${wb.genResult.metrics} 个手填指标${derivedCount ? `，另有 ${derivedCount} 个公式指标导入时自动算好` : ''}）。填好「数值」列后回到右侧导入。<br><button class="btn btn-link" style="padding-left:0" data-action="show-in-folder" data-path="${esc(wb.genResult.filePath)}">${icon('folder')}打开所在文件夹</button></div></div>`
    : '';

  const dropContent = !ready
    ? `<div class="dz-icon">${icon('lock')}</div>
       <div class="dz-title">先登录金山文档，再导入模板</div>
       <div class="dz-sub">导入时需要读取在线表头来核对日期列。点击这里去「WPS 配置」授权登录一次。</div>`
    : wb.previewLoading
      ? `<div class="dz-icon"><span class="spinner lg"></span></div><div class="dz-title">正在读取在线表头并生成预览…</div><div class="dz-sub">正在核对日期对应的列和当前单元格内容</div>`
      : wb.preview
        ? `<div class="dz-icon">${icon('file')}</div><div class="dz-title">已导入模板，点击可重新选择文件</div><div class="dz-file">${icon('file')}<span class="truncate">${esc(wb.preview.fileName)}</span></div>`
        : `<div class="dz-icon">${icon('upload')}</div><div class="dz-title">点击选择 或 拖拽 <em>.xlsx / .csv</em> 到这里</div><div class="dz-sub">支持本软件模板，也支持任意 Excel/CSV 数据表（自动识别长表/宽表布局）；数据只会在你确认后写入在线表格</div>`;

  return `
  <div class="page">
    <div class="wb-bar">
      <span class="wb-bar-label">填表方案</span>
      <select class="select" data-change="wb-scheme">${options}</select>
      <div class="wb-bar-meta">
        <span class="pill blue">${icon('table')}${esc(scheme.worksheetName || '未设置工作表')}</span>
        <span class="pill teal">${icon('layers')}${rows} 个指标行</span>
        <span class="pill ${dates ? 'violet' : 'amber'}">${icon('calendar')}${dates} 列日期</span>
      </div>
    </div>

    ${!ready ? `<div class="banner warn mt-14">${icon('alert')}<div>还没有登录个人金山文档：生成模板不受影响；导入预览和写入在线表格前，需要先授权登录一次。</div><button class="btn btn-primary btn-sm" data-action="goto" data-view="settings">去登录</button></div>` : ''}
    ${ready && !dates ? `<div class="banner warn mt-14">${icon('alert')}<div>这个方案还没有识别到在线日期列。生成模板可以继续，但导入时可能无法匹配日期，建议先到「填表方案」点击「刷新工作表结构」。</div><button class="btn btn-ghost btn-sm" data-action="goto-scheme" data-id="${esc(scheme.id)}">去检查方案</button></div>` : ''}
    ${!dates && !scheme.loadedAt ? `<div class="banner info mt-14">${icon('info')}<div>这个方案还没有解析过在线表格结构。如果已配置好表头与行，也可以直接生成模板；否则请先到「填表方案」解析链接。</div></div>` : ''}

    <div class="wb-grid">
      <div class="wb-card card">
        <div class="wb-step"><span class="num">1</span>生成填报模板</div>
        <h3>选择日期，生成专属模板</h3>
        <p class="desc">模板按勾选的指标行生成「日期 / 指标 / 数值」三列，并附带填写说明。日期已预填，只需填写数值。</p>
        <div class="date-range">
          <div class="field"><label>开始日期</label><input type="date" class="input" data-bind="wb.startDate" data-change="wb-dates" value="${esc(wb.startDate)}"></div>
          <div class="arrow">${icon('arrowRight')}</div>
          <div class="field"><label>结束日期</label><input type="date" class="input" data-bind="wb.endDate" data-change="wb-dates" value="${esc(wb.endDate || wb.startDate)}"></div>
        </div>
        <div class="quick-dates">
          <button class="quick-chip" data-action="quick-date" data-mode="today">今天</button>
          <button class="quick-chip" data-action="quick-date" data-mode="yesterday">昨天</button>
          <button class="quick-chip" data-action="quick-date" data-mode="week">本周</button>
          <button class="quick-chip" data-action="quick-date" data-mode="7days">近 7 天</button>
        </div>
        ${info.error ? `<div class="banner error mt-14">${icon('alert')}<div>${esc(info.error)}</div></div>` : ''}
        <div class="gen-summary">
          <div class="big">${info.error ? '—' : info.total}</div>
          <div class="txt">${info.error ? '请先处理上面的提示' : `将生成 <b>${info.days} 天 × ${info.rows} 个指标 = ${info.total} 行</b><br>每个日期会对应在线表头中的同一天列`}</div>
        </div>
        <div class="gen-actions">
          <button class="btn btn-primary btn-lg btn-block" data-action="generate-template" ${wb.generating || info.error ? 'disabled' : ''}>${wb.generating ? `<span class="spinner"></span>正在生成模板…` : `${icon('download')}生成 Excel 模板`}</button>
        </div>
        ${genResultHtml}
      </div>

      <div class="wb-card card">
        <div class="wb-step green"><span class="num">2</span>导入数据，自动适配</div>
        <h3>上传模板或任意 Excel / CSV</h3>
        <p class="desc">智能按指标名定位在线行、自动计算衍生指标、补齐缺失的日期列，并把每个日期映射到对应列；确认预览后才写入并回读校验。</p>
        <div class="dropzone ${!ready ? 'locked' : ''} ${wb.previewLoading ? 'is-loading' : ''}" id="dropzone" data-action="${!ready ? 'goto' : 'pick-template'}" data-view="settings">
          ${dropContent}
        </div>
        <label class="update-auto" style="display:flex;align-items:center;gap:6px;margin-top:12px;cursor:pointer">
          <input type="checkbox" data-change="wb-skip-existing" ${wb.skipExisting ? 'checked' : ''}>
          <span><b>只填空白格</b>：跳过在线表已有数据的单元格，不覆盖他人已填内容</span>
        </label>
        <div class="mini-tip"><strong>怎么自动适配？</strong> 指标按名称/别名跟随行号变化；公式行自动算好或保留公式本身；新日期自动补列；找不到对应列时会明确提示，不会乱填到其他列。需要统一字体、字号、小数位数、加粗等样式时，可在「填表方案 → 强制样式与数字格式」勾选，写入时替换目标格原样式；默认写入策略与只填空白格也可在方案里设置。</div>
      </div>
    </div>

    <div class="card" style="margin-top:18px;padding:18px 22px">
      <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap">
        <div>
          <div class="wb-step green"><span class="num" style="background:var(--teal,#0d9488)">自</span>文件夹自动导入（投放即填）</div>
          <p class="desc" style="margin-top:6px">指定一个文件夹后，把填好的模板 .xlsx 复制进去，软件会自动识别方案、按日期写入并回读校验，成功后移入「已归档」子文件夹。</p>
        </div>
        <div class="row" style="gap:8px;flex-wrap:wrap">
          <button class="btn btn-ghost btn-sm" data-action="watch-pick-folder">${icon('folder')}${(state.watch && state.watch.folder) ? '更换文件夹' : '选择投放文件夹'}</button>
          ${state.watch && state.watch.folder ? `<button class="btn btn-ghost btn-sm" data-action="watch-open-folder">${icon('external')}打开文件夹</button>` : ''}
          <button class="btn btn-primary btn-sm" data-action="watch-scan-now" ${!isConnected() ? 'disabled title="需先登录金山文档"' : ''}>${icon('refresh')}立即扫描一次</button>
        </div>
      </div>
      <div class="muted" style="font-size:12.5px;margin:8px 0;word-break:break-all">投放目录：${state.watch && state.watch.folder ? esc(state.watch.folder) : '尚未选择'}</div>
      <div class="row" style="gap:20px;flex-wrap:wrap">
        <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-size:13px">
          <input type="checkbox" data-change="watch-enabled" ${state.watch && state.watch.enabled ? 'checked' : ''}> 开启后台自动导入
        </label>
        <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-size:13px" title="自动模式默认保护在线已有数据">
          <input type="checkbox" data-change="watch-skip-existing" ${!state.watch || state.watch.skipExisting !== false ? 'checked' : ''}> 自动导入只填空白格（推荐）
        </label>
      </div>
      <div id="watch-panel">${renderWatchPanel()}</div>
    </div>

    ${wb.error ? `<div class="banner error mt-14">${icon('alert')}<div class="flex-1">${esc(wb.error)}</div>${wb.errorKind === 'auth' || wb.errorKind === 'permission' || wb.errorKind === 'config' ? `<button class="btn btn-primary btn-sm" data-action="goto" data-view="settings">去 WPS 配置</button>` : ''}</div>` : ''}

    ${renderPreview()}
    ${renderResult()}
  </div>`;
}

function renderPreview() {
  const wb = state.wb;
  if (wb.previewLoading) {
    return `<div class="preview-card card"><div class="preview-head"><div><h3>写入预览</h3><div class="preview-file">正在读取在线表格并核对数据…</div></div></div><div class="preview-stats"><div class="pstat"><span class="spinner"></span>正在生成预览</div></div></div>`;
  }
  const p = wb.preview;
  if (!p) return '';
  const s = p.summary;
  const issueLimit = 14;
  const issuesHtml = p.issues.length
    ? `<div class="issue-box"><div class="issue-title">${icon('alert')}发现 ${p.issues.length} 个需要处理的问题</div><ul class="issue-list">${p.issues.slice(0, issueLimit).map((it) => `<li>${esc(it.message)}</li>`).join('')}${p.issues.length > issueLimit ? `<li>另有 ${p.issues.length - issueLimit} 项问题未显示…</li>` : ''}</ul></div>`
    : '';
  const warningsHtml = p.labelWarnings && p.labelWarnings.length
    ? `<div class="issue-box warn"><div class="issue-title">${icon('info')}行标签核对提醒（不影响写入，但建议确认）</div><ul class="issue-list">${p.labelWarnings.slice(0, 8).map((w) => `<li>${esc(w)}</li>`).join('')}</ul></div>`
    : '';

  const layoutNames = { template: '本软件模板', long: '长表（日期/指标/数值）', wide_date_cols: '宽表（首列指标，其余列日期）', wide_date_rows: '宽表（首列日期，其余列指标）' };
  const writeModeNames = { overwrite: '覆盖更新', skipExisting: '只填空白格', onlyChanged: '仅写变化值' };
  const autoBoxes = [];
  if (p.layout && p.layout !== 'template') autoBoxes.push(`识别数据源布局：<b>${esc(layoutNames[p.layout] || p.layout)}</b>`);
  if (s.rowCorrectionCount) autoBoxes.push(`按指标名/别名智能校正行号 <b>${s.rowCorrectionCount}</b> 处`);
  if (s.autoAddedColumnCount) autoBoxes.push(`为在线表自动补建日期列 <b>${s.autoAddedColumnCount}</b> 列（确认写入时同步写表头）`);
  if (s.formulaCount) autoBoxes.push(`按方案「写入公式」把模板数值代入，写入公式本身 <b>${s.formulaCount}</b> 格（由在线表格计算）`);
  if (s.derivedCount) autoBoxes.push(`按方案公式自动算出衍生指标 <b>${s.derivedCount}</b> 格`);
  if (s.styleCount && p.style && p.style.summary) {
    autoBoxes.push(`按方案强制设置样式 <b>${s.styleCount}</b> 格（${s.styleForceReplace ? '强制替换原有样式' : '仅空白格应用'}：${esc(p.style.summary)}）`);
  }
  const autoHtml = autoBoxes.length
    ? `<div class="banner info mt-8">${icon('info')}<div>${autoBoxes.map((x) => `<div>${x}</div>`).join('')}</div></div>`
    : '';
  const correctionsHtml = p.rowCorrections && p.rowCorrections.length
    ? `<div class="issue-box warn"><div class="issue-title">${icon('info')}行号智能校正</div><ul class="issue-list">${p.rowCorrections.slice(0, 8).map((rc) => `<li>${esc(rc.message || `${rc.label}：第 ${rc.from} 行 → 第 ${rc.to} 行`)}</li>`).join('')}</ul></div>`
    : '';

  const mapsHtml = p.dateMappings.length
    ? p.dateMappings.map((dm) => {
        if (dm.status === 'ok') {
          return `<span class="map-item ok">${esc(dm.date)}<span class="arrow">→</span>${dm.cols.map((c) => `<b>${esc(c.letter)} 列 · ${esc(c.header)}</b>`).join(' ')}${dm.autoCreated ? '<b class="pill violet">自动补列</b>' : ''}</span>`;
        }
        if (dm.status === 'missing') return `<span class="map-item missing">${esc(dm.date)}<span class="arrow">→</span><b>未找到对应列</b></span>`;
        return `<span class="map-item missing">${esc(dm.date)}<span class="arrow">→</span><b>匹配到多列：${dm.cols.map((c) => c.letter).join('、')}</b></span>`;
      }).join('')
    : '<span class="muted" style="font-size:12px">模板里没有可用的日期</span>';

  const displayCells = p.cells.slice(0, 400);
  const tableHtml = p.cells.length
    ? `<div class="table-wrap table-scroll"><table class="data-table">
        <thead><tr><th>模板行</th><th>日期</th><th>指标</th><th>目标单元格</th><th>当前值</th><th>将写入</th><th>状态</th></tr></thead>
        <tbody>${displayCells.map((c) => {
          const badge = c.skippedExisting ? '<span class="pill teal">跳过已有值</span>' : c.overwrite ? '<span class="pill amber">覆盖</span>' : c.same ? '<span class="pill teal">内容相同</span>' : '<span class="pill blue">新增</span>';
          const isFormulaCell = c.type === 'formula';
          const writeVal = isFormulaCell
            ? `<span class="val-formula">${esc(c.displayValue)}</span>${c.formulaPreviewValue !== null && c.formulaPreviewValue !== undefined ? `<div class="formula-est">预计 ≈ ${esc(c.formulaPreviewValue)}</div>` : ''}`
            : `<span class="val-new">${esc(c.displayValue)}</span>`;
          return `<tr>
            <td class="muted">第 ${c.templateRow} 行</td>
            <td class="cell-date">${esc(c.date)}</td>
            <td>${esc(c.label)}</td>
            <td><span class="cell-ref">${esc(c.cellRef)}</span></td>
            <td>${c.currentValue ? `<span class="val-cur">${esc(c.currentValue)}</span>` : '<span class="val-empty">空</span>'}</td>
            <td>${writeVal}</td>
            <td>${isFormulaCell ? '<span class="pill violet">公式</span> ' : ''}${badge}</td>
          </tr>`;
        }).join('')}</tbody>
      </table></div>
      ${p.cells.length > displayCells.length ? `<div class="muted" style="font-size:11.5px;padding:8px 24px 0">仅展示前 ${displayCells.length} 条，共 ${p.cells.length} 条写入记录。</div>` : ''}`
    : `<div class="empty-state" style="margin:0 24px 18px;padding:24px"><div class="empty-icon">${icon('table')}</div><h4>没有可写入的数据</h4><p>模板里的数值列都是空的，或者日期/指标没有通过校验。填写数值后重新导入即可。</p></div>`;

  const note = p.canWrite
    ? `确认后将把 <b>${s.writeCount}</b> 个单元格写入「<b>${esc(p.online.worksheetName)}</b>」${s.formulaCount ? `（其中 <b>${s.formulaCount}</b> 格写入公式本身，由在线表格自动计算）` : ''}${s.overwriteCount ? `，其中 <b style="color:var(--amber)">${s.overwriteCount}</b> 格已有内容将被覆盖` : '，不覆盖任何已有内容'}${s.skipExistingCount ? `（另按「只填空白格」跳过已有值 ${s.skipExistingCount} 格）` : ''}。写入后会逐格回读校验。`
    : p.cannotReason === 'all_skipped'
      ? `「只填空白格」保护生效：目标单元格在线表里均已有数据（共 ${s.skipExistingCount} 格），本次<b>无需写入任何内容</b>，关闭预览即可。`
      : p.cannotReason === 'no_data'
        ? '模板数值列没有可写入的有效数值，或模板日期/指标未匹配到在线列。填写后重新导入即可。'
        : '请先修正上面的问题，修改模板或方案后重新导入；当前不会写入任何数据。';

  return `
  <div class="preview-card card" id="preview-card">
    <div class="preview-head">
      <div>
        <h3>写入预览</h3>
        <div class="preview-file">${icon('checkCircle')}<span class="truncate">${esc(p.fileName)}</span><span>·</span><span>目标工作表：${esc(p.online.worksheetName)}</span></div>
      </div>
      <button class="btn btn-ghost btn-sm" data-action="clear-preview">${icon('x')}取消本次导入</button>
    </div>
    <div class="preview-stats">
      <div class="pstat green">将写入 <b>${s.writeCount}</b> 格</div>
      <div class="pstat amber">覆盖 <b>${s.overwriteCount}</b> 格</div>
      ${s.sameCount ? `<div class="pstat">内容相同 <b>${s.sameCount}</b> 格</div>` : ''}
      ${s.skipExistingCount ? `<div class="pstat green">只填空白跳过 <b>${s.skipExistingCount}</b> 格</div>` : ''}
      ${s.formulaCount ? `<div class="pstat violet">写入公式 <b>${s.formulaCount}</b> 格</div>` : ''}
      ${s.derivedCount ? `<div class="pstat violet">公式自动算 <b>${s.derivedCount}</b> 格</div>` : ''}
      ${s.autoAddedColumnCount ? `<div class="pstat violet">自动补列 <b>${s.autoAddedColumnCount}</b> 列</div>` : ''}
      ${s.styleCount ? `<div class="pstat violet">强制样式 <b>${s.styleCount}</b> 格</div>` : ''}
      <div class="pstat">空白跳过 <b>${s.blankCount}</b> 行</div>
      ${s.errorCount ? `<div class="pstat red">需修正 <b>${s.errorCount}</b> 项</div>` : ''}
    </div>
    ${autoHtml}
    <div class="mapping-box">
      <div class="mapping-title">${icon('calendar')}数据日期 → 在线表格列 <span class="muted" style="font-weight:400;font-size:11.5px">· 策略：${esc(writeModeNames[p.writeMode] || (p.skipExisting ? '只填空白格' : '覆盖更新'))}</span></div>
      <div class="mapping-list">${mapsHtml}</div>
    </div>
    ${issuesHtml}
    ${correctionsHtml}
    ${warningsHtml}
    ${tableHtml}
    <div class="preview-foot">
      <div class="note">${note}</div>
      <div class="actions">
        <button class="btn btn-ghost" data-action="clear-preview" ${wb.writing ? 'disabled' : ''}>取消</button>
        <button class="btn btn-teal btn-lg" data-action="write-now" ${!p.canWrite || wb.writing ? 'disabled' : ''}>${wb.writing ? `<span class="spinner"></span>正在写入并校验…` : `${icon('upload')}确认写入 ${s.writeCount} 格`}</button>
      </div>
    </div>
  </div>`;
}

function renderResult() {
  const r = state.wb.result;
  if (!r) return '';
  const ok = r.success;
  const detailLines = [];
  (r.failed || []).forEach((f) => detailLines.push(`${f.cellRef}（${f.label}）：${f.reason}`));
  (r.mismatches || []).forEach((m) => detailLines.push(`${m.cellRef}（${m.label}）：期望 ${m.expected}，回读为 ${m.actual}`));
  return `
  <div class="result-card ${ok ? '' : 'fail'}" id="result-card">
    <div class="result-icon">${icon(ok ? 'check' : 'alert')}</div>
    <div class="result-body">
      <h3>${ok ? '回填成功，已回读校验' : r.written > 0 ? '部分写入，请检查详情' : '写入失败'}</h3>
      <p>${ok ? `已把 ${r.total} 个数值写入「${esc(r.sheetName)}」，并逐格回读确认，数据已经上线。` : `本次写入 ${r.written}/${r.total} 格，回读校验通过 ${r.verified} 格。请查看详情，修正后重新导入模板再试。`}</p>
      <div class="result-stats">
        <span class="pstat ${ok ? 'green' : ''}">写入 <b>${r.written}/${r.total}</b> 格</span>
        <span class="pstat ${r.verified === r.total ? 'green' : 'amber'}">校验通过 <b>${r.verified}</b> 格</span>
        ${r.failedCount ? `<span class="pstat red">写入失败 <b>${r.failedCount}</b> 格</span>` : ''}
        ${r.mismatchCount ? `<span class="pstat red">回读不一致 <b>${r.mismatchCount}</b> 格</span>` : ''}
        <span class="pstat">耗时 <b>${(r.durationMs / 1000).toFixed(1)}s</b></span>
      </div>
      ${detailLines.length ? `<div class="detail-box">${detailLines.slice(0, 30).map((l) => esc(l)).join('<br>')}${detailLines.length > 30 ? `<br>…另有 ${detailLines.length - 30} 条` : ''}</div>` : ''}
    </div>
    <div class="result-actions">
      <button class="btn btn-primary" data-action="open-online">${icon('external')}打开在线表格</button>
      <button class="btn btn-ghost" data-action="new-import">${icon('upload')}再填一份</button>
    </div>
  </div>`;
}

/* ============================================================
 * 渲染：执行记录
 * ============================================================ */

function renderHistory() {
  const filters = [
    { key: 'all', label: '全部' },
    { key: 'write', label: '数据回填' },
    { key: 'template', label: '模板生成' },
    { key: 'auth', label: '授权' },
  ];
  const filtered = state.history.filter((h) => state.historyFilter === 'all' || h.type === state.historyFilter);
  const typeMeta = {
    template: { label: '模板生成', icon: 'download' },
    write: { label: '数据回填', icon: 'upload' },
    auth: { label: '授权', icon: 'shield' },
  };
  const statusLabel = { success: '成功', partial: '部分成功', failed: '失败' };

  const rows = filtered.map((h) => {
    const tm = typeMeta[h.type] || { label: h.type, icon: 'info' };
    return `<tr>
      <td class="cell-date" style="white-space:nowrap">${esc(fmtDateTime(h.time))}</td>
      <td><span class="type-badge ${esc(h.type)}">${icon(tm.icon)}${tm.label}</span></td>
      <td>${esc(h.schemeName || '—')}</td>
      <td><div style="font-weight:600;color:var(--ink-2)">${esc(h.summary || '')}</div>${h.detail ? `<div class="muted" style="font-size:11.5px;margin-top:2px;word-break:break-all">${esc(h.detail)}</div>` : ''}</td>
      <td><span class="status-badge ${esc(h.status || 'success')}">${statusLabel[h.status] || h.status || '成功'}</span></td>
    </tr>`;
  }).join('');

  return `
  <div class="page">
    <div class="history-card card">
      <div class="history-head">
        <div><h3>操作记录</h3><p>最多保留最近 100 条；仅记录在本机，不会上传到其他地方。</p></div>
        <div class="row">
          ${filters.map((f) => `<button class="quick-chip" style="${state.historyFilter === f.key ? 'background:var(--primary-soft);border-color:#c9dbff;color:var(--primary-700)' : ''}" data-action="history-filter" data-key="${f.key}">${f.label}</button>`).join('')}
        </div>
      </div>
      ${filtered.length ? `
      <div class="table-wrap" style="max-height:calc(100vh - 300px)">
        <table class="data-table">
          <thead><tr><th>时间</th><th>类型</th><th>方案</th><th>内容</th><th>状态</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>` : `
      <div class="empty-state" style="margin:0 22px 22px;border:none;background:#f9fbfe">
        <div class="empty-icon">${icon('clock')}</div>
        <h4>${state.history.length ? '这个分类下还没有记录' : '还没有执行记录'}</h4>
        <p>生成模板、写入在线表格或完成授权后，记录会出现在这里，方便回查每次填了哪些数据。</p>
      </div>`}
    </div>
  </div>`;
}

/* ============================================================
 * 渲染：WPS 配置
 * ============================================================ */

function renderCliPanel() {
  const c = state.cli || {};
  const ver = c.version || '2.10.4';
  let badge = '<span class="pill blue">首次使用自动下载</span>';
  if (c.downloading) badge = `<span class="pill amber">下载中 ${Number(c.percent) || 0}%</span>`;
  else if (c.error) badge = '<span class="pill amber">下载未成功</span>';
  else if (c.installed) badge = '<span class="pill teal">已就绪</span>';
  const progress = c.downloading
    ? `<div class="update-progress"><div class="update-progress-bar" style="width:${Math.max(0, Math.min(100, Number(c.percent) || 0))}%"></div></div>
       <div class="update-progress-meta"><span>正在从金山官方 CDN 下载并校验组件</span><span>${c.received ? `${fmtBytes(c.received)}${c.total ? ' / ' + fmtBytes(c.total) : ''}` : ''}</span></div>`
    : '';
  return `
    <div style="margin-top:16px;padding-top:14px;border-top:1px dashed var(--line,#e2e8f0)">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
        <div style="font-weight:600;font-size:13px">官方表格组件 kdocs-cli v${esc(ver)} ${badge}</div>
        <div class="row" style="gap:6px">
          <button class="btn btn-ghost btn-sm" data-action="retry-cli-download" ${c.downloading ? 'disabled' : ''}>${icon('refresh')}${c.error || !c.installed ? '下载/重试组件' : '重新校验组件'}</button>
          <button class="btn btn-ghost btn-sm" data-action="reload-cli-spec" title="修改 kdocs-cli-config.json 后点此重载版本配置">重载配置</button>
        </div>
      </div>
      ${progress}
      ${c.error ? `<div class="banner error mt-14">${icon('alert')}<div>${esc(c.error)}<div class="muted" style="font-size:11.5px;margin-top:4px">网络恢复后点击右侧「下载/重试组件」即可重新下载，已下载完成的登录凭据不受影响。</div></div></div>` : ''}
      ${c.warning ? `<div class="banner warn mt-14">${icon('alert')}<div>${esc(c.warning)}</div></div>` : ''}
      <div class="mini-tip" style="margin-top:8px">内置默认 v${esc(c.defaultVersion || '2.10.4')}，下载后会做 SHA256 双重校验。如需升级官方组件版本而无需升级软件，可在配置目录放置 <span class="code-chip">kdocs-cli-config.json</span>（需同时给出 version、zipSha256、exeSha256）。</div>
    </div>`;
}

function renderWatchPanel() {
  const w = state.watch || {};
  const recentHtml = (w.recent && w.recent.length)
    ? `<ul class="issue-list" style="margin:8px 0 0 18px">${w.recent.slice(0, 5).map((r) => `<li><b>${esc(r.fileName)}</b>（${esc(r.schemeName || '')}）：${esc(r.summary || '')}</li>`).join('')}</ul>`
    : '';
  return `
    <div class="banner ${w.enabled && w.running ? 'success' : 'info'}" style="margin-top:12px">
      ${icon(w.enabled && w.running ? 'checkCircle' : 'info')}
      <div class="flex-1">
        <div>${esc(w.lastMessage || (w.enabled ? '自动导入已开启' : '自动导入未开启'))}${w.lastScanAt ? `（最近检查：${fmtDateTime(w.lastScanAt)}）` : ''}</div>
        ${w.enabled && w.folder ? `<div class="muted" style="font-size:11.5px;margin-top:3px">成功文件移到「${esc(w.archiveOkDirName || '已归档')}」；异常文件移到「${esc(w.archiveFailDirName || '需处理')}」并附原因说明文件。` : ''}${w.enabled ? ` 已自动归档 ${w.archivedCount || 0} 个，需人工处理 ${w.failedCount || 0} 个。` : ''}</div>
      </div>
    </div>
    ${recentHtml}`;
}

function renderSettings() {
  const tr = state.testResult;
  const ready = isConnected();
  const loggingIn = !!(state.auth && state.auth.loggingIn);
  const lastError = (state.auth && state.auth.lastError) || '';

  return `
  <div class="page">
    <div class="settings-grid">
      <div class="settings-card card">
        <h3>${icon('key')}登录个人金山文档（官方授权）</h3>
        <p class="desc">使用金山文档官方接口与个人账号 OAuth 授权。不用企业 WPS，不用建脚本、复制代码或手动生成令牌；授权凭据由官方组件保存在 Windows 凭据管理器中，一般有效期约一年。</p>
        <div class="auth-status-box ${ready ? '' : 'off'}">
          <div class="auth-ring">${icon(ready ? 'shield' : loggingIn ? 'refresh' : 'lock')}</div>
          <div class="auth-status-text">
            <h4>${ready ? '已登录个人金山文档' : loggingIn ? '正在等待授权确认…' : '尚未登录'}</h4>
            <p>${ready
              ? '凭据已保存在 Windows 凭据管理器，解析表格、生成模板、导入回填都可以直接使用。'
              : loggingIn
                ? '已弹出内置授权窗口并显示 WPS 扫码 / 登录界面：用个人 WPS 账号扫码或登录确认即可，完成后这里会自动变成「已登录」。'
                : '点「扫码登录金山文档」会直接弹出内置窗口显示官方扫码 / 登录界面，无需复制代码或令牌，也不用切换到浏览器。'}</p>
          </div>
        </div>
        ${loggingIn
          ? `<div class="banner info mt-14">${icon('info')}<div><span class="spinner" style="display:inline-block;width:12px;height:12px;border-width:2px;margin-right:6px;vertical-align:-2px"></span>授权窗口已打开，请在窗口中扫码或登录个人 WPS 账号确认；完成后会自动关闭窗口并变为「已登录」。</div></div>
             <div class="auth-actions mt-14">
               <button class="btn btn-primary" data-action="open-login-embedded">${icon('lock')}${state.auth && state.auth.embeddedOpen ? '重新聚焦授权窗口' : '重新弹出授权窗口'}</button>
               <button class="btn btn-ghost" data-action="open-login-external">${icon('external')}改用浏览器打开</button>
               <button class="btn btn-danger-soft" data-action="cancel-login">取消登录</button>
             </div>`
          : `<div class="auth-actions">
              ${ready
                ? `<button class="btn btn-primary" data-action="refresh-login">${icon('refresh')}刷新登录状态</button>
                   <button class="btn btn-ghost" data-action="test-connection" ${state.testing ? 'disabled' : ''}>${state.testing ? `<span class="spinner"></span>测试中…` : `${icon('zap')}测试连接`}</button>
                   <button class="btn btn-danger-soft" data-action="logout">退出登录</button>`
                : `<button class="btn btn-primary btn-lg" data-action="start-login">${icon('user')}扫码登录金山文档</button>`}
            </div>`}
        ${lastError && !ready ? `<div class="banner warn mt-14">${icon('alert')}<div>${esc(lastError)}</div></div>` : ''}
        ${tr ? `<div class="banner ${tr.ok ? 'success' : 'error'} mt-14">${icon(tr.ok ? 'checkCircle' : 'alert')}<div>${esc(tr.message)}</div></div>` : ''}
        <div id="cli-panel">${renderCliPanel()}</div>
        <div class="mini-tip mt-14"><strong>说明：</strong>仅支持 WPS 个人账号。若你的浏览器当前登录的是企业账号，授权可能受限，请先在浏览器切换为个人金山文档账号后再点登录。</div>
      </div>

      <div>
        <div class="settings-card card" id="update-card">
          <h3>${icon('refresh')}软件更新</h3>
          <p class="desc">软件通过 GitHub Releases 发布新版本：启动时自动检查并在后台下载，下载完成后由你决定何时重启安装。</p>
          <div id="update-panel">${renderUpdatePanel()}</div>
        </div>

        <div class="settings-card card" style="margin-top:18px">
          <h3>${icon('book')}开箱即用三步走</h3>
          <div class="guide-steps">
            <div class="guide-step"><div class="guide-num">1</div><div class="guide-body">点 <b>「扫码登录金山文档」</b>，直接弹出内置窗口显示官方扫码 / 登录界面，确认一次即可。授权凭据保存在 Windows 凭据管理器（通常有效期约一年），<b>不用复制任何代码或令牌</b>。</div></div>
            <div class="guide-step"><div class="guide-num">2</div><div class="guide-body">到「填表方案」粘贴任意个人金山文档分享链接（形如 <span class="code-chip">https://www.kdocs.cn/l/xxxx</span>），点「解析并读取」识别日期表头和指标行，勾选要填的行并保存。不同链接可保存成多个方案。</div></div>
            <div class="guide-step"><div class="guide-num">3</div><div class="guide-body">之后每天只需在「模板与回填」生成模板 → 填数值 → 导入预览 → 确认写入。软件会自动按日期对应列、逐格回读校验。</div></div>
          </div>
        </div>
      </div>
    </div>
  </div>`;
}

/* ============================================================
 * 渲染：使用帮助
 * ============================================================ */

function renderHelp() {
  return `
  <div class="page">
    <div class="help-grid">
      <div>
        <div class="help-card card">
          <h3>四步完成自动填表</h3>
          <p>第一次使用按这个顺序操作，之后每天只需要第 3、4 步。</p>
          <div class="help-list">
            <div class="help-item"><div class="n">1</div><div><h4>登录个人金山文档</h4><p>一次性的准备：在「WPS 配置」点「扫码登录金山文档」，会直接弹出内置窗口显示官方扫码 / 登录界面，扫码或登录个人账号确认一次即可（内置窗口加载受限时可一键改用浏览器）。授权凭据存在系统凭据管理器，之后无需重复登录，也不用复制代码、建脚本或生成令牌；无需企业 WPS。</p></div></div>
            <div class="help-item"><div class="n">2</div><div><h4>设置填表方案</h4><p>在「填表方案」粘贴在线表格链接并点击「解析并读取」。软件会识别日期表头（如 12月22日）和指标行（如 官旗消耗），勾选你要填的行并保存。不同链接、不同表格可以保存成多个方案。</p></div></div>
            <div class="help-item"><div class="n">3</div><div><h4>生成模板并填写</h4><p>在「模板与回填」选择日期（支持一次生成多天），点击「生成 Excel 模板」。打开生成的 .xlsx，只需在「数值」列填数；日期已预填，改动日期就能把数据填到别的日期列。</p></div></div>
            <div class="help-item"><div class="n">4</div><div><h4>导入预览并写入</h4><p>回到「模板与回填」上传填好的模板。软件读取在线表头，把每个日期映射到对应列并列出预览；确认无误后点击「确认写入」，写入后会自动逐格回读校验。</p></div></div>
          </div>
        </div>

        <div class="help-card card" style="margin-top:18px">
          <h3>模板填写规则</h3>
          <p>只要不破坏「填报数据」工作表的表头和指标名称，就不会填错位置。</p>
          <table class="rule-table">
            <tr><td>表头</td><td>第 1 行固定为「日期 / 指标 / 数值」，请不要改名、调换顺序或插入标题行。</td></tr>
            <tr><td>日期</td><td>推荐保持模板预填的 <span class="code-chip">2026-12-23</span> 格式；也支持 <span class="code-chip">2026/12/23</span>、<span class="code-chip">2026年12月23日</span> 或 Excel 日期格式。只有月日时会自动补当前年份。</td></tr>
            <tr><td>指标</td><td>必须与方案里勾选的行名称一致（忽略首尾空格）。不在方案里的指标会报错并阻止写入。</td></tr>
            <tr><td>数值</td><td>支持 <span class="code-chip">1234.56</span>、<span class="code-chip">1,234.56</span>、<span class="code-chip">¥1234</span>、<span class="code-chip">12%</span>（写成 0.12）。数值为空的行会被跳过；文本类型的行可填任意文字。</td></tr>
            <tr><td>重复</td><td>同一日期、同一指标出现两行会报错，避免不确定写哪一行。请删除重复行。</td></tr>
            <tr><td>缺失日期</td><td>如果模板里的日期在在线表头找不到对应列，会提示「找不到日期对应的列」并阻止写入；请先在线添加该日期列，或修改模板日期。</td></tr>
          </table>
        </div>

        <div class="help-card card" style="margin-top:18px">
          <h3>日期是怎么对应到列的？</h3>
          <p>软件每次导入都会重新读取在线表格的表头行，再按以下规则匹配：</p>
          <table class="rule-table">
            <tr><td>无年份表头</td><td>如「12月22日」「12/22」「12.22」，按<b>月-日</b>匹配。模板填 2026-12-23 或 2025-12-23 都会写入「12月23日」那一列。</td></tr>
            <tr><td>带年份表头</td><td>如「2026-12-23」「2026年12月23日」，按<b>完整年月日</b>匹配；年份不同不会写入。</td></tr>
            <tr><td>多列同日期</td><td>如果表头里有多个相同日期列，软件会报「匹配到多列」并停止，避免写错；请先让表头日期唯一。</td></tr>
            <tr><td>示例</td><td>模板日期 2026-12-23、指标「官旗消耗」→ 在线表头 C1 是「12月23日」、A2 是「官旗消耗」→ 写入单元格 <b>C2</b>。</td></tr>
          </table>
        </div>
      </div>

      <div>
        <div class="help-card card">
          <h3>常见问题</h3>
          <div class="faq-item"><h4>需要企业 WPS 或开放平台应用吗？</h4><p>都不需要。软件用的是你自己的个人金山文档账号，在内置窗口登录一次即可，不用营业执照、AppID、AppSecret，也不用复制代码或生成令牌。</p></div>
          <div class="faq-item"><h4>提示「还没有登录」或 401 / 403 怎么办？</h4><p>登录状态可能已过期。到「WPS 配置」点「退出登录」后再点「登录金山文档」重新授权，然后点「刷新登录状态」或「测试连接」即可。</p></div>
          <div class="faq-item"><h4>提示「没有权限」或写入失败？</h4><p>请确认登录的金山文档账号对目标在线表格有编辑权限；目标表格需为金山文档在线表格（不是本地文件或仅能查看的分享链接）。</p></div>
          <div class="faq-item"><h4>提示「接口尚未对齐」怎么办？</h4><p>金山文档网页端接口会随版本调整。到「WPS 配置 → 首次接入 / 接口自检」点「打开目标表格并采集」，等页面完整显示后关闭，再点「采集接口日志」把日志发给开发者适配即可，你不需要懂技术细节。</p></div>
          <div class="faq-item"><h4>为什么导入后提示缺少日期列？</h4><p>说明模板里的日期在在线表头里找不到。请检查在线表头是否是「12月23日」「2026-12-23」「12/23」这类可识别格式，或者在线表格是否还没有添加该日期列。</p></div>
          <div class="faq-item"><h4>写入后显示「回读不一致」？</h4><p>可能是数值格式差异（如百分比、四舍五入）或在线表格有公式/格式影响显示。结果页会列出具体单元格、期望值和回读值，按提示检查即可；有问题的数据可以修正后重新导入。</p></div>
          <div class="faq-item"><h4>数据保存在哪里？</h4><p>方案与执行记录保存在本机用户目录；登录凭据由金山文档官方工具保存在 Windows 凭据管理器。软件只通过官方接口读写你指定的在线表格，不会把数据发送到其他服务器。</p></div>
          <div class="faq-item"><h4>软件怎么检查和安装更新？会每次都下一百多兆吗？</h4><p>不会。检查更新本身只读取几百字节的版本信息，只在有新版本时才下载。常规版本更新采用增量补丁（约 0.5 MB）：只更新业务代码，退出后自动替换并重启，不用重装、不耗大流量；只有软件运行内核或依赖变化、或网络异常时才会回退下载完整安装包（约 115 MB）。右上角会出现「重启更新」按钮，方案和配置都会保留。也可以在「WPS 配置」页的「软件更新」卡片里手动检查，或关闭自动检查。</p></div>
        </div>

        <div class="help-card card" style="margin-top:18px">
          <h3>使用小贴士</h3>
          <div class="faq-item"><h4>一次填多天</h4><p>生成模板时把结束日期往后选，模板会按「每天 × 每个指标」生成多行；一次导入就能回填多天数据。</p></div>
          <div class="faq-item"><h4>覆盖前有确认</h4><p>如果目标单元格已有不同内容，预览里会用黄色「覆盖」标记，写入前还会再确认一次。</p></div>
          <div class="faq-item"><h4>多个表格用多个方案</h4><p>每个方案独立保存链接、工作表、表头和行设置，工作台顶部可以随时切换。</p></div>
          <div class="faq-item"><h4>行号变了怎么办</h4><p>在线表格插入/删除行后，回到「填表方案」点「刷新工作表结构」，核对行号和指标名称后保存。导入时如果发现行标签不一致也会提醒你。</p></div>
        </div>
      </div>
    </div>
  </div>`;
}

/* ============================================================
 * 总渲染
 * ============================================================ */

function renderView() {
  const view = document.getElementById('view');
  const scrollTop = view.scrollTop;
  let html = '';
  switch (state.view) {
    case 'schemes':
      html = renderSchemes();
      break;
    case 'workbench':
      html = renderWorkbench();
      break;
    case 'history':
      html = renderHistory();
      break;
    case 'settings':
      html = renderSettings();
      break;
    case 'help':
      html = renderHelp();
      break;
    default:
      html = renderDashboard();
  }
  view.innerHTML = html;
  view.scrollTop = scrollTop;
}

function renderAll() {
  renderSidebar();
  renderTopbar();
  renderView();
}

function renderModal() {
  const root = document.getElementById('modal-root');
  const m = state.modal;
  if (!m) {
    root.innerHTML = '';
    return;
  }
  // 通用确认弹窗
  const iconHtml = m.danger ? icon('trash') : icon('alert');
  root.innerHTML = `
  <div class="modal-backdrop">
    <div class="modal sm">
      <div class="confirm-icon ${m.danger ? 'danger' : ''}">${iconHtml}</div>
      <div class="modal-head" style="margin-bottom:6px"><div><h3>${esc(m.title)}</h3>${m.message ? `<p>${esc(m.message)}</p>` : ''}</div></div>
      ${m.list && m.list.length ? `<div class="confirm-list">${m.list.map((l) => `<div>${esc(l)}</div>`).join('')}${m.more ? `<div class="muted">…另有 ${m.more} 项</div>` : ''}</div>` : ''}
      <div class="modal-foot">
        <button class="btn btn-ghost" data-action="modal-cancel">${esc(m.cancelText || '取消')}</button>
        <button class="btn ${m.danger ? 'btn-danger' : 'btn-primary'}" data-action="modal-ok">${esc(m.confirmText || '确认')}</button>
      </div>
    </div>
  </div>`;
}

/* ============================================================
 * Toast / 确认框
 * ============================================================ */

function toast(message, type = 'info', title = '') {
  const root = document.getElementById('toast-root');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  const ic = type === 'success' ? 'checkCircle' : type === 'error' ? 'alert' : 'info';
  el.innerHTML = `${icon(ic)}<div>${title ? `<div class="t-title">${esc(title)}</div>` : ''}<div>${esc(message)}</div></div>`;
  root.appendChild(el);
  const id = ++toastSeq;
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 220);
  }, type === 'error' ? 5200 : 3200);
  return id;
}

function showConfirm({ title, message = '', confirmText = '确认', cancelText = '取消', danger = false, list = [], more = 0 }) {
  return new Promise((resolve) => {
    state.modal = { title, message, confirmText, cancelText, danger, list, more, resolve };
    renderModal();
  });
}

function closeModal(result) {
  const m = state.modal;
  state.modal = null;
  renderModal();
  if (m && m.resolve) m.resolve(!!result);
}

async function copyText(text, okMsg = '已复制到剪贴板') {
  try {
    await navigator.clipboard.writeText(String(text));
    toast(okMsg, 'success');
  } catch (_) {
    try {
      const ta = document.createElement('textarea');
      ta.value = String(text);
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      toast(okMsg, 'success');
    } catch (e) {
      toast('复制失败，请手动选择复制。', 'error');
    }
  }
}

/* ============================================================
 * 导航与离开保护
 * ============================================================ */

async function guardSchemeDirty() {
  if (!state.schemeDirty || !state.schemeDraft) return true;
  return showConfirm({
    title: '放弃未保存的修改？',
    message: '当前方案有修改还没有保存，继续操作会丢失这些修改。',
    confirmText: '放弃修改',
    cancelText: '继续编辑',
    danger: true,
  });
}

async function navigate(view) {
  if (!VIEW_META[view]) return;
  if (state.view === 'schemes' && view !== 'schemes') {
    const ok = await guardSchemeDirty();
    if (!ok) return;
    if (state.schemeDirty) {
      // 用户选择放弃修改：丢弃草稿，恢复为已保存内容
      const saved = state.schemeDraft && state.schemeDraft.id ? getScheme(state.schemeDraft.id) : getScheme(state.activeSchemeId) || state.schemes[0];
      if (saved) {
        state.activeSchemeId = saved.id;
        selectDraft(saved);
      } else {
        state.schemeDraft = null;
        state.activeSchemeId = null;
        state.schemeDirty = false;
      }
    }
  }
  state.view = view;
  if (view === 'schemes') {
    // 进入方案页时，如果草稿为空则选中当前方案
    if (!state.schemeDraft) {
      const s = getScheme(state.activeSchemeId) || state.schemes[0];
      if (s) {
        state.activeSchemeId = s.id;
        selectDraft(s);
      }
    }
  }
  if (view === 'workbench') {
    if (!getWbScheme() && state.schemes.length) {
      state.wb.schemeId = state.schemes[0].id;
      resetWbTransient();
    }
  }
  if (view === 'settings') {
    if (!state.settingsDirty) syncSettingsDraft();
    state.testResult = null;
  }
  renderAll();
  document.getElementById('view').scrollTop = 0;
}

function resetWbTransient() {
  state.wb.preview = null;
  state.wb.result = null;
  state.wb.error = '';
  state.wb.errorKind = '';
  state.wb.genResult = null;
  state.wb.previewLoading = false;
}

/* ============================================================
 * 方案相关逻辑
 * ============================================================ */

function markSchemeDirty() {
  state.schemeDirty = true;
  const el = document.getElementById('dirty-label');
  if (el) el.textContent = '有未保存的修改';
}

function mergeAnalyzedRows(existingRows, detectedRows) {
  const existing = existingRows || [];
  const used = new Set();
  const out = detectedRows.map((r) => {
    let matchIdx = existing.findIndex((e, i) => !used.has(i) && Number(e.row) === Number(r.row) && String(e.label || '').trim() === r.label);
    if (matchIdx === -1) {
      matchIdx = existing.findIndex((e, i) => !used.has(i) && String(e.label || '').trim() === r.label);
    }
    if (matchIdx >= 0) {
      used.add(matchIdx);
      const e = existing[matchIdx];
      return { row: r.row, label: r.label, type: e.type === 'text' ? 'text' : 'number', enabled: e.enabled !== false };
    }
    return { row: r.row, label: r.label, type: 'number', enabled: true };
  });
  return out;
}

function applyAnalysisToDraft(res, preserveRows = true) {
  const d = state.schemeDraft;
  if (!d) return;
  d.fileId = res.fileId || '';
  d.driveId = res.driveId || '';
  d.worksheetName = res.worksheetName || d.worksheetName || '';
  d.sheets = res.sheets || [];
  d.dateColumns = res.dateColumns || [];
  d.headerSample = res.headerSample || [];
  d.lastRow = res.lastRow || 0;
  d.lastCol = res.lastCol || 0;
  d.loadedAt = res.loadedAt || Date.now();
  d._warnings = res.warnings || [];
  const detected = (res.rows || []).map((r) => ({ row: r.row, label: r.label, type: 'number', enabled: true }));
  d.rows = preserveRows ? mergeAnalyzedRows(d.rows || [], detected) : detected;
  syncDraftSnapshotFields(d);
}

async function runAnalyze() {
  const d = state.schemeDraft;
  if (!d || state.schemeAnalyzing) return;
  const linkUrl = String(d.linkUrl || '').trim();
  const fileId = String(d.fileId || '').trim();
  if (!linkUrl && !fileId) {
    state.schemeAnalyzeError = '请先填写在线表格链接，或填写文件 ID。';
    renderView();
    return;
  }
  state.schemeAnalyzing = true;
  state.schemeAnalyzeError = '';
  renderView();
  try {
    const res = await window.api.analyzeScheme({
      linkUrl,
      fileId,
      driveId: d.driveId || '',
      worksheetName: d.worksheetName || '',
      headerRow: Math.max(1, parseInt(d.headerRow, 10) || 1),
      labelCol: Math.max(1, parseInt(d.labelCol, 10) || 1),
    });
    applyAnalysisToDraft(res, true);
    state.schemeDirty = true;
    toast(`已读取「${res.worksheetName}」：识别到 ${res.dateColumns.length} 个日期列、${res.rows.length} 个指标行`, 'success');
  } catch (err) {
    state.schemeAnalyzeError = err.message || String(err);
  } finally {
    state.schemeAnalyzing = false;
    renderView();
  }
}

async function saveSchemeFlow() {
  const d = state.schemeDraft;
  if (!d || state.schemeSaving) return false;
  if (!String(d.name || '').trim()) {
    toast('请先给方案起一个名字。', 'error');
    return false;
  }
  if (!String(d.linkUrl || '').trim() && !String(d.fileId || '').trim()) {
    toast('请填写在线表格链接或文件 ID。', 'error');
    return false;
  }
  const validRows = (d.rows || []).filter((r) => String(r.label || '').trim() && Number(r.row) >= 1);
  if (!validRows.length) {
    toast('至少需要一行有效的指标行（行号 + 指标名称）。', 'error');
    return false;
  }
  if (!validRows.some((r) => r.enabled !== false)) {
    toast('至少勾选一行要填的指标。', 'error');
    return false;
  }
  state.schemeSaving = true;
  renderView();
  try {
    const payload = clone(d);
    delete payload._snapshotLink;
    delete payload._snapshotFileId;
    delete payload._warnings;
    delete payload._isNew;
    payload.rows = (payload.rows || []).map((r) => ({
      row: Math.max(1, parseInt(r.row, 10) || 0),
      label: String(r.label || '').trim(),
      type: r.type === 'text' ? 'text' : 'number',
      enabled: r.enabled !== false,
      aliases: Array.isArray(r.aliases)
        ? r.aliases.map((a) => String(a || '').trim()).filter(Boolean)
        : String(r.aliases || '').split(/[|,，;；]/).map((a) => a.trim()).filter(Boolean),
      formula: String(r.formula || '').trim().slice(0, 300),
      writeFormula: String(r.writeFormula || '').trim().slice(0, 300),
    })).filter((r) => r.row >= 1 && r.label);
    payload.matchMode = d.matchMode === 'row' ? 'row' : 'label';
    payload.writeMode = ['overwrite', 'skipExisting', 'onlyChanged'].includes(d.writeMode) ? d.writeMode : 'overwrite';
    payload.autoAddDateColumn = d.autoAddDateColumn !== false;
    payload.styleSpec = styleSpecOf(d);
    const saved = await window.api.saveScheme(payload);
    await refreshServerState();
    state.activeSchemeId = saved.id;
    selectDraft(saved);
    state.wb.schemeId = saved.id;
    if (!getWbScheme()) state.wb.schemeId = state.schemes[0] ? state.schemes[0].id : null;
    state.schemeSaving = false;
    toast('方案已保存，可以到「模板与回填」生成模板了。', 'success');
    renderAll();
    return true;
  } catch (err) {
    state.schemeSaving = false;
    renderView();
    toast(err.message || '保存失败', 'error');
    return false;
  }
}

/* ============================================================
 * 回填工作台逻辑
 * ============================================================ */

function scrollToEl(id) {
  setTimeout(() => {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, 60);
}

async function handleTemplateFile(filePath) {
  if (!filePath) return;
  const scheme = getWbScheme();
  if (!scheme) return;
  if (!isConnected()) {
    toast('请先登录个人金山文档，再导入模板。', 'info');
    await navigate('settings');
    return;
  }
  const wb = state.wb;
  wb.previewLoading = true;
  wb.preview = null;
  wb.result = null;
  wb.error = '';
  wb.errorKind = '';
  renderView();
  try {
    const preview = await window.api.previewImport({ schemeId: scheme.id, filePath, skipExisting: wb.skipExisting === true });
    wb.preview = preview;
    wb.previewLoading = false;
    renderView();
    scrollToEl('preview-card');
    if (preview.canWrite) {
      const extra = [];
      if (preview.summary.derivedCount) extra.push(`自动算出 ${preview.summary.derivedCount} 格`);
      if (preview.summary.autoAddedColumnCount) extra.push(`自动补 ${preview.summary.autoAddedColumnCount} 列`);
      if (preview.summary.rowCorrectionCount) extra.push(`校正 ${preview.summary.rowCorrectionCount} 处行号`);
      if (preview.summary.styleCount) extra.push(`强制样式 ${preview.summary.styleCount} 格`);
      toast(`预览已生成：将写入 ${preview.summary.writeCount} 格${preview.summary.skipExistingCount ? `（跳过已有值 ${preview.summary.skipExistingCount} 格）` : ''}${extra.length ? `，${extra.join('、')}` : ''}，请核对后确认写入。`, 'success');
    }
    else if (preview.cannotReason === 'all_skipped') toast(`已按「只填空白格」规则跳过全部 ${preview.summary.skipExistingCount} 格已有数据，无需写入。`, 'info');
    else toast(`预览完成，但有 ${preview.summary.errorCount} 个问题需要先处理。`, 'error');
  } catch (err) {
    wb.previewLoading = false;
    wb.error = err.message || String(err);
    wb.errorKind = err.kind || '';
    renderView();
    toast(wb.error, 'error');
  }
}

async function doWrite() {
  const p = state.wb.preview;
  if (!p || state.wb.writing) return;
  state.wb.writing = true;
  state.wb.error = '';
  renderView();
  try {
    const result = await window.api.executeImport({ previewId: p.previewId });
    state.wb.writing = false;
    state.wb.preview = null;
    state.wb.result = result;
    await refreshServerState();
    renderView();
    scrollToEl('result-card');
    if (result.success) toast(`回填成功：写入 ${result.written} 格${result.formulaCount ? `（含 ${result.formulaCount} 格公式）` : ''}${result.styleAppliedCount ? `、强制样式 ${result.styleAppliedCount} 格` : ''}，回读校验通过 ${result.verified} 格。`, 'success');
    else toast(`写入完成但存在问题：写入 ${result.written}/${result.total} 格，请查看结果详情。`, 'error');
  } catch (err) {
    state.wb.writing = false;
    state.wb.error = err.message || String(err);
    state.wb.errorKind = err.kind || '';
    renderView();
    toast(state.wb.error, 'error');
  }
}

/* ============================================================
 * 设置与授权逻辑
 * ============================================================ */

function settingsDraftDirty() {
  return false;
}

async function saveSettingsFlow(silent = false) {
  if (silent) return true;
  return true;
}

/* ============================================================
 * 事件绑定：输入 / 变更
 * ============================================================ */

function handleBind(el) {
  const path = el.dataset.bind;
  if (!path) return;
  let val = el.type === 'checkbox' ? el.checked : el.value;
  if (el.dataset.number === '1' || el.type === 'number') {
    val = el.value === '' ? '' : Number(el.value);
  }
  if (path.startsWith('schemeDraft.')) {
    if (!state.schemeDraft) return;
    setNested(state.schemeDraft, path.slice('schemeDraft.'.length), val);
    markSchemeDirty();
  } else if (path.startsWith('settingsDraft.')) {
    setNested(state.settingsDraft, path.slice('settingsDraft.'.length), val);
    state.settingsDirty = true;
  } else if (path.startsWith('wb.')) {
    setNested(state.wb, path.slice('wb.'.length), val);
  } else if (path.startsWith('updateNetDraft.')) {
    if (!state.updateNetDraft) state.updateNetDraft = clone((state.update && state.update.net) || { mode: 'auto', concurrency: 8 });
    setNested(state.updateNetDraft, path.slice('updateNetDraft.'.length), val);
  }
}

document.addEventListener('focusin', (e) => {
  const el = e.target;
  if (el && el.dataset && /^schemeDraft\.rows\.\d+\.writeFormula$/.test(el.dataset.bind || '')) {
    state._focusedWriteFormulaInput = el;
  }
});

document.addEventListener('input', (e) => {
  const el = e.target;
  if (el && el.dataset && el.dataset.bind) handleBind(el);
});

document.addEventListener('change', async (e) => {
  const el = e.target;
  if (!el || !el.dataset) return;
  const change = el.dataset.change;
  if (!change) {
    if (el.dataset.bind && el.type === 'date') handleBind(el);
    return;
  }
  if (el.dataset.bind) handleBind(el);

  if (change === 'wb-skip-existing') {
    state.wb.skipExisting = !!el.checked;
    if (state.wb.preview && state.wb.preview.filePath && isConnected()) {
      await handleTemplateFile(state.wb.preview.filePath);
    }
    return;
  }

  if (change === 'watch-enabled') {
    try {
      const res = await window.api.setWatchConfig({ enabled: !!el.checked });
      if (res && res.state) applyServerState(res.state);
      if (res && res.watch) state.watch = res.watch;
      renderView();
      toast(el.checked ? '已开启文件夹自动导入：把模板 .xlsx 放入投放目录即可。' : '已关闭文件夹自动导入。', 'success');
    } catch (err) {
      toast(err.message || '设置自动导入失败', 'error');
      renderView();
    }
    return;
  }

  if (change === 'watch-skip-existing') {
    try {
      const res = await window.api.setWatchConfig({ skipExisting: !!el.checked });
      if (res && res.watch) state.watch = res.watch;
      toast(el.checked ? '自动导入已开启「只填空白格」保护（不覆盖在线已有数据）。' : '注意：自动导入已允许覆盖在线已有数据。', el.checked ? 'success' : 'info');
    } catch (err) {
      toast(err.message || '设置失败', 'error');
    }
    return;
  }

  if (change === 'auto-check-update') {
    try {
      const res = await window.api.setAutoCheckUpdates(!!el.checked);
      if (res && res.state) applyServerState(res.state);
      if (res && res.update) state.update = res.update;
      renderTopbar();
      renderSidebar();
      const panel = document.getElementById('update-panel');
      if (panel) panel.innerHTML = renderUpdatePanel();
      toast(el.checked ? '已开启：启动时自动检查并下载更新。' : '已关闭自动检查更新，仍可随时手动点击「检查更新」。', 'success');
    } catch (err) {
      toast(err.message || '保存更新设置失败', 'error');
    }
    return;
  }

  if (change && change.startsWith('update-net-')) {
    if (!state.updateNetDraft) state.updateNetDraft = clone((state.update && state.update.net) || { mode: 'auto', concurrency: 8 });
    const net = state.updateNetDraft;
    if (change === 'update-net-mode') net.mode = el.value;
    else if (change === 'update-net-mirror') net.mirrorId = el.value;
    else if (change === 'update-net-concurrency') net.concurrency = Number(el.value) || 8;
    else if (change === 'update-net-insecure') net.insecure = !!el.checked;
    const panel = document.getElementById('update-panel');
    if (panel) panel.innerHTML = renderUpdatePanel();
    return;
  }

  if (change === 'scheme-link') {
    const d = state.schemeDraft;
    if (!d) return;
    const newLink = String(d.linkUrl || '').trim();
    if (newLink !== (d._snapshotLink || '')) {
      d.fileId = '';
      d.driveId = '';
      d.loadedAt = 0;
      d.sheets = [];
      d.dateColumns = [];
      d.rows = [];
      d.headerSample = [];
      d._warnings = [];
      d._snapshotLink = newLink;
      d._snapshotFileId = '';
      state.schemeAnalyzeError = '';
      state.schemeDirty = true;
      renderView();
    }
    return;
  }

  if (change === 'scheme-fileid') {
    const d = state.schemeDraft;
    if (!d) return;
    const fid = String(d.fileId || '').trim();
    if (fid && fid !== (d._snapshotFileId || '')) {
      // 手动填写新的文件 ID：清掉旧解析结果，等待重新读取
      d.loadedAt = 0;
      d.sheets = [];
      d.dateColumns = [];
      d.rows = [];
      d.headerSample = [];
      d._warnings = [];
      d._snapshotFileId = fid;
      state.schemeAnalyzeError = '';
      renderView();
    }
    return;
  }

  if (change === 'scheme-structure') {
    const d = state.schemeDraft;
    if (!d) return;
    if (d.loadedAt || String(d.linkUrl || '').trim() || String(d.fileId || '').trim()) {
      await runAnalyze();
    } else {
      renderView();
    }
    return;
  }

  if (change === 'scheme-sheet') {
    const d = state.schemeDraft;
    if (!d) return;
    d.worksheetName = el.value;
    markSchemeDirty();
    if (d.loadedAt) await runAnalyze();
    else renderView();
    return;
  }

  if (change === 'row-enabled') {
    const d = state.schemeDraft;
    const idx = Number(el.dataset.index);
    if (d && d.rows && d.rows[idx]) {
      d.rows[idx].enabled = el.checked;
      markSchemeDirty();
      renderView();
    }
    return;
  }

  if (change === 'row-type') {
    const d = state.schemeDraft;
    const idx = Number(el.dataset.index);
    if (d && d.rows && d.rows[idx]) {
      d.rows[idx].type = el.value === 'text' ? 'text' : 'number';
      markSchemeDirty();
    }
    return;
  }

  if (change === 'scheme-match-mode' || change === 'scheme-write-mode' || change === 'scheme-auto-date') {
    const d = state.schemeDraft;
    if (!d) return;
    if (change === 'scheme-match-mode') d.matchMode = el.value === 'row' ? 'row' : 'label';
    else if (change === 'scheme-write-mode') d.writeMode = el.value;
    else d.autoAddDateColumn = !!el.checked;
    markSchemeDirty();
    return;
  }

  if (change === 'scheme-style-enabled' || change === 'scheme-style-force' || change === 'scheme-style-field' || change === 'scheme-style-color') {
    const d = state.schemeDraft;
    if (!d) return;
    d.styleSpec = styleSpecOf(d);
    if (change === 'scheme-style-enabled') {
      d.styleSpec.enabled = !!el.checked;
      markSchemeDirty();
      renderView();
      return;
    } else if (change === 'scheme-style-force') {
      d.styleSpec.forceReplace = !!el.checked;
    } else if (change === 'scheme-style-color') {
      d.styleSpec[el.dataset.field] = String(el.value || '').toUpperCase();
      const textInput = document.querySelector(`input[data-bind="schemeDraft.styleSpec.${el.dataset.field}"]`);
      if (textInput) textInput.value = d.styleSpec[el.dataset.field];
    } else {
      const field = el.dataset.field;
      if (field === 'thousands' || field === 'percent') d.styleSpec[field] = !!el.checked;
      else if (field === 'decimals') d.styleSpec.decimals = el.value === '' ? null : Number(el.value);
      else if (field === 'fontSize') d.styleSpec.fontSize = Number(el.value) || 0;
      else d.styleSpec[field] = el.value;
    }
    markSchemeDirty();
    return;
  }

  if (change === 'wb-scheme') {
    state.wb.schemeId = el.value;
    resetWbTransient();
    renderView();
    return;
  }

  if (change === 'wb-dates') {
    const wb = state.wb;
    if (wb.startDate && wb.endDate && wb.endDate < wb.startDate) {
      // 如果改的是开始日期，自动把结束日期拉到开始日期；否则以开始日期为准
      wb.endDate = wb.startDate;
    }
    if (!wb.endDate) wb.endDate = wb.startDate;
    wb.genResult = null;
    renderView();
    return;
  }
});

/* 拖拽导入 */
function bindDropzone() {
  const view = document.getElementById('view');
  let dragDepth = 0;
  const isDropzone = (t) => t && t.closest && t.closest('#dropzone');
  view.addEventListener('dragenter', (e) => {
    const dz = isDropzone(e.target);
    if (!dz || dz.classList.contains('locked')) return;
    e.preventDefault();
    dragDepth++;
    dz.classList.add('drag');
  });
  view.addEventListener('dragover', (e) => {
    const dz = isDropzone(e.target);
    if (!dz || dz.classList.contains('locked')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });
  view.addEventListener('dragleave', (e) => {
    const dz = isDropzone(e.target);
    if (!dz) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) dz.classList.remove('drag');
  });
  view.addEventListener('drop', async (e) => {
    const dz = isDropzone(e.target);
    if (!dz || dz.classList.contains('locked')) return;
    e.preventDefault();
    dragDepth = 0;
    dz.classList.remove('drag');
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (!file) return;
    if (!/\.xlsx$/i.test(file.name)) {
      toast('仅支持 .xlsx 格式的模板文件。', 'error');
      return;
    }
    const path = window.api.getFilePath(file);
    if (!path) {
      toast('无法读取文件路径，请点击上传区域选择文件。', 'error');
      return;
    }
    await handleTemplateFile(path);
  });
}

/* ============================================================
 * 事件绑定：点击动作
 * ============================================================ */

const ACTIONS = {
  async goto(el) {
    await navigate(el.dataset.view);
  },

  async 'goto-workbench'(el) {
    const id = el.dataset.id;
    if (id && getScheme(id)) {
      state.wb.schemeId = id;
      resetWbTransient();
    }
    await navigate('workbench');
    if (el.dataset.mode === 'import') {
      setTimeout(() => ACTIONS['pick-template'](), 120);
    }
  },

  async 'goto-scheme'(el) {
    const id = el.dataset.id;
    if (id && getScheme(id)) {
      if (state.schemeDirty && state.schemeDraft && state.schemeDraft.id !== id) {
        const ok = await guardSchemeDirty();
        if (!ok) return;
      }
      state.activeSchemeId = id;
      selectDraft(getScheme(id));
    }
    state.view = 'schemes';
    renderAll();
    document.getElementById('view').scrollTop = 0;
  },

  async 'hero-start'() {
    if (!state.schemes.length) {
      await ACTIONS['new-scheme']();
      return;
    }
    if (!getWbScheme()) state.wb.schemeId = state.schemes[0].id;
    await navigate('workbench');
  },

  async 'hero-import'() {
    if (!state.schemes.length) {
      await ACTIONS['new-scheme']();
      return;
    }
    if (!getWbScheme()) state.wb.schemeId = state.schemes[0].id;
    await navigate('workbench');
    setTimeout(() => ACTIONS['pick-template'](), 150);
  },

  async 'new-scheme'() {
    if (state.view === 'schemes') {
      const ok = await guardSchemeDirty();
      if (!ok) return;
    }
    const now = Date.now();
    const draft = {
      id: '',
      name: '未命名方案',
      linkUrl: '',
      fileId: '',
      driveId: '',
      worksheetName: '',
      headerRow: 1,
      labelCol: 1,
      dateColumns: [],
      rows: [],
      sheets: [],
      headerSample: [],
      lastRow: 0,
      lastCol: 0,
      loadedAt: 0,
      createdAt: now,
      updatedAt: now,
      _snapshotLink: '',
      _snapshotFileId: '',
      _warnings: [],
      _isNew: true,
    };
    state.activeSchemeId = null;
    state.schemeDraft = draft;
    state.schemeDirty = true;
    state.schemeAnalyzeError = '';
    state.view = 'schemes';
    renderAll();
    document.getElementById('view').scrollTop = 0;
  },

  async 'select-scheme'(el) {
    const id = el.dataset.id;
    const s = getScheme(id);
    if (!s) return;
    if (state.schemeDraft && state.schemeDraft.id === id) return;
    const ok = await guardSchemeDirty();
    if (!ok) return;
    state.activeSchemeId = id;
    selectDraft(s);
    state.schemeAnalyzeError = '';
    renderAll();
  },

  async 'analyze-link'() {
    const d = state.schemeDraft;
    if (!d) return;
    await runAnalyze();
  },

  async 'refresh-sheet'() {
    await runAnalyze();
  },

  async 'add-row'() {
    const d = state.schemeDraft;
    if (!d) return;
    const maxRow = (d.rows || []).reduce((m, r) => Math.max(m, Number(r.row) || 0), 0);
    d.rows = d.rows || [];
    d.rows.push({ row: Math.max(maxRow + 1, 2), label: '', type: 'number', enabled: true });
    markSchemeDirty();
    renderView();
    const inputs = document.querySelectorAll('.rows-table .row-label-input');
    if (inputs.length) inputs[inputs.length - 1].focus();
  },

  async 'style-preset'(el) {
    const d = state.schemeDraft;
    if (!d) return;
    const base = styleSpecOf(d);
    const p = el.dataset.preset;
    if (p === 'finance') Object.assign(base, { fontName: '微软雅黑', fontSize: 11, decimals: 2, thousands: true, alignH: 'right', customNumFmt: '' });
    else if (p === 'integer') Object.assign(base, { decimals: 0, thousands: true, percent: false, customNumFmt: '' });
    else if (p === 'percent') Object.assign(base, { decimals: 2, percent: true, thousands: false, customNumFmt: '' });
    else if (p === 'emphasis') Object.assign(base, { fontName: '微软雅黑', fontSize: 12, bold: 'on', fontColor: '#C00000' });
    d.styleSpec = { ...base, enabled: true };
    markSchemeDirty();
    renderView();
    toast('已套用样式预设，检查一下并保存方案即可生效。', 'success');
  },

  async 'style-clear'() {
    const d = state.schemeDraft;
    if (!d) return;
    d.styleSpec = { ...DEFAULT_STYLE, enabled: true, forceReplace: styleSpecOf(d).forceReplace };
    markSchemeDirty();
    renderView();
  },

  async 'add-formula-row'() {
    const d = state.schemeDraft;
    if (!d) return;
    const maxRow = (d.rows || []).reduce((m, r) => Math.max(m, Number(r.row) || 0), 0);
    d.rows = d.rows || [];
    d.rows.push({ row: Math.max(maxRow + 1, 2), label: '', type: 'number', enabled: true, formula: '', aliases: [] });
    markSchemeDirty();
    renderView();
    const inputs = document.querySelectorAll('.rows-table .row-label-input');
    if (inputs.length) inputs[inputs.length - 1].focus();
  },

  async 'preset-write-formula'(el) {
    const val = String(el.dataset.value || '');
    let input = state._focusedWriteFormulaInput;
    if (!input || !input.isConnected || !/^schemeDraft\.rows\.\d+\.writeFormula$/.test(input.dataset.bind || '')) {
      input = document.querySelector('.rows-table input[data-bind$=".writeFormula"]');
    }
    if (!input) {
      toast('请先添加一行指标，再点快捷公式。', 'info');
      return;
    }
    input.value = val;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
    renderView();
    const again = Array.from(document.querySelectorAll('.rows-table input[data-bind$=".writeFormula"]'))
      .find((x) => x.dataset.bind === input.dataset.bind);
    if (again) again.focus();
  },

  async 'remove-row'(el) {
    const d = state.schemeDraft;
    const idx = Number(el.dataset.index);
    if (!d || !d.rows || !d.rows[idx]) return;
    d.rows.splice(idx, 1);
    markSchemeDirty();
    renderView();
  },

  async 'save-scheme'() {
    await saveSchemeFlow();
  },

  async 'reset-scheme'() {
    const d = state.schemeDraft;
    if (!d || !d.id) return;
    const ok = await showConfirm({ title: '还原修改？', message: '将丢弃当前未保存的修改，恢复为上次保存的方案内容。', confirmText: '还原', cancelText: '取消' });
    if (!ok) return;
    const saved = getScheme(d.id);
    if (saved) {
      selectDraft(saved);
      renderAll();
      toast('已还原为上次保存的内容。', 'info');
    }
  },

  async 'duplicate-scheme'(el) {
    if (state.schemeDirty) {
      const ok = await showConfirm({ title: '先保存当前修改？', message: '复制的是上次保存的方案。当前有未保存的修改，继续复制会丢失这些修改。', confirmText: '放弃修改并复制', cancelText: '取消', danger: true });
      if (!ok) return;
    }
    try {
      const copy = await window.api.duplicateScheme(el.dataset.id);
      await refreshServerState();
      state.activeSchemeId = copy.id;
      selectDraft(copy);
      renderAll();
      toast(`已复制为「${copy.name}」。`, 'success');
    } catch (err) {
      toast(err.message || '复制失败', 'error');
    }
  },

  async 'delete-scheme'(el) {
    const id = el.dataset.id;
    const name = el.dataset.name || '这个方案';
    const ok = await showConfirm({
      title: `删除「${name}」？`,
      message: '删除后无法恢复；已生成的历史记录会保留。',
      confirmText: '删除方案',
      cancelText: '取消',
      danger: true,
    });
    if (!ok) return;
    try {
      const s = await window.api.deleteScheme(id);
      applyServerState(s);
      state.schemeDirty = false;
      if (state.schemes.length) {
        const next = state.schemes[0];
        state.activeSchemeId = next.id;
        selectDraft(next);
        if (state.wb.schemeId === id) {
          state.wb.schemeId = next.id;
          resetWbTransient();
        }
      } else {
        state.activeSchemeId = null;
        state.schemeDraft = null;
        if (state.wb.schemeId === id) {
          state.wb.schemeId = null;
          resetWbTransient();
        }
      }
      renderAll();
      toast('方案已删除。', 'success');
    } catch (err) {
      toast(err.message || '删除失败', 'error');
    }
  },

  async 'copy-text'(el) {
    await copyText(el.dataset.text || '', '已复制');
  },

  async 'quick-date'(el) {
    const today = state.app.today || fmtDate(Date.now());
    const mode = el.dataset.mode;
    let start = today;
    let end = today;
    if (mode === 'yesterday') {
      start = end = addDays(today, -1);
    } else if (mode === 'week') {
      const p = parseYmd(today);
      const dt = new Date(Date.UTC(p.y, p.m - 1, p.d));
      const dow = dt.getUTCDay() || 7; // 周一=1 ... 周日=7
      start = addDays(today, 1 - dow);
      end = addDays(start, 6);
    } else if (mode === '7days') {
      start = addDays(today, -6);
      end = today;
    }
    state.wb.startDate = start;
    state.wb.endDate = end;
    state.wb.genResult = null;
    renderView();
  },

  async 'generate-template'() {
    const scheme = getWbScheme();
    if (!scheme || state.wb.generating) return;
    const info = wbDateInfo(scheme);
    if (info.error) {
      toast(info.error, 'error');
      return;
    }
    state.wb.generating = true;
    state.wb.genResult = null;
    renderView();
    try {
      const res = await window.api.generateTemplate({ schemeId: scheme.id, startDate: info.start, endDate: info.end });
      state.wb.generating = false;
      if (res.canceled) {
        renderView();
        return;
      }
      state.wb.genResult = res;
      await refreshServerState();
      renderView();
      toast(`模板已生成：${res.fileName}（${res.totalRows} 行）`, 'success');
    } catch (err) {
      state.wb.generating = false;
      renderView();
      toast(err.message || '生成模板失败', 'error');
    }
  },

  async 'show-in-folder'(el) {
    try {
      await window.api.showItemInFolder(el.dataset.path);
    } catch (err) {
      toast(err.message || '打开文件夹失败', 'error');
    }
  },

  async 'pick-template'() {
    if (state.wb.previewLoading || state.wb.writing) return;
    if (!isConnected()) {
      toast('请先登录个人金山文档，再导入模板。', 'info');
      await navigate('settings');
      return;
    }
    try {
      const res = await window.api.pickTemplateFile();
      if (res.canceled) return;
      await handleTemplateFile(res.filePath);
    } catch (err) {
      toast(err.message || '选择文件失败', 'error');
    }
  },

  async 'clear-preview'() {
    if (state.wb.writing) return;
    state.wb.preview = null;
    state.wb.error = '';
    state.wb.errorKind = '';
    renderView();
  },

  async 'write-now'() {
    const p = state.wb.preview;
    if (!p || state.wb.writing) return;
    if (!p.canWrite) {
      toast('预览中仍有问题，请修正后重新导入。', 'error');
      return;
    }
    if (p.summary.overwriteCount > 0) {
      const list = p.cells.filter((c) => c.overwrite).map((c) => `${c.cellRef}（${c.date} · ${c.label}）：${c.currentValue || '空'} → ${c.displayValue}`);
      const ok = await showConfirm({
        title: `确认覆盖 ${p.summary.overwriteCount} 个已有内容的单元格？`,
        message: '以下单元格当前已有不同内容，写入后将被新值覆盖。',
        confirmText: '确认覆盖并写入',
        cancelText: '再检查一下',
        danger: true,
        list: list.slice(0, 12),
        more: Math.max(0, list.length - 12),
      });
      if (!ok) return;
    }
    await doWrite();
  },

  async 'new-import'() {
    state.wb.preview = null;
    state.wb.result = null;
    state.wb.error = '';
    state.wb.errorKind = '';
    renderView();
    document.getElementById('view').scrollTop = 0;
  },

  async 'open-online'() {
    const scheme = getWbScheme();
    const link = (scheme && scheme.linkUrl) || '';
    if (!link) {
      toast('当前方案没有填写在线表格链接，请手动打开金山文档。', 'info');
      return;
    }
    try {
      await window.api.openExternal(link);
    } catch (err) {
      toast(err.message || '打开链接失败', 'error');
    }
  },

  async 'history-filter'(el) {
    state.historyFilter = el.dataset.key || 'all';
    renderView();
  },

  async 'clear-history'() {
    const ok = await showConfirm({ title: '清空执行记录？', message: '只会清空本机的历史记录，不影响已保存的方案和在线表格数据。', confirmText: '清空记录', cancelText: '取消', danger: true });
    if (!ok) return;
    try {
      const s = await window.api.clearHistory();
      applyServerState(s);
      renderAll();
      toast('执行记录已清空。', 'success');
    } catch (err) {
      toast(err.message || '清空失败', 'error');
    }
  },

  async 'save-settings'() {
    await saveSettingsFlow(false);
  },

  async 'start-login'() {
    try {
      state.testResult = null;
      const res = await window.api.startLogin();
      if (res && res.state) applyServerState(res.state);
      renderAll();
      toast('已弹出内置授权窗口，请直接扫码或登录个人 WPS 账号确认；若提示窗口未弹出，可点「改用浏览器打开」。', 'info', '扫码登录');
    } catch (err) {
      toast(err.message || '启动登录失败', 'error');
    }
  },

  async 'cancel-login'() {
    try {
      const res = await window.api.cancelLogin();
      if (res && res.state) applyServerState(res.state);
      renderAll();
      toast('已取消本次登录等待。', 'info');
    } catch (err) {
      toast(err.message || '取消失败', 'error');
    }
  },

  async 'open-login-external'() {
    try {
      await window.api.openLoginExternal();
      toast('已在系统浏览器中打开授权页。', 'info');
    } catch (err) {
      toast(err.message || '打开浏览器失败', 'error');
    }
  },

  async 'open-login-embedded'() {
    try {
      await window.api.openLoginEmbedded();
      toast('已在内置窗口打开授权页，请在里面登录个人金山文档并确认授权。', 'info');
    } catch (err) {
      toast(err.message || '打开内置授权窗口失败', 'error');
    }
  },

  async 'refresh-login'() {
    try {
      const res = await window.api.refreshLogin();
      if (res && res.state) applyServerState(res.state);
      state.testResult = null;
      renderAll();
      toast(res && res.loggedIn ? '登录状态有效，可以开始填表。' : '尚未检测到有效登录，请重新点击「登录金山文档」。', res && res.loggedIn ? 'success' : 'error');
    } catch (err) {
      toast(err.message || '刷新登录状态失败', 'error');
    }
  },

  async 'logout'() {
    const ok = await showConfirm({ title: '退出金山文档登录？', message: '退出后软件会删除保存在本机凭据管理器中的授权凭据，之后需要重新登录才能读写在线表格。方案、模板和执行记录不受影响。', confirmText: '退出登录', cancelText: '取消', danger: true });
    if (!ok) return;
    try {
      const s = await window.api.logout();
      applyServerState(s);
      state.testResult = null;
      renderAll();
      toast('已退出登录。', 'success');
    } catch (err) {
      toast(err.message || '退出登录失败', 'error');
    }
  },

  async 'test-connection'() {
    if (state.testing) return;
    state.testing = true;
    state.testResult = null;
    renderView();
    try {
      const { result, state: s } = await window.api.testConnection();
      applyServerState(s);
      state.testing = false;
      state.testResult = result;
      renderAll();
    } catch (err) {
      state.testing = false;
      state.testResult = { ok: false, message: err.message || '测试失败' };
      renderView();
    }
  },

  'toggle-update-net'() {
    state.updateNetOpen = !state.updateNetOpen;
    if (state.updateNetOpen && !state.updateNetDraft) state.updateNetDraft = clone((state.update && state.update.net) || { mode: 'auto', concurrency: 8 });
    const panel = document.getElementById('update-panel');
    if (panel) panel.innerHTML = renderUpdatePanel();
  },

  async 'save-update-net'() {
    const net = state.updateNetDraft || (state.update && state.update.net) || {};
    state.updateNetSaving = true;
    const p0 = document.getElementById('update-panel');
    if (p0) p0.innerHTML = renderUpdatePanel();
    try {
      const res = await window.api.setUpdateNet(net);
      if (res && res.update) state.update = res.update;
      if (res && res.state) applyServerState(res.state);
      state.updateNetDraft = clone((res && res.update && res.update.net) || net);
      toast('网络加速设置已保存并立即生效：检查与下载将按此配置执行。', 'success');
    } catch (err) {
      toast(err.message || '保存网络设置失败', 'error');
    } finally {
      state.updateNetSaving = false;
      const p = document.getElementById('update-panel');
      if (p) p.innerHTML = renderUpdatePanel();
    }
  },

  async 'reset-update-net'() {
    state.updateNetDraft = { mode: 'auto', mirrorId: '', customPrefix: '', proxy: '', insecure: false, concurrency: 8 };
    await ACTIONS['save-update-net']();
  },

  async 'probe-update-sources'() {
    state.updateProbeLoading = true;
    const p0 = document.getElementById('update-panel');
    if (p0) p0.innerHTML = renderUpdatePanel();
    try {
      const probe = await window.api.probeUpdateSources();
      state.updateProbe = probe;
      if (probe && probe.net) state.updateNetDraft = clone(probe.net);
      const best = probe && probe.best;
      toast(
        best
          ? `测速完成：最快通道为 ${best.label || best.id}（${fmtSpeed(best.speedBps)}），可点「选用」切换。`
          : '测速完成：当前候选通道均不可用，可填写代理或自定义加速源后再测速。',
        best ? 'success' : 'info'
      );
    } catch (err) {
      toast(err.message || '测速失败', 'error');
    } finally {
      state.updateProbeLoading = false;
      const p = document.getElementById('update-panel');
      if (p) p.innerHTML = renderUpdatePanel();
    }
  },

  async 'pick-update-source'(el) {
    const id = el.dataset.id || '';
    const prefix = el.dataset.prefix || '';
    if (!state.updateNetDraft) state.updateNetDraft = clone((state.update && state.update.net) || {});
    if (id === 'direct') state.updateNetDraft.mode = 'direct';
    else if (UPDATE_MIRRORS.some((m) => m.id === id)) {
      state.updateNetDraft.mode = 'mirror';
      state.updateNetDraft.mirrorId = id;
    } else if (prefix) {
      state.updateNetDraft.mode = 'custom';
      state.updateNetDraft.customPrefix = prefix;
    }
    await ACTIONS['save-update-net']();
  },

  async 'check-update'() {
    if (state.update && (state.update.status === 'checking' || state.update.status === 'downloading')) return;
    try {
      const st = await window.api.checkForUpdates();
      if (st) state.update = st;
      renderTopbar();
      renderSidebar();
      const panel = document.getElementById('update-panel');
      if (panel) panel.innerHTML = renderUpdatePanel();
      if (!st) return;
      if (st.status === 'disabled') toast('当前是开发模式或免安装运行，只有安装版才支持检查更新。', 'info');
      else if (st.status === 'not-available') toast(`当前已是最新版本 v${st.currentVersion}。`, 'success');
      else if (st.status === 'available' || st.status === 'downloading') toast(`发现新版本 v${st.version}，正在后台下载…`, 'info');
      else if (st.status === 'downloaded') toast(`新版本 v${st.version} 已下载完成，可以重启安装。`, 'success');
      else if (st.status === 'error') toast(st.error || '检查更新失败', 'error');
    } catch (err) {
      toast(err.message || '检查更新失败', 'error');
    }
  },

  async 'open-latest-release'() {
    const url = (state.update && state.update.latestReleaseUrl) || 'https://github.com/xudewu/fillhero-wps-autofill/releases/latest';
    try {
      await window.api.openExternal(url);
      toast('已在浏览器打开最新发布页，下载 exe 安装包后覆盖安装即可（配置与登录保留）。', 'info');
    } catch (err) {
      toast('浏览器打开失败，可点「复制下载链接」手动打开：' + url, 'info');
    }
  },

  async 'copy-download-link'() {
    const url = (state.update && state.update.latestReleaseUrl) || 'https://github.com/xudewu/fillhero-wps-autofill/releases/latest';
    try {
      await navigator.clipboard.writeText(url);
      toast('下载链接已复制到剪贴板：' + url, 'success');
    } catch (_) {
      toast('复制失败，请手动复制：' + url, 'info');
    }
  },

  async 'retry-cli-download'() {
    try {
      toast('正在检查并下载官方表格组件，请稍候…', 'info');
      const res = await window.api.retryCliDownload();
      if (res && res.status) state.cli = res.status;
      const el = document.getElementById('cli-panel');
      if (el) el.innerHTML = renderCliPanel();
      if (res && res.ok) toast('官方组件已就绪并通过校验。', 'success');
      else toast('组件下载未完成：' + ((res && res.message) || '请检查网络后重试'), 'error');
    } catch (err) {
      toast(err.message || '下载失败', 'error');
    }
  },

  async 'reload-cli-spec'() {
    try {
      const st = await window.api.reloadCliSpec();
      state.cli = st;
      const el = document.getElementById('cli-panel');
      if (el) el.innerHTML = renderCliPanel();
      toast(st.warning || `已重载组件配置（当前版本 v${st.version}${st.specSource === 'override' ? '，使用自定义配置' : '，使用内置默认'}）。`, st.warning ? 'error' : 'success');
    } catch (err) {
      toast(err.message || '重载失败', 'error');
    }
  },

  async 'watch-pick-folder'() {
    try {
      const res = await window.api.pickWatchFolder();
      if (res && !res.canceled) {
        if (res.state) applyServerState(res.state);
        if (res.watch) state.watch = res.watch;
        renderView();
        toast('已选择投放文件夹：可勾选「开启后台自动导入」或点「立即扫描一次」。', 'success');
      }
    } catch (err) {
      toast(err.message || '选择文件夹失败', 'error');
    }
  },

  async 'watch-open-folder'() {
    const folder = state.watch && state.watch.folder;
    if (!folder) return;
    try {
      await window.api.openPath(folder);
    } catch (err) {
      toast(err.message || '打开文件夹失败', 'error');
    }
  },

  async 'watch-scan-now'() {
    try {
      const res = await window.api.scanWatchNow();
      if (res && res.state) applyServerState(res.state);
      if (res && res.watch) state.watch = res.watch;
      const el = document.getElementById('watch-panel');
      if (el) el.innerHTML = renderWatchPanel();
      const r = res && res.result;
      if (r && r.paused) toast('尚未登录金山文档，模板已保留在文件夹中，登录后会自动处理。', 'info');
      else if (r) toast(`扫描完成：成功归档 ${r.archived || 0} 个，需处理 ${r.failed || 0} 个。`, r.failed ? 'info' : 'success');
    } catch (err) {
      toast(err.message || '扫描失败', 'error');
    }
  },

  async 'install-update'() {
    try {
      await window.api.installUpdate();
      toast('正在退出并安装更新，软件会自动重新启动…', 'info');
    } catch (err) {
      toast(err.message || '安装更新失败', 'error');
    }
  },

  async 'open-release'() {
    const url = (state.update && state.update.releaseUrl) || 'https://github.com/xudewu/fillhero-wps-autofill/releases';
    try {
      await window.api.openExternal(url);
    } catch (err) {
      toast(err.message || '打开链接失败', 'error');
    }
  },

  async 'modal-ok'() {
    closeModal(true);
  },

  async 'modal-cancel'() {
    closeModal(false);
  },
};

document.addEventListener('click', async (e) => {
  const navBtn = e.target.closest('#nav .nav-item');
  if (navBtn) {
    await navigate(navBtn.dataset.view);
    return;
  }
  const statusBtn = e.target.closest('#sidebar-status');
  if (statusBtn) {
    await navigate(statusBtn.dataset.goto || 'settings');
    return;
  }
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const action = el.dataset.action;
  const handler = ACTIONS[action];
  if (!handler) return;
  if (el.disabled) return;
  e.preventDefault();
  try {
    await handler(el, e);
  } catch (err) {
    console.error(err);
    toast(err.message || String(err), 'error');
  }
});

// 弹窗内输入框回车不触发意外关闭
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  if (e.target && e.target.closest && e.target.closest('.modal-backdrop') && e.target.tagName === 'INPUT') {
    // 保持弹窗打开
  }
});

// 启动
bindDropzone();
boot();
