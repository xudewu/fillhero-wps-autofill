'use strict';

/* ============================================================
 * 软件更新面板（检查更新 / 增量补丁 / 网络加速设置）
 * 依赖 app.js 中的 state、icon、esc、toast 等全局定义，运行时调用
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
