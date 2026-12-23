'use strict';

/**
 * 供用户粘贴到「金山文档 → AirScript 脚本编辑器」的脚本文本。
 * 软件通过官方脚本令牌接口 POST /api/v3/ide/file/:file_id/script/:script_id/sync_task
 * 调用它，用 Context.argv 传参，并把 return 的 JSON 字符串作为执行结果取回。
 *
 * 兼容 AirScript 1.0 / 2.0（使用 WPS JS 宏通用 API）。
 */
const AIRSCRIPT_SOURCE = `/**
 * 填表侠 · 个人金山文档读写脚本（AirScript）
 * 一次性粘贴到脚本编辑器后即可长期复用，无需再改动。
 * 本脚本由「填表侠」桌面软件通过脚本令牌调用，不会自行修改任何未指定的单元格。
 */
function main() {
  const argv = (Context && Context.argv) || {};
  const cmd = String(argv.cmd || 'ping');

  // 打开目标在线表格；未传 link 时操作脚本所在文档
  let app = Application;
  if (argv.link) {
    const file = KSDrive.openFile(String(argv.link));
    app = file.Application || Application;
  }

  function getWorkbook() {
    return app.ActiveWorkbook || (app.Workbooks && app.Workbooks.Item(1)) || app;
  }

  function getSheet(sheetId) {
    const wb = getWorkbook();
    const sheets = wb.Worksheets || wb.Sheets || app.Sheets;
    if (sheetId !== undefined && sheetId !== null && sheetId !== '') {
      // sheetId 为工作表索引（1-based）
      const idx = Number(sheetId);
      for (let i = 1; i <= sheets.Count; i++) {
        const s = sheets.Item(i);
        if (Number(s.Index) === idx) return s;
      }
      throw new Error('未找到工作表索引 ' + idx);
    }
    return wb.ActiveSheet || (sheets.Count ? sheets.Item(1) : null);
  }

  function safeText(v) {
    if (v === null || v === undefined) return '';
    return String(v);
  }

  function toNum(v, def) {
    const n = Number(v);
    return Number.isFinite(n) ? n : def;
  }

  function out(obj) {
    return JSON.stringify(obj);
  }

  try {
    if (cmd === 'ping') {
      return out({ ok: true, engine: 'AirScript', linkOpened: !!argv.link });
    }

    if (cmd === 'sheets') {
      const wb = getWorkbook();
      const sheets = wb.Worksheets || wb.Sheets || app.Sheets;
      const list = [];
      for (let i = 1; i <= sheets.Count; i++) {
        const s = sheets.Item(i);
        let ur = null;
        try {
          ur = s.UsedRange;
        } catch (e) {
          ur = null;
        }
        const maxRow = ur ? toNum(ur.RowEnd, 0) : 0;
        const maxCol = ur ? toNum(ur.ColumnEnd, 0) : 0;
        list.push({
          sheetId: Number(s.Index) || i,
          name: safeText(s.Name),
          index: i,
          hidden: s.Visible === false,
          empty: !ur || (maxRow <= 0 && maxCol <= 0),
          maxRow: maxRow,
          maxCol: maxCol,
          activeArea: ur ? {
            row_from: toNum(ur.Row, 1) - 1,
            row_to: toNum(ur.RowEnd, 1) - 1,
            col_from: toNum(ur.Column, 1) - 1,
            col_to: toNum(ur.ColumnEnd, 1) - 1
          } : null
        });
      }
      return out({ ok: true, sheets: list });
    }

    if (cmd === 'range') {
      const sheet = getSheet(argv.sheetId);
      if (!sheet) throw new Error('找不到工作表');
      const rFrom = Math.max(0, toNum(argv.rowFrom, 0));
      const rTo = Math.max(rFrom, toNum(argv.rowTo, rFrom));
      const cFrom = Math.max(0, toNum(argv.colFrom, 0));
      const cTo = Math.max(cFrom, toNum(argv.colTo, cFrom));
      const cells = [];
      for (let r = rFrom; r <= rTo; r++) {
        for (let c = cFrom; c <= cTo; c++) {
          let text = '';
          try {
            text = safeText(sheet.Cells(r + 1, c + 1).Text);
          } catch (e) {
            text = '';
          }
          let original = text;
          try {
            const v = sheet.Cells(r + 1, c + 1).Value2;
            if (v !== null && v !== undefined) original = safeText(v);
          } catch (e) {
            /* 保留 text */
          }
          if (text !== '' || original !== '') {
            cells.push({ row: r, col: c, row_from: r, col_from: c, text: text, original: original });
          }
        }
      }
      return out({ ok: true, cells: cells });
    }

    if (cmd === 'update') {
      const sheet = getSheet(argv.sheetId);
      if (!sheet) throw new Error('找不到工作表');
      const items = Array.isArray(argv.cells) ? argv.cells : [];
      let written = 0;
      for (const it of items) {
        const r = toNum(it.row, -1);
        const c = toNum(it.col, -1);
        if (r < 0 || c < 0) continue;
        const val = it.value !== undefined ? it.value : it.formula;
        sheet.Cells(r + 1, c + 1).Value = val;
        written++;
      }
      return out({ ok: true, written: written });
    }

    return out({ ok: false, error: '未知命令：' + cmd });
  } catch (err) {
    return out({ ok: false, error: err && err.message ? err.message : String(err) });
  }
}
main();
`;

module.exports = { AIRSCRIPT_SOURCE };
