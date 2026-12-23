'use strict';

/**
 * 首次启动时预置的「示例方案」：不含任何真实文档链接，方便新用户直接看到软件的使用方式。
 *
 * 如果你希望在本地构建时预置自己的方案（例如内部分发的安装包），
 * 可以在同目录放一个 `seed.local.js`（已加入 .gitignore，不会进入公开仓库），导出：
 *   module.exports = { buildSeedScheme() { return { ...你的方案... }; } };
 * 本地启动/打包时会优先使用它；仓库与 CI 构建则使用下面的示例方案。
 */
function buildExampleScheme() {
  const headers = ['12月22日', '12月23日', '12月24日', '12月25日', '12月26日', '12月27日', '12月28日', '12月29日', '12月30日', '12月31日'];
  const labels = ['指标A消耗', '指标A成交', '指标B消耗', '指标B成交'];
  const now = Date.now();
  return {
    id: 'seed-example',
    name: '示例方案 · 每日经营数据',
    linkUrl: '',
    fileId: '',
    driveId: '',
    worksheetName: 'Sheet1',
    headerRow: 1,
    labelCol: 1,
    dateColumns: headers.map((header, i) => ({
      col: i + 2,
      header,
      parsed: { year: null, month: 12, day: 22 + i, key: `12-${22 + i}` },
    })),
    rows: labels.map((label, i) => ({
      row: i + 2,
      label,
      type: 'number',
      enabled: true,
    })),
    sheets: [{ sheetId: 1, name: 'Sheet1', index: 0, hidden: false }],
    headerSample: headers,
    lastRow: 5,
    lastCol: 11,
    loadedAt: now,
    createdAt: now,
    updatedAt: now,
    isSeed: true,
  };
}

function buildSeedScheme() {
  try {
    // eslint-disable-next-line global-require
    const local = require('./seed.local');
    if (local && typeof local.buildSeedScheme === 'function') {
      const scheme = local.buildSeedScheme();
      if (scheme && scheme.id) return scheme;
    }
  } catch (_) {
    /* 没有本地预置方案时回退到示例方案 */
  }
  return buildExampleScheme();
}

module.exports = { buildSeedScheme, buildExampleScheme };
