'use strict';

/** 生成一份已填写的演示模板，用于界面验收：node scripts/prep-ui-demo.js */
const path = require('path');
const fs = require('fs');
const ExcelJS = require('exceljs');
const { generateTemplateFile } = require('../src/main/templateService');
const { buildSeedScheme } = require('../src/shared/seed');

(async () => {
  const outDir = path.join(__dirname, '..', '_ui');
  fs.mkdirSync(outDir, { recursive: true });
  const scheme = buildSeedScheme();
  const filePath = path.join(outDir, '填好的演示模板.xlsx');
  await generateTemplateFile({ scheme, startDate: '2026-12-23', endDate: '2026-12-24', filePath });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(filePath);
  const ws = wb.getWorksheet('填报数据');
  ws.getCell('C2').value = 1234.5;
  ws.getCell('C3').value = 2000;
  // C4 留空，验证“空白跳过”
  ws.getCell('C5').value = 88.8;
  ws.getCell('C6').value = 100;
  ws.getCell('C7').value = 200;
  ws.getCell('C8').value = 300;
  ws.getCell('C9').value = 400;
  await wb.xlsx.writeFile(filePath);
  console.log(filePath);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
