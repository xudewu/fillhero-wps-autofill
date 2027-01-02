'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const { Store, createCipher } = require('./store');
const { WpsClient, makeError } = require('./wps');
const { KdocsCliBridge, pickEmbeddedLoginUrl } = require('./kdocsCli');
const { FillService, analyzeScheme, buildTemplateFileName, safeFileName } = require('./templateService');
const { SheetInspector } = require('./sheetInspector');
const { UpdateManager } = require('./updater');
const FD = require('./fastDownload');
const PU = require('./patchUpdate');
const { FolderWatchService } = require('./folderWatcher');
const { autoUpdater } = require('electron-updater');

const APP_ID = 'com.fillhero.wpsautofill';
const isDev = !app.isPackaged;

let mainWindow = null;
let store = null;
let kdocsBridge = null;
let authWindow = null;
let authState = { loggedIn: false, loggingIn: false, authUrl: '', loginUrl: '', lastError: '' };
let wps = null;
let fillService = null;
let sheetInspector = null;
let updater = null;
let folderWatcher = null;

function logError(scope, err) {
  try {
    const dir = path.join(app.getPath('userData'), 'logs');
    fs.mkdirSync(dir, { recursive: true });
    const line = `[${new Date().toISOString()}] [${scope}] ${err && err.stack ? err.stack : String(err)}\n`;
    fs.appendFileSync(path.join(dir, 'error.log'), line, 'utf8');
  } catch (_) {
    /* ignore */
  }
}

function logUpdate(message) {
  try {
    const dir = path.join(app.getPath('userData'), 'logs');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'update.log'), `[${new Date().toISOString()}] ${message}\n`, 'utf8');
  } catch (_) {
    /* ignore */
  }
}

function launchInstaller(filePath) {
  try {
    const child = require('child_process').spawn(filePath, [], { detached: true, stdio: 'ignore', windowsHide: false });
    child.unref();
    setTimeout(() => app.quit(), 300);
  } catch (err) {
    logError('launch-installer', err);
    throw err;
  }
}

/** 读取安装目录的运行环境信息，供增量补丁适用性判断 */
function getPatchRuntimeInfo() {
  let depsSignature = '';
  try {
    const pkgPath = path.join(app.getAppPath(), 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    depsSignature = PU.computeDepsSignature(pkg.dependencies);
  } catch (err) {
    logError('patch-runtime', err);
  }
  const resourcesDir = process.resourcesPath || path.dirname(app.getAppPath());
  const installProbe = PU.probeInstallDir({ resourcesDir });
  return {
    currentVersion: app.getVersion(),
    electronVersion: process.versions.electron || '',
    depsSignature,
    installProbe,
    resourcesDir,
  };
}

/** 应用增量补丁：启动独立替换进程后退出主程序，由替换器在退出后覆盖 app.asar 并重启 */
function applyPatchRunner(payload) {
  const resourcesDir = process.resourcesPath || path.dirname(app.getAppPath());
  try {
    const info = PU.applyPatch({
      newAsarPath: payload.newAsarPath,
      asarSha512: payload.asarSha512,
      resourcesDir,
      appAsarPath: path.join(resourcesDir, 'app.asar'),
      exePath: app.getPath('exe'),
      pid: process.pid,
      tempDir: path.join(app.getPath('userData'), 'patch-apply'),
    });
    logUpdate(`patch apply launched script=${info.scriptPath}`);
    setTimeout(() => app.quit(), 300);
  } catch (err) {
    logError('apply-patch', err);
    throw err;
  }
}

function handle(channel, fn) {
  ipcMain.handle(channel, async (event, payload) => {
    try {
      const data = await fn(payload || {}, event);
      return { ok: true, data };
    } catch (err) {
      if (!(err && err.kind)) logError(channel, err);
      return {
        ok: false,
        error: {
          message: (err && err.message) || String(err),
          kind: (err && err.kind) || 'error',
          code: (err && err.code) || null,
        },
      };
    }
  });
}

function authStatePublic() {
  return {
    loggedIn: !!authState.loggedIn,
    loggingIn: !!authState.loggingIn,
    lastError: authState.lastError || '',
    hasAuthUrl: !!(authState.loginUrl || authState.authUrl),
    embeddedOpen: !!(authWindow && !authWindow.isDestroyed()),
  };
}

function broadcastAuthState() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('auth:status', authStatePublic());
  }
}

