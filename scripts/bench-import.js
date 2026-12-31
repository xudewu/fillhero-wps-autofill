'use strict';

/**
 * 导入链路基准脚本（不联网、不依赖 Electron）。
 * 用内存 mock 模拟官方 kdocs-cli 工具，统计 preview/execute 的 API 调用次数与耗时，
 * 用于验证「单次快照读 / 合并写 / 批量合并」等优化是否达标，并防止性能回退。
 *
 * 用法：node scripts/bench-import.js [--json]
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const ExcelJS = require('exceljs');

const { Store } = require('../src/main/store');
const { WpsClient } = require('../src/main/wps');
const { FillService, generateTemplateFile, parseTemplateFile } = require('../src/main/templateService');
const { buildExampleScheme } = require('../src/shared/seed');

const ROOT = path.resolve(__dirname, '..');

class MockOfficialBridge {
  constructor({ rows = 4, cols = 10 } = {}) {
    this.grid = new Map();
    this.calls = [];
    this.loggedIn = true;
    this.setCell(1, 1, '指标');
    for (let c = 1; c <= cols; c++) {
      const d = new Date(Date.UTC(2026, 11, 22 + c - 1));
      this.setCell(1, c + 1, `${d.getUTCMonth() + 1}月${d.getUTCDate()}日`);
    }
    for (let r = 1; r <= rows; r++) this.setCell(r + 1, 1, `指标${r}`);
  }
  setCell(r, c, v) {
    this.grid.set(`${r}:${c}`, String(v));
  }
  getCell(r, c) {
    return this.grid.get(`${r}:${c}`);
  }
  async getAuthStatus() {
    return { loggedIn: this.loggedIn, authenticated: this.loggedIn, tokenValid: this.loggedIn };
  }
  async callTool(tool, params) {
    this.calls.push({ tool, params });
    if (tool === 'drive.get_share_info') return { file_id: 'FILE1', drive_id: 'DRIVE1', status: 'open' };
    if (tool === 'sheet.get_sheets_info') {
      let maxRow = 0;
      let maxCol = 0;
      for (const k of this.grid.keys()) {
        const [r, c] = k.split(':').map(Number);
        if (r > maxRow) maxRow = r;
        if (c > maxCol) maxCol = c;
      }
      return {
        result: 'ok',
        detail: {
          sheetsInfo: [
            {
              sheetId: 1,
              sheetIdx: 0,
              sheetName: 'Sheet1',
              sheetType: 'et',
              isVisible: true,
              isEmpty: false,
              rowFrom: 0,
              rowTo: Math.max(0, maxRow - 1),
              colFrom: 0,
              colTo: Math.max(0, maxCol - 1),
            },
          ],
        },
      };
    }
    if (tool === 'sheet.get_range_data') {
      const { rowFrom, rowTo, colFrom, colTo } = params.range;
      const rangeData = [];
      for (let r = rowFrom; r <= rowTo; r++) {
        for (let c = colFrom; c <= colTo; c++) {
          const v = this.getCell(r + 1, c + 1);
          if (v !== undefined && v !== '') rangeData.push({ cellText: v, rowFrom: r, rowTo: r, colFrom: c, colTo: c });
        }
      }
      return { result: 'ok', detail: { rangeData } };
    }
    if (tool === 'sheet.range_data_batch_update') {
      for (const op of params.range_data) {
        if (op.op_type === 'cell_operation_type_format') continue;
        for (let r = op.row_from; r <= op.row_to; r++) {
          for (let c = op.col_from; c <= op.col_to; c++) this.setCell(r + 1, c + 1, op.formula);
        }
      }
      return {};
    }
    if (tool === 'sheet.update_range_data') {
      for (const op of params.rangeData || []) {
        if (op.opType === 'format') continue;
        this.setCell(op.rowFrom + 1, op.colFrom + 1, op.formula);
      }
      return { result: 'ok', detail: {} };
    }
    throw new Error('unexpected tool ' + tool);
  }
}

function makeScheme(store, { rows, cols, withPrev = false, withStyle = false }) {
  const headers = [];
  for (let i = 0; i < cols; i++) {
    const d = new Date(Date.UTC(2026, 11, 22 + i));
    headers.push(`${d.getUTCMonth() + 1}月${d.getUTCDate()}日`);
  }
  const schemeRows = [];
  for (let i = 0; i < rows; i++) {
    schemeRows.push({
      row: i + 2,
      label: `指标${i + 1}`,
      type: 'number',
      enabled: true,
      aliases: [],
      formula: withPrev && i === 0 ? 'PREV(3)' : '',
      writeFormula: '',
    });
  }
  return store.saveScheme({
    ...buildExampleScheme(),
    id: 'bench-scheme',
    name: '基准方案',
    linkUrl: 'https://www.kdocs.cn/l/DEMOlink12345',
    fileId: 'FILE1',
    worksheetName: 'Sheet1',
    rows: schemeRows,
    dateColumns: headers.map((header, i) => ({
      col: i + 2,
      header,
      parsed: (() => {
        const d = new Date(Date.UTC(2026, 11, 22 + i));
        return { year: null, month: d.getUTCMonth() + 1, day: d.getUTCDate(), key: `${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}` };
      })(),
    })),
    headerSample: headers,
    sheets: [{ sheetId: 1, name: 'Sheet1', index: 0, hidden: false }],
    lastRow: rows + 1,
    lastCol: cols + 1,
    styleSpec: withStyle ? { enabled: true, forceReplace: true, decimals: 2, bold: 'on' } : undefined,
  });
}

async function runScenario({ name, rows, cols, days, withPrev = false, withStyle = false, skipExisting = false, startOffset = 0 }) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fh-bench-'));
  try {
    const store = new Store({ dir: path.join(tmp, 'ud') });
    store.data.schemes = [];
    const scheme = makeScheme(store, { rows, cols, withPrev, withStyle });
    store.setLoginState(true);
    const bridge = new MockOfficialBridge({ rows, cols });
    if (withPrev) {
      for (let r = 3; r <= rows + 1; r++) {
        for (let c = 2; c <= cols + 1; c++) bridge.setCell(r, c, String(100 + r + c));
      }
    }
    const wps = new WpsClient({ store, cliBridge: bridge });
    const service = new FillService({ wps, store });

    const startDate0 = new Date(Date.UTC(2026, 11, 22 + startOffset));
    const start = `${startDate0.getUTCFullYear()}-${String(startDate0.getUTCMonth() + 1).padStart(2, '0')}-${String(startDate0.getUTCDate()).padStart(2, '0')}`;
    const endDate = new Date(Date.UTC(2026, 11, 22 + startOffset + Math.max(0, days - 1)));
    const end = `${endDate.getUTCFullYear()}-${String(endDate.getUTCMonth() + 1).padStart(2, '0')}-${String(endDate.getUTCDate()).padStart(2, '0')}`;
    const tpl = path.join(tmp, 'tpl.xlsx');
    await generateTemplateFile({ scheme, startDate: start, endDate: end, filePath: tpl });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(tpl);
    const ws = wb.getWorksheet('填报数据');
    for (let r = 2; r <= ws.rowCount; r++) ws.getCell('C' + r).value = r * 1.5;
    const filled = path.join(tmp, 'filled.xlsx');
    await wb.xlsx.writeFile(filled);
    const parsed = await parseTemplateFile(filled, { defaultYear: 2026 });

    bridge.calls.length = 0;
    const t0 = Date.now();
    const preview = await service.previewImport({ schemeId: scheme.id, filePath: filled, skipExisting });
    const previewMs = Date.now() - t0;
    const previewCalls = bridge.calls.length;
    if (!preview.canWrite) {
      return {
        name, cells: parsed.entries.length,
        preview: { ms: previewMs, calls: previewCalls, apiCalls: preview.apiCalls },
        execute: { ms: 0, calls: 0, apiCalls: 0 },
        totalMs: previewMs, totalCalls: previewCalls, written: 0, verified: 0, success: false,
        error: (preview.issues && preview.issues[0] && preview.issues[0].message) || preview.cannotReason,
      };
    }

    bridge.calls.length = 0;
    const t1 = Date.now();
    const result = await service.executeImport({ previewId: preview.previewId });
    const execMs = Date.now() - t1;
    const execCalls = bridge.calls.length;

    return {
      name,
      cells: parsed.entries.length,
      preview: { ms: previewMs, calls: previewCalls, apiCalls: preview.apiCalls },
      execute: { ms: execMs, calls: execCalls, apiCalls: result.apiCalls },
      totalMs: previewMs + execMs,
      totalCalls: previewCalls + execCalls,
      written: result.written,
      verified: result.verified,
      success: result.success,
    };
  } finally {
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch (_) {
      /* ignore */
    }
  }
}

