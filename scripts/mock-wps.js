'use strict';

/**
 * 开发期界面验收用的本地 Mock 金山文档网页接口服务（不参与打包）。
 * 用法：node scripts/mock-wps.js [port]
 * 环境变量 WPS_API_BASE=http://127.0.0.1:<port> 启动 Electron 即可联调；
 * 需要让会话提供者返回包含 wps_sid= 的 Cookie（界面联调时可用 FILLHERO_MOCK_LOGIN=1 触发）。
 */
const http = require('http');

const port = Number(process.argv[2] || 18080);
const grid = new Map();
const key = (r, c) => `${r}:${c}`;
const setCell = (r, c, v) => grid.set(key(r, c), String(v));
const getCell = (r, c) => grid.get(key(r, c));

setCell(1, 2, '12月22日');
setCell(1, 3, '12月23日');
setCell(1, 4, '12月24日');
setCell(1, 5, '12月25日');
for (let c = 6; c <= 11; c++) setCell(1, c, `12月${c + 20}日`);
setCell(2, 1, '官旗消耗');
setCell(3, 1, '官旗成交');
setCell(4, 1, '专卖店消耗');
setCell(5, 1, '专卖店成交');
setCell(2, 3, '999'); // 已有数据，用于展示覆盖提醒
setCell(3, 4, '500');

function send(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${port}`);
  let raw = '';
  for await (const chunk of req) raw += chunk;
  let body = null;
  if (raw) {
    try {
      body = JSON.parse(raw);
    } catch (_) {
      body = null;
    }
  }
  if (!String(req.headers.cookie || '').includes('wps_sid=')) {
    return send(res, 401, { error: 'login required' });
  }
  const m = url.pathname.match(/^\/api\/v3\/office\/file\/([^/]+)\/sheets(?:\/([^/]+)\/cells)?$/);
  if (!m) return send(res, 404, { error: 'not found' });
  const [, fileId, sheetId] = m;
  if (!fileId) return send(res, 404, { error: 'no file' });

  if (!sheetId) {
    return send(res, 200, {
      data: {
        sheets: [
          {
            sheetId: 1,
            name: 'Sheet1',
            index: 1,
            hidden: false,
            empty: false,
            maxRow: 5,
            maxCol: 11,
            activeArea: { row_from: 0, row_to: 4, col_from: 0, col_to: 10 },
          },
        ],
      },
    });
  }

  if (Array.isArray(body && body.cells)) {
    const items = body.cells;
    for (const it of items) setCell(Number(it.row) + 1, Number(it.col) + 1, it.value);
    console.log(`[mock] update ${items.length} cells`);
    return send(res, 200, { ok: true, written: items.length });
  }

  const rFrom = Number(body && body.rowFrom !== undefined ? body.rowFrom : 0);
  const rTo = Number(body && body.rowTo !== undefined ? body.rowTo : rFrom);
  const cFrom = Number(body && body.colFrom !== undefined ? body.colFrom : 0);
  const cTo = Number(body && body.colTo !== undefined ? body.colTo : cFrom);
  const cells = [];
  for (let r = rFrom; r <= rTo; r++) {
    for (let c = cFrom; c <= cTo; c++) {
      const v = getCell(r + 1, c + 1);
      if (v !== undefined && v !== '') cells.push({ row: r, col: c, text: v, original: v });
    }
  }
  return send(res, 200, { data: { cells } });
});

server.listen(port, '127.0.0.1', () => {
  console.log(`[mock] kdocs web-session mock listening on http://127.0.0.1:${port}`);
});
