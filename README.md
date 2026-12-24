# 填表侠 · WPS 自动填表助手

把 Excel 里填好的数据，按日期自动填进**个人金山文档 / WPS 在线表格**的 Windows 桌面软件。

- 仓库：<https://github.com/xudewu/fillhero-wps-autofill>
- 安装包：`dist/填表侠-WPS自动填表助手-Setup-1.4.1.exe`（Windows x64）
- 下载最新版：<https://github.com/xudewu/fillhero-wps-autofill/releases/latest>

> **开箱即用（个人版）**：不用企业 WPS、不用开放平台应用、不用新建脚本、不用复制代码、不用手动生成令牌。基于**金山文档官方 `kdocs-cli` 与官方表格接口**，个人账号 OAuth 授权一次即可长期使用。

---

## 一、首次使用：授权登录一次（约 10 秒）

1. 打开软件 → 左侧「WPS 配置」→ 点 **「登录金山文档」**。
2. 软件会调起金山文档官方授权页（默认自动在系统浏览器打开；也可在软件里点「用内置窗口打开」授权页）。
3. 若浏览器已登录你的**个人 WPS 账号**，通常几秒内自动完成；否则在授权页扫码或登录个人账号后确认授权。
4. 授权成功后软件自动变为「已登录个人金山文档」，可点「测试连接」验证表格读取权限。

安全与隐私：

- 授权凭据（Token）由金山文档官方组件**直接写入 Windows 系统凭据管理器（密钥链）**，软件配置文件中不保存明文 Token，也不会上传第三方。
- 官方授权通常有效期约一年（以官方策略为准），失效后在「WPS 配置」重新点一次「登录金山文档」即可。
- 仅支持 **WPS 个人账号**。若浏览器登录的是企业账号，请在浏览器先切换为个人账号再授权（企业账号受控会返回 `403001`）。
- 登录账号需对目标在线表格有**编辑权限**；支持金山文档 Excel（`.xlsx`）和智能表格（`.ksheet`），不支持多维表格（`.dbt`）。

## 二、日常使用四步

1. **填表方案**：一个方案对应一张在线表格。粘贴 `https://www.kdocs.cn/l/xxxx` 链接 →「解析并读取」，软件自动通过官方分享接口解析真实 `file_id`，识别日期表头和指标行；勾选要填的行、保存即可。不同链接可保存为多个方案。
2. **模板与回填 → 生成模板**：选择开始/结束日期，点「生成 Excel 模板」。模板工作表「填报数据」固定三列：日期 / 指标 / 数值，只需填写「数值」列（浅黄底）。
3. **填写模板**：日期可以改，软件按模板里的日期匹配在线表头列（支持 `12月23日`、`2026-12-23`、`12/23` 等格式；带年份的表头按完整年月日匹配，只有月日自动补当前年份）。找不到日期列或同日多列歧义会明确阻止写入。
4. **导入 → 预览 → 写入**：上传填好的 `.xlsx`，软件实时读取在线表头和目标格当前值，列出新增 / 覆盖 / 相同 / 空白跳过；覆盖会二次确认；确认后按官方 `sheet.range_data_batch_update` 批量写入（不可用时自动回退 `sheet.update_range_data`），写入后独立回读逐格校验并记入「执行记录」。

## 三、检查更新与自动更新

软件基于 `electron-updater`，以本仓库的 **GitHub Releases** 作为更新源，无需在软件里放任何密钥。

- **自动检查**：安装版启动后自动检查最新 Release（`latest.yml`）。发现新版本会在后台下载，完成后出现「重启更新 vX.Y.Z」按钮，本机方案保留。
- **手动检查**：「WPS 配置 → 软件更新 → 检查更新」。
- **发布新版本**（维护者）：只要 `main` 上的 `package.json` 版本号尚未发布过，GitHub Actions（`.github/workflows/release.yml`）会自动跑测试、从金山官方 CDN 下载校验内置 `kdocs-cli`、构建 NSIS 安装包并发布 Release（含 `exe`、`blockmap`、`latest.yml`）。

  最省事的方式是双击项目根目录的 **`发布更新.bat`**（等价于执行 `node scripts/publish.js`）：

  ```bash
  node scripts/publish.js          # 只提交并推送代码改动（版本号不变，不触发新 Release）
  node scripts/publish.js patch    # 升级补丁版本号并推送，自动构建发布
  node scripts/publish.js minor    # 升级次版本号并推送
  node scripts/publish.js major    # 升级主版本号并推送
  ```

- 说明：更新只对**安装版**生效；更新包未做代码签名，Windows 可能弹出未知发布者提示。本机若 DNS 污染或证书链缺失导致无法访问 `github.com`，软件内检查更新可能失败，可直接到 Releases 页面下载新版覆盖安装（配置与方案保留）。

## 四、注意事项与限制

- **模板文件仅支持 `.xlsx`**，且请用本软件生成；不要修改「填报数据」的表头名称或顺序。
- 数值列支持千分位、`¥`、百分号、括号负数等格式；空白单元格自动跳过；以 `=`、`+`、`-`、`@` 开头的文本会自动加前导单引号防止被当作公式误解析。
- 模板里同一「日期 + 指标」重复出现会报错并阻止写入。
- 在线表头或指标行结构变化后，到「填表方案」点「刷新工作表结构」核对并保存。
- 官方接口存在每日调用额度与频率限制（如返回 `429001` 额度用尽或 `429002` 熔断，软件会直接展示官方提示并停止盲目重试）。
- 安装包未做代码签名，Windows SmartScreen 首次运行可能提示「未知发布者」，选择「更多信息 → 仍要运行」即可。

## 五、开发与测试

```bash
npm install            # 安装依赖
npm test               # 自动化测试（核心算法 + 官方接口契约 Mock 全流程 + 更新状态机 + 桥接单测）
npm run fetch-cli      # 从官方 CDN 下载并 SHA256 校验内置 kdocs-cli 到 vendor/kdocs-cli/
npm start              # 开发模式启动（未下载 CLI 时首次运行也会自动下载到用户目录）
npm run dist           # 拉取官方 CLI 并构建本地 NSIS 安装包（不发布）
npm run release        # 构建并发布到 GitHub Releases（需要 GH_TOKEN）
node scripts/publish.js [patch|minor|major]   # 一键提交并推送，触发 GitHub Actions 自动发布
```

目录结构：`src/main`（主进程：存储 `store.js`、官方 CLI 桥接与 OAuth `kdocsCli.js`、表格客户端 `wps.js`、模板与回填服务 `templateService.js`、更新管理 `updater.js`）、`src/preload`（安全桥接）、`src/renderer`（界面）、`src/shared`（纯函数核心、预置方案）、`vendor/kdocs-cli`（官方二进制，git 忽略、打包内置）、`tests`（自动化测试）、`scripts`（图标、官方 CLI 获取、发布脚本）、`.github/workflows`（CI 与 Release 流水线）。

### 预置方案与隐私

仓库内置的预置方案是**占位示例**（`src/shared/seed.js` 中的 `buildExampleScheme`），不包含任何真实文档链接。本地构建时如需预置自己的方案，可在 `src/shared/seed.local.js`（已 git 忽略）导出 `buildSeedScheme()`。