async function main() {
  const scenarios = [
    { name: '小文件 4行×2天=8格', rows: 4, cols: 10, days: 2 },
    { name: '中文件 20行×30天=600格', rows: 20, cols: 30, days: 30 },
    { name: '大文件 20行×250天=5000格', rows: 20, cols: 250, days: 250 },
    { name: 'PREV 公式 4行×30天', rows: 4, cols: 30, days: 30, withPrev: true, startOffset: 1 },
    { name: '带强制样式 20行×30天', rows: 20, cols: 30, days: 30, withStyle: true },
  ];
  const results = [];
  for (const s of scenarios) {
    try {
      const r = await runScenario(s);
      results.push(r);
    } catch (err) {
      results.push({
        name: s.name,
        cells: 0,
        preview: { ms: 0, calls: 0, apiCalls: 0 },
        execute: { ms: 0, calls: 0, apiCalls: 0 },
        totalMs: 0,
        totalCalls: 0,
        written: 0,
        verified: 0,
        success: false,
        error: (err && err.message) || String(err),
      });
    }
  }
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(results, null, 2));
    return;
  }
  console.log('场景                         | 单元格 | 预览(ms/调用) | 执行(ms/调用) | 合计(ms) | 总调用 | 结果');
  console.log('-----------------------------|--------|---------------|---------------|----------|--------|------');
  for (const r of results) {
    console.log(
      `${r.name.padEnd(28, ' ')} | ${String(r.cells).padStart(6)} | ${String(r.preview.ms).padStart(6)} / ${String(r.preview.calls).padStart(2)}  | ${String(r.execute.ms).padStart(6)} / ${String(r.execute.calls).padStart(2)}  | ${String(r.totalMs).padStart(8)} | ${String(r.totalCalls).padStart(6)} | ${r.success ? 'OK' : 'FAIL'}${r.error ? ' ' + r.error : ''}`
    );
  }
  console.log('\n说明：mock 环境无网络耗时，耗时主要来自流程中的固定等待；真实网络下每次调用约 400ms。');
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}

module.exports = { MockOfficialBridge, runScenario, makeScheme };
