#!/usr/bin/env node
'use strict';

/**
 * 一键发布：把本地改动提交并推送到 GitHub，由 GitHub Actions 自动构建安装包并发布 Release。
 *
 * 用法（在项目根目录执行，或直接双击「发布更新.bat」）：
 *   node scripts/publish.js               只提交并推送代码（版本号不变）
 *   node scripts/publish.js patch         升级补丁版本号（如 1.1.0 → 1.1.1）并推送，触发自动发布
 *   node scripts/publish.js minor         升级次版本号（如 1.1.0 → 1.2.0）并推送
 *   node scripts/publish.js major         升级主版本号（如 1.1.0 → 2.0.0）并推送
 *   node scripts/publish.js --dry-run     只显示将要执行的操作，不提交、不推送
 */
const { execFileSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const readline = require('readline');

const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const noPrompt = args.includes('--no-prompt') || !process.stdin.isTTY;
let bump = args.find((a) => ['patch', 'minor', 'major'].includes(a)) || '';
const REPO = 'xudewu/fillhero-wps-autofill';

function decodeOutput(buf) {
  if (!buf) return '';
  if (typeof buf === 'string') return buf;
  if (!Buffer.isBuffer(buf) || !buf.length) return '';
  const utf8 = buf.toString('utf8');
  if (!utf8.includes('\uFFFD')) return utf8;
  try {
    return new TextDecoder('gbk').decode(buf);
  } catch (_) {
    return utf8;
  }
}

function run(cmd, cmdArgs, opts = {}) {
  try {
    return decodeOutput(
      execFileSync(cmd, cmdArgs, {
        cwd: root,
        stdio: opts.inherit ? 'inherit' : 'pipe',
        env: { ...process.env, GIT_TERMINAL_PROMPT: opts.prompt ? '1' : '0', LC_ALL: 'C', LANG: 'C' },
      })
    ).trim();
  } catch (err) {
    const out = [decodeOutput(err.stdout), decodeOutput(err.stderr)].filter(Boolean).join('\n').trim();
    const e = new Error(out || err.message);
    e.status = err.status;
    throw e;
  }
}

function has(cmd) {
  try {
    run(cmd, ['--version']);
    return true;
  } catch (_) {
    return false;
  }
}

function pkgVersion() {
  return JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
}

function bumpVersionInFile(filePath, type) {
  if (!fs.existsSync(filePath)) return null;
  const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  if (!data.version) return null;
  const parts = String(data.version).split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
  while (parts.length < 3) parts.push(0);
  if (type === 'major') {
    parts[0] += 1; parts[1] = 0; parts[2] = 0;
  } else if (type === 'minor') {
    parts[1] += 1; parts[2] = 0;
  } else {
    parts[2] += 1;
  }
  data.version = parts.join('.');
  if (data.packages && data.packages[''] && data.packages[''].version) {
    data.packages[''].version = data.version;
  }
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + '\n', 'utf8');
  return data.version;
}

function statusPorcelain() {
  return run('git', ['status', '--porcelain']);
}

function fail(title, detail, hints = []) {
  console.error('\n✗ ' + title);
  if (detail) console.error(String(detail).split('\n').slice(0, 12).join('\n'));
  for (const h of hints) console.error('  · ' + h);
  process.exit(1);
}

function networkHints() {
  return [
    '请确认当前网络能访问 github.com（在浏览器打开 https://github.com 试试）',
    '如果浏览器需要代理/VPN 才能访问 GitHub：给 Git 配置同一个代理，例如 git config --global http.proxy http://127.0.0.1:端口',
    '如果提示登录失败：安装 GitHub Desktop 登录一次，或在 Git 弹出登录窗口时完成浏览器授权',
    '注意：不要在 WorkBuddy 自带的终端里执行（它的网络被限制访问 GitHub），请直接双击本文件或使用 Windows 终端',
  ];
}

function ask(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (ans) => {
      rl.close();
      resolve(String(ans || '').trim());
    });
  });
}