function openAuthWindow(url, fallbackUrl) {
  if (!url) return;
  if (authWindow && !authWindow.isDestroyed()) {
    authWindow.loadURL(url).catch(() => {});
    authWindow.focus();
    broadcastAuthState();
    return;
  }
  authWindow = new BrowserWindow({
    parent: mainWindow || undefined,
    width: 1060,
    height: 800,
    title: '金山文档 · 扫码 / 登录授权',
    autoHideMenuBar: true,
    backgroundColor: '#ffffff',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      partition: 'persist:fillhero-kdocs-auth',
    },
  });
  authWindow.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:\/\//i.test(target)) return { action: 'allow' };
    return { action: 'deny' };
  });
  authWindow.webContents.on('will-navigate', (event, target) => {
    if (!/^https?:\/\//i.test(target)) event.preventDefault();
  });
  // 内置窗口加载失败（网络/证书受限）时降级到系统浏览器，保证授权不中断
  let degraded = false;
  authWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || degraded || errorCode === -3) return; // -3 = ERR_ABORTED，主动跳转/关闭导致
    degraded = true;
    logError('auth-window-fail', new Error(`code=${errorCode} ${errorDescription} url=${validatedURL}`));
    const alt = fallbackUrl || url;
    shell.openExternal(alt).catch((err) => logError('auth-window-fallback', err));
    if (authWindow && !authWindow.isDestroyed()) authWindow.close();
  });
  authWindow.on('closed', () => {
    authWindow = null;
    broadcastAuthState();
  });
  authWindow.loadURL(url).catch((err) => logError('auth-window', err));
  broadcastAuthState();
}

function closeAuthWindow() {
  if (authWindow && !authWindow.isDestroyed()) authWindow.close();
  authWindow = null;
}

function getPublicState() {
  const publicState = store.getPublicState();
  const today = new Date();
  const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  return {
    ...publicState,
    auth: {
      ...publicState.auth,
      ...authStatePublic(),
      authorized: authState.loggedIn,
      configured: authState.loggedIn,
    },
    update: updater ? updater.getState() : null,
    cli: kdocsBridge ? kdocsBridge.getCliStatus() : null,
    watch: folderWatcher ? folderWatcher.getStatus() : null,
    app: {
      version: app.getVersion(),
      userDataDir: app.getPath('userData'),
      configFile: store.file,
      encryptionStrong: store.cipher.strong,
      today: todayKey,
      isDev,
    },
  };
}

