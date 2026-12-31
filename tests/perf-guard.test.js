'use strict';

/**
 * 性能与稳定性护栏测试：
 * - 锁定导入链路的 API 往返次数上限（防止未来改动悄悄退化为逐格/逐行请求）
 * - 锁定执行阶段无固定等待（mock 无网络时应毫秒级完成）
 * - 验证写前复核、合并写回退、大批量二分重试与鉴权错误的即时中止
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ExcelJS = require('exceljs');

const { Store } = require('../src/main/store');
const { WpsClient } = require('../src/main/wps');
const { FillService, generateTemplateFile } = require('../src/main/templateService');
const { SheetGateway } = require('../src/main/sheetGateway');
const { WpsError } = require('../src/main/errors');
const { MockOfficialBridge, runScenario, makeScheme } = require('../scripts/bench-import');

function cellRefToRc(ref) {
  const m = /^([A-Z]+)(\d+)$/.exec(ref);
  let col = 0;
  for (const ch of m[1]) col = col * 26 + (ch.charCodeAt(0) - 64);
  return { r: Number(m[2]), c: col };
}

async function prepareScenario({ rows, cols, days }) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fh-guard-'));
  const store = new Store({ dir: path.join(tmp, 'ud') });
  store.data.schemes = [];
  const scheme = makeScheme(store, { rows, cols });
  store.setLoginState(true);
  const bridge = new MockOfficialBridge({ rows, cols });
  const wps = new WpsClient({ store, cliBridge: bridge });
  const service = new FillService({ wps, store });
  const start = '2026-12-23';
  const endDate = new Date(Date.UTC(2026, 11, 22 + Math.max(1, days)));
  const end = `2026-${String(endDate.getUTCMonth() + 1).padStart(2, '0')}-${String(endDate.getUTCDate()).padStart(2, '0')}`;
  const tpl = path.join(tmp, 'tpl.xlsx');
  await generateTemplateFile({ scheme, startDate: start, endDate: end, filePath: tpl });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(tpl);
  const ws = wb.getWorksheet('填报数据');
  for (let r = 2; r <= ws.rowCount; r++) ws.getCell('C' + r).value = r * 1.5;
  const filled = path.join(tmp, 'filled.xlsx');
  await wb.xlsx.writeFile(filled);
  return {
    tmp,
    store,
    scheme,
    bridge,
    wps,
    service,
    filled,
    cleanup: () => {
      try {
        fs.rmSync(tmp, { recursive: true, force: true });
      } catch (_) {
        /* ignore */
      }
    },
  };
}

test('护栏：600 格导入预览 ≤2 次、执行 ≤2 次调用，且无固定等待', async () => {
  const r = await runScenario({ name: 'guard-600', rows: 20, cols: 30, days: 30 });
  assert.equal(r.success, true, r.error || '导入应成功');
  assert.equal(r.written, 600);
  assert.equal(r.verified, 600);
  assert.ok(r.preview.calls <= 2, `预览调用次数 ${r.preview.calls} 超过 2`);
  assert.ok(r.execute.calls <= 2, `执行调用次数 ${r.execute.calls} 超过 2`);
  // mock 无网络：耗时只应来自少量本地计算与自适应轮询的首次立即回读
  assert.ok(r.totalMs < 1500, `mock 环境耗时 ${r.totalMs}ms 过高，疑似引入了固定等待`);
});

test('护栏：5000 格大批量按批写入（执行 ≤4 次调用）', async () => {
  const r = await runScenario({ name: 'guard-5000', rows: 20, cols: 250, days: 250 });
  assert.equal(r.success, true, r.error || '导入应成功');
  assert.equal(r.written, 5000);
  assert.ok(r.preview.calls <= 2, `预览调用次数 ${r.preview.calls} 超过 2`);
  assert.ok(r.execute.calls <= 4, `执行调用次数 ${r.execute.calls} 超过 4`);
  assert.ok(r.totalMs < 3000, `mock 环境耗时 ${r.totalMs}ms 过高`);
});

test('写前复核：预览过期后他人填入的格子不会被覆盖（只填空白模式）', async () => {
  const sc = await prepareScenario({ rows: 4, cols: 10, days: 2 });
  try {
    const preview = await sc.service.previewImport({ schemeId: sc.scheme.id, filePath: sc.filled, skipExisting: true });
    assert.equal(preview.canWrite, true);
    assert.equal(preview.summary.writeCount, 8);
    // 预览之后，他人在第一个目标格填入了数据
    const target = preview.cells[0];
    const { r, c } = cellRefToRc(target.cellRef);
    sc.bridge.setCell(r, c, '999');

    sc.service.recheckAgeMs = 0;
    sc.service.previewCache.get(preview.previewId).createdAt = Date.now() - 60000;
    const result = await sc.service.executeImport({ previewId: preview.previewId });
    assert.equal(result.precheckSkipped, 1);
    assert.equal(result.total, 7);
    assert.equal(result.written, 7);
    assert.equal(result.verified, 7);
    assert.equal(result.success, true);
    assert.equal(sc.bridge.getCell(r, c), '999', '他人填入的数据必须保留');
  } finally {
    sc.cleanup();
  }
});

