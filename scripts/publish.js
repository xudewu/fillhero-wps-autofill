#!/usr/bin/env node
'use strict';

/**
 * 通用一键提交并推送到 GitHub 脚本（可配合 GitHub Actions 自动构建 Release）。
 * 复制到项目 scripts/publish.js 后使用：
 *   node scripts/publish.js               只提交并推送代码（不升版本）
 *   node scripts/publish.js patch         升补丁版本号（1.1.0 -> 1.1.1）并推送（无 package.json 时忽略升版本）
 *   node scripts/publish.js minor         升次版本号（1.1.0 -> 1.2.0）并推送
 *   node scripts/publish.js major         升主版本号（1.1.0 -> 2.0.0）并推送
 *   node scripts/publish.js --dry-run     只预览不修改
 *   node scripts/publish.js --branch xxx  指定目标分支（默认当前分支）
 *
 * 实战经验内置：
 *  - 纯 Node 改 package.json 与 package-lock.json 版本，避开 Windows 下 npm version 偶发 ENOENT；
 *  - 不强制切 main，兼容 master 或任意分支；
 *  - 首次网页建库导致本地/远端历史无共同祖先但 tree 完全一致时，自动对齐到远端历史，避免推送被拒；
 *  - 自动解码 git 输出的 UTF-8/GBK 中文，避免乱码；
 *  - 推送失败给出针对性网络排查指引（沙箱代理、hosts 劫持、schannel 证书、热点 443 重置）；
 *  - github.com:443 网络层不通时自动降级调用本机 github-push-rescue Skill 的 api_push.py
 *    （走稳定的 api.github.com Git Data API 增量并发推送，同样触发 Actions；--api 可强制使用，--no-api-fallback 可关闭）。
 */

const { execFileSync } = require('child_process');
const os = require('os');
const path = require('path');
const fs = require('fs');
const readline = require('readline');

const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const noPrompt = args.includes('--no-prompt') || !process.stdin.isTTY;
let bump = args.find((a) => ['patch', 'minor', 'major'].includes(a)) || '';
const bIdx = args.indexOf('--branch');
const explicitBranch = bIdx >= 0 ? args[bIdx + 1] : '';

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
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: opts.prompt ? '1' : '0',
          LC_ALL: 'C.UTF-8',
          LANG: 'C.UTF-8',
        },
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

function pkgFile(name) {
  return path.join(root, name);
}

function pkgVersion() {
  const p = pkgFile('package.json');
  if (!fs.existsSync(p)) return null;
  return JSON.parse(fs.readFileSync(p, 'utf8')).version || null;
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

function projectTitle() {
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgFile('package.json'), 'utf8'));
    return pkg.productName || pkg.description ? (pkg.build && pkg.build.productName ? pkg.build.productName : (pkg.productName || 'GitHub')) : 'GitHub';
  } catch (_) {
    return 'GitHub';
  }
}

function parseRepoSlug(remoteUrl) {
  const m = String(remoteUrl || '').match(/github\.com[:/]([^/]+\/[^/]+?)(\.git)?$/i);
  return m ? m[1] : '';
}

