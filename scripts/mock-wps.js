'use strict';

/**
 * 开发期界面验收用的本地 Mock WPS 服务（不参与打包）。
 * 用法：node scripts/mock-wps.js [port]
 * 环境变量 WPS_API_BASE=http://127.0.0.1:<port> 启动 Electron 即可联调。
 */
const http = require('http');

const port = Number(process.argv[2] || 18080);
const grid = new Map();
const key = (r, c) => `${r}:${c}`;
const setCell = (r, c, v) => grid.set(key(r, c), String(v));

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
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) return send(res, 401, { code: 401000001, msg: '缺少 access_token' });

  let m;
  if (req.method === 'GET' && (m = url.pathname.match(/^\/v7\/links\/([^/]+)\/meta$/))) {
    return send(res, 200, { code: 0, msg: 'success', data: { file_id: 'FILE_DEMO', drive_id: 'DRIVE_DEMO', id: m[1] } });
  }
  if (req.method === 'GET' && url.pathname.match(/^\/v7\/sheets\/[^/]+\/worksheets$/)) {
    return send(res, 200, {
      code: 0,
      msg: 'success',
      data: {
        sheets: [
          {
            sheet_id: 1,
            name: 'Sheet1',
            index: 0,
            resource_type: 'et',
            hidden: false,
            empty: false,
            max_row: 5,
            max_col: 11,
            active_area: { row_from: 0, row_to: 4, col_from: 0, col_to: 10 },
          },
        ],
      },
    });
  }
  if (req.method === 'GET' && url.pathname.match(/^\/v7\/sheets\/[^/]+\/worksheets\/\d+\/range_data$/)) {
    const rowFrom = Number(url.searchParams.get('row_from'));
    const rowTo = Number(url.searchParams.get('row_to'));
    const colFrom = Number(url.searchParams.get('col_from'));
    const colTo = Number(url.searchParams.get('col_to'));
    const range = [];
    for (const [k, v] of grid.entries()) {
      const [r, c] = k.split(':').map(Number);
      if (r >= rowFrom + 1 && r <= rowTo + 1 && c >= colFrom + 1 && c <= colTo + 1) {
        range.push({ cell_text: v, original_cell_value: v, row_from: r - 1, row_to: r - 1, col_from: c - 1, col_to: c - 1, is_cell_pic: false });
      }
    }
    return send(res, 200, { code: 0, msg: 'success', data: { range_data: range } });
  }
  if (req.method === 'POST' && url.pathname.match(/^\/v7\/sheets\/[^/]+\/worksheets\/\d+\/range_data\/batch_update$/)) {
    const items = (body && body.range_data) || [];
    for (const it of items) setCell(it.row_from + 1, it.col_from + 1, it.formula);
    console.log(`[mock] batch_update ${items.length} cells`);
    return send(res, 200, { code: 0, msg: 'success', data: {} });
  }
  return send(res, 404, { code: 404, msg: 'not found' });
});

server.listen(port, '127.0.0.1', () => {
  console.log(`[mock] WPS mock listening on http://127.0.0.1:${port}`);
});