test('写前复核：预览后立即执行不复核，不增加任何调用', async () => {
  const sc = await prepareScenario({ rows: 4, cols: 10, days: 2 });
  try {
    const preview = await sc.service.previewImport({ schemeId: sc.scheme.id, filePath: sc.filled, skipExisting: true });
    sc.bridge.calls.length = 0;
    const result = await sc.service.executeImport({ previewId: preview.previewId });
    assert.equal(result.precheckSkipped, 0);
    assert.equal(result.written, 8);
    // 1 次合并写入 + 1 次回读校验
    assert.equal(sc.bridge.calls.length, 2, `立即执行应只发 2 次调用，实际 ${sc.bridge.calls.length}`);
  } finally {
    sc.cleanup();
  }
});

function op(row, col, formula) {
  return { op_type: 'cell_operation_type_formula', row_from: row, row_to: row, col_from: col, col_to: col, formula };
}

test('SheetGateway：合并快路径样式不被支持时回退只写数据，数据不丢', async () => {
  const calls = [];
  const wps = {
    async batchCombined(fileId, sheetId, ops) {
      calls.push(ops.length);
      if (ops.some((o) => o.op_type === 'cell_operation_type_format')) throw new Error('format not supported');
    },
    async batchUpdate() {
      throw new Error('should not be called');
    },
    async batchFormat() {
      throw new Error('should not be called');
    },
  };
  const gw = new SheetGateway({ wps });
  const dataOps = [op(1, 1, '1'), op(1, 2, '2')];
  const formatOps = [{ op_type: 'cell_operation_type_format', row_from: 1, row_to: 1, col_from: 1, col_to: 2, xf: {} }];
  const res = await gw.write({ fileId: 'F', sheetId: 1, dataOps, formatOps });
  assert.equal(res.authError, null);
  assert.equal(res.styleAppliedCount, 0);
  assert.equal(res.styleFailed.length, 1);
  assert.deepEqual(calls, [3, 2], '应先合并尝试，再退回仅数据');
});

test('SheetGateway：大批量单批被拒时二分重试，只把真正失败的格记为失败', async () => {
  const written = [];
  const wps = {
    async batchCombined() {
      throw new Error('should not be called');
    },
    async batchUpdate(fileId, sheetId, ops) {
      if (ops.length > 3) throw new Error('too many ops');
      if (ops.some((o) => o.formula === 'POISON')) throw new Error('bad cell');
      for (const o of ops) written.push(o.formula);
    },
    async batchFormat() {
      throw new Error('unexpected');
    },
  };
  const gw = new SheetGateway({ wps, batchSize: 4 });
  const dataOps = [];
  for (let i = 0; i < 8; i++) dataOps.push(op(i, 0, i === 5 ? 'POISON' : `v${i}`));
  const failedRanges = [];
  const res = await gw.write({
    fileId: 'F',
    sheetId: 1,
    dataOps,
    recordFailure: (a, b, reason) => failedRanges.push({ a, b, reason }),
  });
  assert.equal(res.authError, null);
  assert.equal(written.length, 7);
  assert.deepEqual(failedRanges, [{ a: 5, b: 6, reason: 'bad cell' }]);
  assert.deepEqual(written.sort(), ['v0', 'v1', 'v2', 'v3', 'v4', 'v6', 'v7']);
});

test('SheetGateway：鉴权/限流错误立即中止，不再二分重试', async () => {
  let calls = 0;
  const wps = {
    async batchCombined() {
      throw new Error('should not be called');
    },
    async batchUpdate() {
      calls++;
      throw new WpsError('限流熔断', { kind: 'rate' });
    },
    async batchFormat() {
      throw new Error('unexpected');
    },
  };
  const gw = new SheetGateway({ wps, batchSize: 8 });
  const dataOps = [];
  for (let i = 0; i < 20; i++) dataOps.push(op(i, 0, `v${i}`));
  const failedRanges = [];
  const res = await gw.write({
    fileId: 'F',
    sheetId: 1,
    dataOps,
    recordFailure: (a, b) => failedRanges.push({ a, b }),
  });
  assert.ok(res.authError instanceof WpsError);
  assert.equal(res.authError.kind, 'rate');
  assert.equal(calls, 1, '限流错误不应触发二分重试');
  assert.deepEqual(failedRanges, [{ a: 0, b: 20 }]);
});

test('SheetGateway：样式写入鉴权失败只记样式失败，不影响已写入数据', async () => {
  const wps = {
    async batchCombined() {
      throw new Error('should not be called');
    },
    async batchUpdate() {
      return { ok: true };
    },
    async batchFormat() {
      throw new WpsError('无权限设置样式', { kind: 'permission' });
    },
  };
  const gw = new SheetGateway({ wps, batchSize: 8 });
  const dataOps = [];
  for (let i = 0; i < 10; i++) dataOps.push(op(i, 0, `v${i}`));
  const formatOps = [{ op_type: 'cell_operation_type_format', row_from: 0, row_to: 0, col_from: 0, col_to: 0, xf: {} }];
  const failedRanges = [];
  const res = await gw.write({
    fileId: 'F',
    sheetId: 1,
    dataOps,
    formatOps,
    recordFailure: (a, b) => failedRanges.push({ a, b }),
  });
  assert.equal(res.phase, 'style');
  assert.equal(res.styleFailed.length, 1);
  assert.equal(res.styleAppliedCount, 0);
  assert.deepEqual(failedRanges, [], '样式失败不应把已写入的数据记为失败');
});