function registerIpc() {
  handle('app:getState', async () => getPublicState());

  handle('settings:save', async (payload) => {
    const patch = {};
    if (typeof payload.autoCheckUpdates === 'boolean') patch.autoCheckUpdates = payload.autoCheckUpdates;
    store.updateSettings(patch);
    return getPublicState();
  });

  handle('cli:getStatus', async () => (kdocsBridge ? kdocsBridge.getCliStatus() : null));
  handle('cli:reloadSpec', async () => (kdocsBridge ? kdocsBridge.reloadCliSpec() : null));
  handle('cli:retryDownload', async () => {
    if (!kdocsBridge) throw makeError('config', '登录组件模块尚未就绪，请稍后重试。');
    return kdocsBridge.retryDownload();
  });

  /* ---------------- 个人金山文档官方授权登录 ---------------- */

  handle('login:getState', async () => ({
    ...authStatePublic(),
    state: getPublicState(),
  }));

  handle('login:start', async () => {
    if (!kdocsBridge) throw makeError('auth', '登录模块尚未就绪，请稍后重试。');
    await kdocsBridge.startLogin({ timeoutMs: 300000 });
    authState = { ...authState, ...kdocsBridge.getAuthState(), loggingIn: true, lastError: '' };
    broadcastAuthState();
    // 点一次即直达内置授权窗口显示 WPS 扫码/登录界面；窗口加载失败时降级到系统浏览器打开官方引导页
    const target = pickEmbeddedLoginUrl(authState);
    if (target) openAuthWindow(target, authState.authUrl || target);
    return { ...authStatePublic(), state: getPublicState() };
  });

  handle('login:cancel', async () => {
    if (kdocsBridge) kdocsBridge.cancelLogin();
    authState.loggingIn = false;
    broadcastAuthState();
    return { ...authStatePublic(), state: getPublicState() };
  });

  handle('login:openExternal', async () => {
    const target = authState.loginUrl || authState.authUrl;
    if (!target) throw makeError('config', '授权链接还没生成，请稍等片刻再点。');
    await shell.openExternal(target);
    return true;
  });

  handle('login:openEmbedded', async () => {
    const target = pickEmbeddedLoginUrl(authState);
    if (!target) throw makeError('config', '授权链接还没生成，请稍等片刻再点。');
    openAuthWindow(target, authState.authUrl || target);
    return true;
  });

  handle('login:refresh', async () => {
    if (!kdocsBridge) return { loggedIn: false, state: getPublicState() };
    const st = await kdocsBridge.getAuthStatus({ verify: true, force: true });
    authState.loggedIn = st.loggedIn;
    store.setLoginState(st.loggedIn);
    if (!kdocsBridge.getAuthState().loggingIn) authState.loggingIn = false;
    broadcastAuthState();
    return { ...authStatePublic(), state: getPublicState() };
  });

  handle('login:logout', async () => {
    if (kdocsBridge) await kdocsBridge.logout();
    closeAuthWindow();
    authState = { loggedIn: false, loggingIn: false, authUrl: '', loginUrl: '', lastError: '' };
    store.setLoginState(false);
    broadcastAuthState();
    return getPublicState();
  });

  handle('auth:test', async () => {
    const result = await fillService.testConnection();
    return { result, state: getPublicState() };
  });

  handle('scheme:analyze', async (payload) => analyzeScheme(wps, payload));
  handle('scheme:inspect', async (payload) => sheetInspector.inspect(wps, payload || {}));

  handle('scheme:save', async (payload) => {
    if (!payload || !payload.name || !String(payload.name).trim()) {
      throw makeError('scheme', '请给方案起一个名字。');
    }
    return store.saveScheme(payload);
  });

  handle('scheme:delete', async (payload) => {
    if (!payload.id) throw makeError('scheme', '缺少方案 ID');
    store.deleteScheme(payload.id);
    return getPublicState();
  });

  handle('scheme:duplicate', async (payload) => {
    const copy = store.duplicateScheme(payload.id);
    if (!copy) throw makeError('scheme', '找不到要复制的方案');
    return copy;
  });

  handle('template:generate', async (payload) => {
    const scheme = store.getScheme(payload.schemeId);
    if (!scheme) throw makeError('scheme', '找不到这个填表方案，请重新选择。');
    const startDate = String(payload.startDate || '').trim();
    const endDate = String(payload.endDate || startDate).trim();
    const defaultName = buildTemplateFileName(scheme, startDate, endDate || startDate);
    let defaultDir = app.getPath('documents');
    try {
      if (!fs.existsSync(defaultDir)) defaultDir = app.getPath('home');
    } catch (_) {
      defaultDir = app.getPath('home');
    }
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '保存填报模板',
      defaultPath: path.join(defaultDir, defaultName),
      buttonLabel: '保存模板',
      filters: [{ name: 'Excel 工作簿 (*.xlsx)', extensions: ['xlsx'] }],
      properties: ['createDirectory', 'showOverwriteConfirmation'],
    });
    if (result.canceled || !result.filePath) return { canceled: true };
    let filePath = result.filePath;
    if (!filePath.toLowerCase().endsWith('.xlsx')) filePath += '.xlsx';
    const info = await fillService.generateTemplate({ schemeId: scheme.id, startDate, endDate, filePath });
    return { canceled: false, ...info, schemeId: scheme.id };
  });

  handle('template:pickFile', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择填报模板或 Excel / CSV 数据源',
      buttonLabel: '导入数据',
      filters: [
        { name: '表格数据 (*.xlsx;*.csv;*.tsv)', extensions: ['xlsx', 'csv', 'tsv'] },
        { name: 'Excel 工作簿 (*.xlsx)', extensions: ['xlsx'] },
        { name: 'CSV 文本 (*.csv;*.tsv)', extensions: ['csv', 'tsv'] },
      ],
      properties: ['openFile'],
    });
    if (result.canceled || !result.filePaths || !result.filePaths[0]) return { canceled: true };
    const filePath = result.filePaths[0];
    return { canceled: false, filePath, fileName: path.basename(filePath) };
  });

  handle('template:previewImport', async (payload) => {
    if (!payload.filePath) throw makeError('template', '请先选择填好的模板文件。');
    if (!fs.existsSync(payload.filePath)) throw makeError('template', '找不到这个文件，可能已被移动或删除，请重新选择。');
    return fillService.previewImport({ schemeId: payload.schemeId, filePath: payload.filePath, skipExisting: payload.skipExisting === true });
  });

  handle('template:executeImport', async (payload) => {
    if (!payload.previewId) throw makeError('preview', '缺少预览编号，请重新导入模板。');
    return fillService.executeImport({ previewId: payload.previewId });
  });

  /* ---------------- 文件夹自动导入 ---------------- */

  handle('folderwatch:getState', async () => (folderWatcher ? folderWatcher.getStatus() : null));

  handle('folderwatch:pickFolder', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择自动导入的投放文件夹',
      buttonLabel: '选择此文件夹',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || !result.filePaths || !result.filePaths[0]) return { canceled: true };
    store.updateSettings({ watchFolder: result.filePaths[0] });
    if (folderWatcher) folderWatcher.syncFromSettings();
    return { canceled: false, folder: result.filePaths[0], watch: folderWatcher.getStatus(), state: getPublicState() };
  });

  handle('folderwatch:setConfig', async (payload) => {
    const patch = {};
    if (typeof payload.folder === 'string') patch.watchFolder = payload.folder.trim();
    if (typeof payload.enabled === 'boolean') patch.watchEnabled = payload.enabled;
    if (typeof payload.skipExisting === 'boolean') patch.watchSkipExisting = payload.skipExisting;
    const nextFolder = patch.watchFolder !== undefined ? patch.watchFolder : store.getSettingsInternal().watchFolder;
    if (patch.watchEnabled === true) {
      if (!nextFolder || !fs.existsSync(nextFolder) || !fs.statSync(nextFolder).isDirectory()) {
        throw makeError('config', '请先选择一个有效的投放文件夹，再开启自动导入。');
      }
    }
    store.updateSettings(patch);
    if (folderWatcher) folderWatcher.syncFromSettings();
    return { watch: folderWatcher.getStatus(), state: getPublicState() };
  });

  handle('folderwatch:scanNow', async () => {
    if (!folderWatcher) throw makeError('config', '自动导入模块尚未就绪，请稍后重试。');
    const result = await folderWatcher.scanNow();
    return { result, watch: folderWatcher.getStatus(), state: getPublicState() };
  });

  handle('history:clear', async () => {
    store.clearHistory();
    return getPublicState();
  });

  /* ---------------- 检查更新 / 自动更新 ---------------- */

  handle('update:getState', async () => (updater ? updater.getState() : null));

  handle('update:check', async () => {
    if (!updater) throw makeError('update', '更新模块尚未就绪，请稍后重试。');
    return updater.check({ manual: true });
  });

  handle('update:download', async () => {
    if (!updater) throw makeError('update', '更新模块尚未就绪，请稍后重试。');
    return updater.download();
  });

  handle('update:install', async () => {
    if (!updater) throw makeError('update', '更新模块尚未就绪，请稍后重试。');
    const started = updater.install();
    if (!started) throw makeError('update', '更新尚未下载完成，无法安装。');
    return { started: true };
  });

  handle('update:setAutoCheck', async (payload) => {
    store.updateSettings({ autoCheckUpdates: !!payload.enabled });
    if (updater) updater.scheduleAutoCheck();
    return { update: updater ? updater.getState() : null, state: getPublicState() };
  });

  handle('update:setNet', async (payload) => {
    const net = (payload && (payload.net || payload)) || {};
    if (updater) updater.setNetConfig(net);
    else store.updateSettings({ updateNet: net });
    return { update: updater ? updater.getState() : null, state: getPublicState() };
  });

  handle('update:probeSources', async () => (updater ? updater.probeSources() : null));

  handle('shell:openExternal', async (payload) => {
    const url = String(payload.url || '');
    if (!/^https?:\/\//i.test(url)) throw makeError('config', '只能打开 http 或 https 链接。');
    await shell.openExternal(url);
    return true;
  });

  handle('shell:showItemInFolder', async (payload) => {
    const p = String(payload.path || '');
    if (!p || !fs.existsSync(p)) throw makeError('config', '文件不存在，可能已被移动或删除。');
    shell.showItemInFolder(p);
    return true;
  });

  handle('shell:openPath', async (payload) => {
    const p = String(payload.path || '');
    if (!p || !fs.existsSync(p)) throw makeError('config', '目录不存在。');
    const err = await shell.openPath(p);
    if (err) throw makeError('config', err);
    return true;
  });
}