async function main() {
  console.log('== 填表侠 · 发布更新 ==');
  console.log('项目目录：' + root);

  if (!has('git')) fail('没有找到 git，请先安装 Git for Windows：https://git-scm.com/download/win');

  if (!bump && !dryRun && !noPrompt) {
    const ans = await ask('直接回车 = 只推送代码；输入 patch / minor / major 后回车 = 升级版本号并自动发布新版本：');
    if (['patch', 'minor', 'major'].includes(ans.toLowerCase())) bump = ans.toLowerCase();
    console.log('');
  }

  let branch = '';
  try {
    branch = run('git', ['rev-parse', '--abbrev-ref', 'HEAD']);
  } catch (_) {
    fail('当前目录不是 git 仓库。');
  }
  if (branch !== 'main') {
    console.log(`当前分支是 ${branch}，将切换到 main…`);
    if (!dryRun) run('git', ['checkout', 'main']);
  }

  const remote = run('git', ['remote', 'get-url', 'origin']).replace(/\/\/[^@/]+@/, '//***@');
  console.log('远端仓库：' + remote);

  /* 1. 先与远程对齐（首次网页上传后，本地与远程是两条独立历史，需要对齐一次） */
  try {
    console.log('正在连接 GitHub 检查远程状态…');
    if (!dryRun) {
      run('git', ['fetch', 'origin', 'main'], { prompt: true });
    } else {
      console.log('  [dry-run] 将执行 git fetch origin main');
    }
  } catch (err) {
    fail('连接 GitHub 失败，无法推送。', err.message, networkHints());
  }

  let remoteExists = false;
  if (!dryRun) {
    try {
      run('git', ['rev-parse', '--verify', 'origin/main']);
      remoteExists = true;
    } catch (_) {
      remoteExists = false;
    }
  }

  if (remoteExists) {
    let related = true;
    try {
      run('git', ['merge-base', 'HEAD', 'origin/main']);
    } catch (_) {
      related = false;
    }
    if (!related) {
      const localTree = run('git', ['rev-parse', 'HEAD^{tree}']);
      const remoteTree = run('git', ['rev-parse', 'origin/main^{tree}']);
      if (localTree === remoteTree) {
        console.log('检测到本地与远程内容完全一致但历史不同（首次网页上传导致），自动对齐到远程历史…');
        if (!dryRun) run('git', ['reset', '--hard', 'origin/main']);
      } else {
        fail(
          '本地与远程 GitHub 仓库的历史不一致，无法自动推送。',
          `本地提交：${run('git', ['log', '--oneline', '-1'])}\n远程提交：${run('git', ['log', '--oneline', '-1', 'origin/main'])}`,
          ['请把这两行信息发给 WorkBuddy 助手，让助手帮你合并对齐后再发布']
        );
      }
    }
  }

  /* 2. 可选：升级版本号 */
  let newVersion = pkgVersion();
  if (bump) {
    console.log(`正在升级版本号（${bump}）…`);
    if (!dryRun) {
      newVersion = bumpVersionInFile(path.join(root, 'package.json'), bump);
      bumpVersionInFile(path.join(root, 'package-lock.json'), bump);
    } else {
      console.log(`  [dry-run] 将执行 npm version ${bump} --no-git-tag-version（当前 ${newVersion}）`);
    }
  }

  /* 3. 提交本地改动 */
  const dirty = statusPorcelain();
  if (dirty) {
    const files = dirty.split('\n').filter(Boolean).length;
    console.log(`发现 ${files} 个文件的改动，准备提交…`);
    if (!dryRun) {
      run('git', ['add', '-A']);
      const msg = bump ? `chore: 发布 v${newVersion}` : `chore: 更新代码（${new Date().toISOString().slice(0, 16).replace('T', ' ')}）`;
      run('git', ['commit', '-m', msg], { inherit: true });
    } else {
      console.log('  [dry-run] 将执行 git add -A && git commit');
    }
  } else {
    console.log('工作区没有新的改动。');
  }

  /* 4. 推送 */
  let ahead = '';
  try {
    ahead = run('git', ['rev-list', '--count', 'origin/main..HEAD']);
  } catch (_) {
    ahead = '1';
  }
  if (!dryRun && (dirty || bump || Number(ahead) > 0)) {
    console.log('正在推送到 GitHub…');
    try {
      run('git', ['push', '-u', 'origin', 'main'], { prompt: true, inherit: true });
    } catch (err) {
      fail('推送失败。', err.message, networkHints());
    }
    console.log('\n✓ 已推送到 GitHub：https://github.com/' + REPO);
    if (bump) {
      console.log(`✓ 版本号已更新为 v${newVersion}，GitHub Actions 将自动构建并发布 v${newVersion} Release`);
      console.log('  查看进度：https://github.com/' + REPO + '/actions');
      console.log('  发布完成后，已安装旧版本的软件会在下次启动时自动检查并下载更新。');
    } else {
      console.log('  代码已更新（版本号未变，不会触发新的 Release）。');
      console.log('  如需发布新版本给已安装的用户自动更新，请执行：node scripts/publish.js patch');
    }
  } else if (dryRun) {
    console.log('\n[dry-run] 检查完成，未做任何修改。');
  } else {
    console.log('\n✓ 已是最新，无需推送。');
  }
}

main().catch((err) => {
  console.error('\n✗ 执行出错：' + (err && err.message ? err.message : err));
  process.exit(1);
});
