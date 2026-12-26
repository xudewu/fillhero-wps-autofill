'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const { extractExeFromZip, buildDirectLoginUrl, pickEmbeddedLoginUrl, mapCliError, cleanChildEnv } = require('../src/main/kdocsCli');
const { Store } = require('../src/main/store');

/** 构造一个只含 kdocs-cli.exe 的单文件 ZIP 用于纯本地测试 */
function buildSingleFileZip(name, content, compress = true) {
  const nameBuf = Buffer.from(name, 'utf8');
  const raw = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
  const comp = compress ? zlib.deflateRawSync(raw) : raw;
  const method = compress ? 8 : 0;

  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(method, 8);
  local.writeUInt32LE(comp.length, 18);
  local.writeUInt32LE(raw.length, 22);
  local.writeUInt16LE(nameBuf.length, 26);
  const localFull = Buffer.concat([local, nameBuf, comp]);

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(method, 10);
  central.writeUInt32LE(comp.length, 20);
  central.writeUInt32LE(raw.length, 24);
  central.writeUInt16LE(nameBuf.length, 28);
  central.writeUInt32LE(0, 42); // local header offset
  const centralFull = Buffer.concat([central, nameBuf]);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(centralFull.length, 12);
  eocd.writeUInt32LE(localFull.length, 16);

  return Buffer.concat([localFull, centralFull, eocd]);
}

test('ZIP 单文件解压（deflate 与 store 两种模式）', () => {
  const exeFake = Buffer.from('MZ-kdocs-cli-official-binary-content-1234567890'.repeat(100));
  assert.deepEqual(extractExeFromZip(buildSingleFileZip('kdocs-cli.exe', exeFake, true)), exeFake);
  assert.deepEqual(extractExeFromZip(buildSingleFileZip('kdocs-cli.exe', exeFake, false)), exeFake);
  assert.throws(() => extractExeFromZip(buildSingleFileZip('other.txt', 'abc')), /未找到/);
});

test('官方错误码映射为正确的 kind 与中文提示', () => {
  assert.equal(mapCliError({ code: 400006, message: '鉴权失败' }).kind, 'auth');
  assert.equal(mapCliError({ code: 429001, message: '今日额度用尽' }).kind, 'quota');
  assert.equal(mapCliError({ code: 429002, message: '限流熔断' }).kind, 'rate');
  const ent = mapCliError({ code: 403001, message: '企业账户限制' });
  assert.equal(ent.kind, 'permission');
  assert.match(ent.message, /个人账号/);
  assert.equal(mapCliError({ code: 403, message: 'forbidden' }).kind, 'permission');
  assert.equal(mapCliError({ stderrText: '文件不存在', exitCode: 1 }).kind, 'notfound');
  assert.equal(mapCliError({ isTimeout: true, exitCode: 1 }).kind, 'network');
});

test('由官方授权引导链接生成直达 WPS 登录回调地址', () => {
  const url = buildDirectLoginUrl('https://mcp-center.wps.cn/kdocs-auth/auth-guide?auth_code=20a2d623-e207-c1f2-29dd-efa3e3a017f3');
  assert.equal(
    url,
    'https://account.wps.cn/login?cb=' +
      encodeURIComponent('https://api.wps.cn/office/v5/ai/skill_hub/users/callback?code=20a2d623-e207-c1f2-29dd-efa3e3a017f3')
  );
  assert.equal(buildDirectLoginUrl('https://example.com/other'), '');
});

test('内置授权窗口优先直达 WPS 扫码登录页，缺省回退官方引导页', () => {
  assert.equal(
    pickEmbeddedLoginUrl({ loginUrl: 'https://account.wps.cn/login?cb=x', authUrl: 'https://mcp-center.wps.cn/guide' }),
    'https://account.wps.cn/login?cb=x'
  );
  assert.equal(pickEmbeddedLoginUrl({ authUrl: 'https://mcp-center.wps.cn/guide' }), 'https://mcp-center.wps.cn/guide');
  assert.equal(pickEmbeddedLoginUrl({}), '');
});

test('子进程环境剔除代理变量避免本地失效代理端口干扰', () => {
  const env = cleanChildEnv({ PATH: '/usr/bin', HTTP_PROXY: 'http://127.0.0.1:51883', HTTPS_PROXY: 'http://127.0.0.1:51883', http_proxy: 'x' });
  assert.equal(env.HTTP_PROXY, undefined);
  assert.equal(env.HTTPS_PROXY, undefined);
  assert.equal(env.http_proxy, undefined);
  assert.equal(env.PATH, '/usr/bin');
});

test('Store 自动清理旧版 openapi 域名与企业版残留字段', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fillhero-store-'));
  fs.writeFileSync(
    path.join(dir, 'config.json'),
    JSON.stringify({
      settings: {
        apiBase: 'https://openapi.wps.cn',
        appId: 'old-app',
        appSecretEnc: 'enc:xxx',
        redirectUri: 'http://127.0.0.1:53682/callback',
        scopes: 'kso.sheets.readwrite',
        endpoints: { sheets: ['/old'] },
        autoCheckUpdates: false,
      },
      schemes: [],
    }),
    'utf8'
  );
  const st = new Store({ dir });
  const s = st.getSettingsInternal();
  assert.equal(s.apiBase, 'https://www.kdocs.cn');
  assert.equal(s.autoCheckUpdates, false);
  assert.equal(s.endpoints, null);
  assert.equal(st.data.settings.appSecretEnc, undefined);
  assert.equal(st.data.settings.scopes, undefined);

  const disk = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'));
  assert.equal(disk.settings.appSecretEnc, undefined);
  assert.equal(disk.settings.apiBase, 'https://www.kdocs.cn');
});