/* 仅用于开发期界面验收：设置 FILLHERO_SHOT_DIR 后逐页截图并输出诊断信息，随后自动退出。 */
async function runScreenshotPass(win) {
  const dir = process.env.FILLHERO_SHOT_DIR;
  fs.mkdirSync(dir, { recursive: true });
  const consoleErrors = [];
  win.webContents.on('console-message', (...args) => {
    const first = args[0];
    if (first && typeof first === 'object' && 'message' in first) {
      if (first.level === 'error' || first.level === 'warning' || first.level === 2 || first.level === 3) {
        consoleErrors.push({ level: String(first.level), message: String(first.message), line: first.lineNumber, source: first.sourceId });
      }
      return;
    }
    const level = args[1];
    if (level === 2 || level === 3) consoleErrors.push({ level: String(level), message: String(args[2]), line: args[3], source: args[4] });
  });
  const delay = (ms) => new Promise((r) => setTimeout(r, ms));
  if (win.webContents.isLoading()) {
    await new Promise((resolve) => win.webContents.once('did-finish-load', resolve));
  }
  await delay(1400);
  const steps = process.env.FILLHERO_SHOT_STEPS_FILE
    ? JSON.parse(fs.readFileSync(process.env.FILLHERO_SHOT_STEPS_FILE, 'utf8'))
    : process.env.FILLHERO_SHOT_STEPS
      ? JSON.parse(process.env.FILLHERO_SHOT_STEPS)
      : null;
  const report = { steps: [], consoleErrors };
  const capture = async (name) => {
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(dir, `${name}.png`), img.toPNG());
  };
  const snap = () =>
    win.webContents.executeJavaScript(`(() => {
      const v = document.getElementById('view');
      const over = [];
      document.querySelectorAll('.view *').forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.right > window.innerWidth + 1) over.push(el.tagName + '.' + String(el.className || '').slice(0, 40));
      });
      return {
        view: typeof state !== 'undefined' && state ? state.view : null,
        title: document.title,
        viewLen: v ? v.innerHTML.length : 0,
        docOverflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
        overflowing: over.slice(0, 8),
        toasts: Array.from(document.querySelectorAll('.toast')).map((t) => t.textContent.trim().slice(0, 80)),
        modalOpen: !!document.querySelector('#modal-root .modal-backdrop, #modal-root .modal'),
        size: [window.innerWidth, window.innerHeight],
      };
    })()`);
  if (Array.isArray(steps) && steps.length) {
    for (const step of steps) {
      try {
        const res = await win.webContents.executeJavaScript(step.script);
        await delay(step.wait || 500);
        const info = await snap();
        report.steps.push({ name: step.name, result: res === undefined ? null : res, ...info });
        if (step.capture !== false) await capture(step.name, info);
      } catch (err) {
        report.steps.push({ name: step.name, error: String((err && err.message) || err) });
      }
    }
  } else {
    const views = ['dashboard', 'schemes', 'workbench', 'history', 'settings', 'help'];
    for (const view of views) {
      await win.webContents.executeJavaScript(`(() => { const el = document.querySelector('#nav .nav-item[data-view="${view}"]'); if (el) el.click(); return !!el; })()`);
      await delay(450);
      const info = await snap();
      await capture(view, info);
    }
  }
  fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
  app.quit();
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 1120,
    minHeight: 720,
    show: false,
    backgroundColor: '#F3F6FB',
    title: '填表侠 · WPS 自动填表助手',
    icon: path.join(__dirname, '..', '..', 'assets', 'icon.ico'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
    },
  });
  Menu.setApplicationMenu(null);
  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file://')) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    }
  });
  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  if (process.env.FILLHERO_SHOT_DIR) {
    runScreenshotPass(mainWindow).catch((err) => logError('screenshot', err));
  }
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function bootstrap() {
  const userDataDir = process.env.FILLHERO_USER_DATA || app.getPath('userData');
  fs.mkdirSync(userDataDir, { recursive: true });
  const cipher = createCipher(safeStorage);
  store = new Store({ dir: userDataDir, cipher });
  kdocsBridge = new KdocsCliBridge({ userDataDir });
  kdocsBridge.setAuthListener((st) => {
    authState.loggingIn = !!st.loggingIn;
    if (st.authUrl !== undefined) authState.authUrl = st.authUrl || '';
    if (st.loginUrl !== undefined) authState.loginUrl = st.loginUrl || '';
    authState.lastError = st.lastError || '';
    if (st.loggedIn === true) {
      authState.loggedIn = true;
      store.setLoginState(true);
      closeAuthWindow();
    } else if (st.loggedOut) {
      authState.loggedIn = false;
      store.setLoginState(false);
    } else if (!st.loggingIn) {
      // 登录流程结束（取消/超时/关闭），以密钥链真实状态为准
      kdocsBridge
        .getAuthStatus({ force: true })
        .then((real) => {
          authState.loggedIn = real.loggedIn;
          store.setLoginState(real.loggedIn);
          broadcastAuthState();
        })
        .catch(() => {});
    }
    broadcastAuthState();
  });
  wps = new WpsClient({
    store,
    cliBridge: kdocsBridge,
  });
  fillService = new FillService({ wps, store });
  sheetInspector = new SheetInspector();
  folderWatcher = new FolderWatchService({
    store,
    fillService,
    isLoggedIn: () => !!authState.loggedIn,
    intervalMs: Number(process.env.FILLHERO_WATCH_INTERVAL_MS) || 15000,
    onStatus: (st) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('watch:status', st);
    },
  });
  kdocsBridge.setCliListener((st) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('cli:status', st);
  });
  updater = new UpdateManager({
    app,
    store,
    autoUpdater: app.isPackaged ? autoUpdater : null,
    log: logUpdate,
    downloadDir: userDataDir,
    fastDownloadImpl: FD.downloadAsset,
    fastFetchImpl: FD.fetchLatestRelease,
    patchFetchImpl: FD.fetchPatchYml,
    patchApplyImpl: applyPatchRunner,
    getPatchRuntimeInfo,
    installRunner: launchInstaller,
    onStatus: (st) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update:status', st);
    },
  });
  registerIpc();
  createWindow();
  updater.init();
  folderWatcher.syncFromSettings();
  // 启动时后台读取一次官方密钥链中的登录状态
  kdocsBridge
    .getAuthStatus({ verify: false, force: true })
    .then((st) => {
      authState.loggedIn = st.loggedIn;
      store.setLoginState(st.loggedIn);
      broadcastAuthState();
    })
    .catch((err) => logError('auth-init', err));

  app.on('before-quit', () => {
    if (kdocsBridge) kdocsBridge.cancelLogin();
    if (folderWatcher) folderWatcher.stop();
  });
}

const isScreenshotPass = !!process.env.FILLHERO_SHOT_DIR;
const gotLock = isScreenshotPass ? true : app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
  app.whenReady().then(() => {
    app.setAppUserModelId(APP_ID);
    bootstrap();
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}

process.on('uncaughtException', (err) => logError('uncaughtException', err));
process.on('unhandledRejection', (err) => logError('unhandledRejection', err));