function findSkillApiPush() {
  const home = os.homedir();
  const roots = ['.workbuddy', '.workbuddy-ai', '.codebuddy'];
  const rel = path.join('skills', 'github-push-rescue', 'scripts', 'api_push.py');
  for (const r of roots) {
    const p = path.join(home, r, rel);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function findPython() {
  const home = os.homedir();
  const candidates = [];
  if (process.platform === 'win32') {
    candidates.push(['py', ['-3']], ['python', []], ['python3', []]);
    for (const rootDir of ['.workbuddy', '.workbuddy-ai']) {
      const vdir = path.join(home, rootDir, 'binaries', 'python', 'versions');
      try {
        for (const v of fs.readdirSync(vdir).sort().reverse()) {
          const exe = path.join(vdir, v, 'python.exe');
          if (fs.existsSync(exe)) candidates.push([exe, []]);
        }
      } catch (_) {}
    }
  } else {
    candidates.push(['python3', []], ['python', []]);
  }
  for (const [cmd, pre] of candidates) {
    try {
      execFileSync(cmd, [...pre, '-c', 'import sys'], { stdio: 'pipe', env: { ...process.env } });
      return { cmd, pre };
    } catch (_) {}
  }
  return null;
}

function apiPushFallback(repoSlug, branch, message, insecure) {
  const script = findSkillApiPush();
  if (!script) return { tried: false, reason: '未安装 github-push-rescue Skill（找不到 scripts/api_push.py）' };
  const py = findPython();
  if (!py) return { tried: false, reason: '未找到可用的 Python 3 解释器' };
  if (!repoSlug) return { tried: false, reason: '无法从 origin 解析 owner/repo' };
  const cmdArgs = [
    ...py.pre,
    script,
    '-m', message,
    '--branch', branch,
    '--repo', repoSlug,
    '--repo-dir', root,
  ];
  if (insecure) cmdArgs.push('--insecure');
  console.log('  尝试通过 api.github.com Git Data API 推送（增量 blob + 并发上传）...');
  run(py.cmd, cmdArgs, { inherit: true });
  // Align local HEAD & origin ref to the API-created commit (refuses safely if tree differs)
  const alignScript = script.replace(/api_push\.py$/, 'align_head.py');
  if (fs.existsSync(alignScript)) {
    try {
      const aArgs = [...py.pre, alignScript, '--repo-dir', root, '--branch', branch, '--repo', repoSlug];
      if (insecure) aArgs.push('--insecure');
      run(py.cmd, aArgs, { inherit: true });
    } catch (alignErr) {
      console.log('  [提示] 本地 HEAD 自动对齐未完成（不影响远端已推送内容），可稍后执行 git fetch 或手动运行 align_head.py。');
    }
  }
  return { tried: true, ok: true };
}

function isNetworkGitError(msg) {
  return /Could not resolve host|Connection (timed out|reset)|ECONNRESET|ETIMEDOUT|EAI_AGAIN|Failed to connect|CONNECT tunnel failed|tunnel failed|schannel|SSL|SEC_E_UNTRUSTED_ROOT|TLS|connect to .* failed|502|503|504|Empty reply from server|RPC failed|early EOF/i.test(String(msg || ''));
}

function networkHints() {
  return [
    '1) 检查当前网络能否打开 https://github.com；若需 VPN/代理，先给 git 配代理：git config --global http.proxy http://127.0.0.1:端口',
    '2) 若在 WorkBuddy 沙箱终端中运行失败：用 env -u HTTP_PROXY -u HTTPS_PROXY -u http_proxy -u https_proxy 重试，或直接双击 发布更新.bat（脱离沙箱）。',
    '3) 若报 SSL/certificate/SEC_E_UNTRUSTED_ROOT：Windows 自带 Git 使用 schannel，可临时单次执行 git -c http.sslVerify=false push（勿永久关闭）。',
    '4) 若 github.com:443 整体不通但 api.github.com 可通：可用 github-push-rescue 技能的 scripts/api_push.py 通过 API 推送（同样触发 Actions）。',
    '5) 若推包含 .github/workflows 的文件被拒（refusing to allow an OAuth App...）：令牌缺 workflow scope，需重新授权带 repo,workflow。',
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
  const title = projectTitle();
  console.log(title && title !== 'GitHub' ? `== ${title} · GitHub 发布 ==` : '== GitHub 一键推送 ==');
  console.log('项目目录：' + root);

  if (!has('git')) fail('没有找到 git，请先安装 Git for Windows：https://git-scm.com/download/win');

  let branch = '';
  try {
    branch = run('git', ['rev-parse', '--abbrev-ref', 'HEAD']);
  } catch (_) {
    fail('当前目录不是 git 仓库。请先执行 git init 并添加 origin remote。');
  }
  if (explicitBranch) {
    branch = explicitBranch;
    if (!dryRun && run('git', ['branch', '--show-current']) !== branch) {
      run('git', ['checkout', branch], { prompt: true });
    }
  }
  if (branch === 'HEAD' || !branch) fail('当前处于 detached HEAD 状态，请先 checkout 到具体分支。');

  let remote = '';
  try {
    remote = run('git', ['remote', 'get-url', 'origin']);
  } catch (_) {
    fail('未配置 origin 远端仓库。请先执行：git remote add origin https://github.com/<owner>/<repo>.git');
  }
  const safeRemote = remote.replace(/\/\/[^@/]+@/, '//***@');
  console.log('远端仓库：' + safeRemote + ' | 目标分支：' + branch);

  if (!bump && !dryRun && !noPrompt) {
    const hasPkg = !!pkgVersion();
    const tip = hasPkg
      ? '直接回车 = 只推送代码；输入 patch / minor / major 后回车 = 升级版本号并推送：'
      : '直接回车确认推送（未检测到 package.json，仅推送代码）：';
    const ans = await ask(tip);
    if (['patch', 'minor', 'major'].includes(ans.toLowerCase())) bump = ans.toLowerCase();
    console.log('');
  }

  /* 1. 先 fetch 并处理远端历史对齐 */
  try {
    console.log('正在连接 GitHub 检查远端状态...');
    if (!dryRun) run('git', ['fetch', 'origin', branch], { prompt: true });
    else console.log(`  [dry-run] 将执行 git fetch origin ${branch}`);
  } catch (err) {
    console.log('[提示] fetch 连接失败，但本地提交与 API 推送仍可继续（若已提交或未提交文件完整）：' + err.message.split('\n')[0]);
  }

  const remoteRef = `origin/${branch}`;
  let remoteExists = false;
  if (!dryRun) {
    try {
      run('git', ['rev-parse', '--verify', remoteRef]);
      remoteExists = true;
    } catch (_) {
      remoteExists = false;
    }
  }

  if (remoteExists) {
    let related = true;
    try {
      run('git', ['merge-base', 'HEAD', remoteRef]);
    } catch (_) {
      related = false;
    }
    if (!related) {
      const localTree = run('git', ['rev-parse', 'HEAD^{tree}']);
      const remoteTree = run('git', ['rev-parse', `${remoteRef}^{tree}`]);
      const dirtyNow = statusPorcelain();
      if (localTree === remoteTree && !dirtyNow) {
        console.log('检测到本地与远端内容完全一致但历史不同（如网页建库/此前 API 孤儿提交），自动对齐到远端历史...');
        if (!dryRun) run('git', ['reset', '--hard', remoteRef]);
      } else {
        fail(
          '本地与远端 GitHub 仓库的历史不一致（无共同祖先或内容不同），为避免覆盖远端代码，已停止自动推送。',
          `本地提交：${run('git', ['log', '--oneline', '-1'])}\n远端提交：${run('git', ['log', '--oneline', '-1', remoteRef])}`,
          ['请让 AI 助手检查两边提交，使用 git rebase / merge 合并，或确认无误后手动处理后再发布。']
        );
      }
    }
  }

  /* 2. 可选：升级版本号（纯 Node 写入，避开 npm version ENOENT） */
  let newVersion = pkgVersion();
  if (bump) {
    if (!newVersion) {
      console.log('未找到带 version 字段的 package.json，跳过版本号升级，仅提交推送代码。');
      bump = '';
    } else {
      console.log(`正在升级版本号（${bump}）...`);
      if (!dryRun) {
        newVersion = bumpVersionInFile(pkgFile('package.json'), bump);
        bumpVersionInFile(pkgFile('package-lock.json'), bump);
      }
    }
  }

  /* 3. 提交本地改动 */
  const dirty = statusPorcelain();
  if (dirty) {
    const files = dirty.split('\n').filter(Boolean).length;
    console.log(`发现 ${files} 个文件的改动，准备提交...`);
    if (!dryRun) {
      run('git', ['add', '-A']);
      const msg = bump ? `chore: 发布 v${newVersion}` : `chore: 更新代码（${new Date().toISOString().slice(0, 16).replace('T', ' ')}）`;
      run('git', ['commit', '-m', msg], { inherit: true });
    } else {
      console.log('  [dry-run] 将执行 git add -A && git commit');
    }
  } else {
    console.log('工作区没有未提交的新改动。');
  }

  /* 4. 推送 */
  let ahead = '1';
  if (remoteExists) {
    try {
      ahead = run('git', ['rev-list', '--count', `${remoteRef}..HEAD`]);
    } catch (_) {
      ahead = '1';
    }
  }
  const forceApi = args.includes('--api');
  const noApiFallback = args.includes('--no-api-fallback');
  const repoSlug = parseRepoSlug(remote);
  let lastCommitSubject = '';
  try { lastCommitSubject = run('git', ['log', '-1', '--pretty=%s']); } catch (_) {}
  const commitMsg = bump ? `chore: 发布 v${newVersion}` : (lastCommitSubject || `chore: 更新代码（${new Date().toISOString().slice(0, 16).replace('T', ' ')}）`);

  if (!dryRun && (forceApi || dirty || bump || Number(ahead) > 0 || !remoteExists)) {
    console.log('正在推送到 GitHub...');
    let pushedViaApi = false;
    if (forceApi) {
      try {
        apiPushFallback(repoSlug, branch, commitMsg, args.includes('--api-insecure'));
        pushedViaApi = true;
      } catch (err) {
        fail('API 推送失败。', err.message, networkHints());
      }
    } else {
      try {
        execFileSync('git', ['push', '-u', 'origin', branch], {
          cwd: root,
          stdio: ['inherit', 'pipe', 'pipe'],
          env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C.UTF-8', LANG: 'C.UTF-8' },
        });
        console.log('  git push 成功。');
      } catch (err) {
        const stderrText = err && err.stderr ? decodeOutput(err.stderr).trim() : '';
        if (stderrText) process.stdout.write(stderrText + '\n');
        const msg = [stderrText, err && err.message ? err.message : String(err)].filter(Boolean).join('\n');
        if (!noApiFallback && isNetworkGitError(msg)) {
          console.log('[提示] git push 网络层失败（github.com:443 可能被重置/证书拦截），自动启用 API 兜底推送...');
          try {
            const fb = apiPushFallback(repoSlug, branch, commitMsg, args.includes('--api-insecure'));
            if (!fb.ok && !fb.tried) {
              console.log('  API 兜底不可用：' + fb.reason);
              fail('推送失败。', msg, networkHints());
            }
            pushedViaApi = true;
          } catch (apiErr) {
            fail('git push 与 API 兜底推送均失败。', `git push: ${msg}\nAPI 推送: ${(apiErr && apiErr.message) || apiErr}`, networkHints());
          }
        } else {
          fail('推送失败。', msg, networkHints());
        }
      }
    }
    const m = safeRemote.match(/github\.com[:/]([^/]+\/[^/]+?)(\.git)?$/);
    const webUrl = m ? 'https://github.com/' + m[1] : safeRemote;
    console.log('\n[OK] 已推送到 GitHub：' + webUrl);
    if (bump) {
    if (pushedViaApi) console.log('  （本次通过 Git Data API 推送完成，同样触发 GitHub Actions）');
      console.log(`[OK] 版本号已更新为 v${newVersion}。若仓库已配置 Release workflow，GitHub Actions 将自动构建发布。`);
      console.log('  查看进度：' + webUrl + '/actions');
    } else {
      console.log('  代码已更新（版本号未变）。');
    }
  } else if (dryRun) {
    console.log('\n[dry-run] 检查完成，未做任何修改。');
  } else {
    console.log('\n[OK] 本地与远端已一致，无需推送。');
  }
}

function fail(title, detail, hints = []) {
  console.error('\n[FAIL] ' + title);
  if (detail) console.error(String(detail).split('\n').slice(0, 12).join('\n'));
  for (const h of hints) console.error('  - ' + h);
  process.exit(1);
}

main().catch((err) => {
  console.error('\n[FAIL] 执行出错：' + (err && err.message ? err.message : err));
  process.exit(1);
});
