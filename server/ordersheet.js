// Classification: CONFIDENTIAL
// Builds the .xlsx order sheet: one row per SKC, one column per size, SUMWON house style
// (black header row, white bold Helvetica, grey banding). First tab is a summary.

import ExcelJS from 'exceljs';

const FONT = 'Helvetica';
const BLACK = 'FF000000';
const WHITE = 'FFFFFFFF';
const BAND = 'FFF2F2F2';

export async function buildOrderSheet({ order, account, catalogue, rrpCurrency }) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'SUMWON Wholesale Catalogue';
  wb.created = new Date();

  // Group lines by SKC, sizes in catalogue order.
  const bySkc = new Map();
  for (const l of order.lines) {
    if (!bySkc.has(l.skc)) bySkc.set(l.skc, { skc: l.skc, sizes: new Map(), unit_price: l.unit_price });
    bySkc.get(l.skc).sizes.set(l.size, (bySkc.get(l.skc).sizes.get(l.size) || 0) + Number(l.qty));
  }
  const sizeOrder = [];
  for (const g of bySkc.values()) {
    const p = catalogue.bySkc.get(g.skc);
    const known = p ? p.sizes.map((s) => s.size) : [...g.sizes.keys()];
    for (const s of known) if (g.sizes.has(s) && !sizeOrder.includes(s)) sizeOrder.push(s);
    for (const s of g.sizes.keys()) if (!sizeOrder.includes(s)) sizeOrder.push(s);
  }

  const totalUnits = order.lines.reduce((a, l) => a + Number(l.qty), 0);
  const priced = order.lines.every((l) => l.unit_price != null && l.unit_price !== '');
  const totalValue = priced ? order.lines.reduce((a, l) => a + Number(l.qty) * Number(l.unit_price), 0) : null;

  // ---- Summary tab -----------------------------------------------------------
  const sum = wb.addWorksheet('Summary', { views: [{ showGridLines: false }] });
  sum.columns = [{ width: 26 }, { width: 48 }];
  sum.addRow(['SUMWON STUDIOS · WHOLESALE ORDER SHEET']).font = { name: FONT, bold: true, size: 14 };
  sum.addRow(['CONFIDENTIAL']).font = { name: FONT, size: 9, color: { argb: 'FF6B6B6B' } };
  sum.addRow([]);
  const info = [
    ['Order reference', order.order_id],
    ['Status', order.status || 'Draft'],
    ['Account', account.company || account.email],
    ['Region', account.region || ''],
    ['Date', new Date(order.created_at || Date.now()).toLocaleDateString('en-GB')],
    ['Stock snapshot', order.snapshot_dt || catalogue.snapshotDt || ''],
    ['SKCs', bySkc.size],
    ['Units', totalUnits],
    ['Order value', totalValue == null ? 'Price on request' : `${order.currency || ''} ${totalValue.toFixed(2)}`.trim()],
    ['Notes', order.notes || ''],
  ];
  for (const [k, v] of info) {
    const r = sum.addRow([k, v]);
    r.getCell(1).font = { name: FONT, bold: true };
    r.getCell(2).font = { name: FONT };
  }

  // ---- Order lines tab ---------------------------------------------------------
  const ws = wb.addWorksheet('Order', { views: [{ state: 'frozen', ySplit: 1 }] });
  const head = ['Image', 'SKC', 'SPU', 'Brand', 'Style', 'Colour', 'Category', ...sizeOrder, 'Units',
    `RRP${rrpCurrency ? ` (${rrpCurrency})` : ''}`, `WSP${order.currency ? ` (${order.currency})` : ''}`, 'Line value'];
  ws.addRow(head);
  ws.getRow(1).eachCell((c) => {
    c.font = { name: FONT, bold: true, color: { argb: WHITE }, size: 10 };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BLACK } };
    c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  });
  ws.getRow(1).height = 22;
  ws.columns = head.map((h, i) => ({ width: i === 0 ? 40 : i === 4 ? 44 : i < 7 ? 18 : 9 }));

  let i = 0;
  for (const g of bySkc.values()) {
    const p = catalogue.bySkc.get(g.skc) || {};
    const units = [...g.sizes.values()].reduce((a, b) => a + b, 0);
    const wsp = g.unit_price == null || g.unit_price === '' ? null : Number(g.unit_price);
    const row = ws.addRow([
      p.image_url ? { text: 'View image', hyperlink: p.image_url } : '',
      g.skc, p.spu || '', p.brand || '', p.title || '', p.colour || '', p.category_3 || '',
      ...sizeOrder.map((s) => g.sizes.get(s) || null),
      units, p.rrp ?? null, wsp, wsp == null ? null : units * wsp,
    ]);
    row.eachCell({ includeEmpty: true }, (c, col) => {
      c.font = { name: FONT, size: 10, ...(col === 1 && p.image_url ? { color: { argb: 'FF0B57D0' }, underline: true } : {}) };
      if (i % 2 === 1) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BAND } };
      if (col > 7) c.alignment = { horizontal: 'center' };
    });
    i++;
  }
  const totalRow = ws.addRow(['Total', '', '', '', '', '', '',
    ...sizeOrder.map((s) => order.lines.filter((l) => l.size === s).reduce((a, l) => a + Number(l.qty), 0)),
    totalUnits, null, null, totalValue]);
  totalRow.eachCell({ includeEmpty: true }, (c, col) => {
    c.font = { name: FONT, bold: true, size: 10 };
    c.border = { top: { style: 'thin', color: { argb: BLACK } } };
    if (col > 7) c.alignment = { horizontal: 'center' };
  });
  const n = head.length;
  for (const col of [n - 2, n - 1, n]) ws.getColumn(col).numFmt = '#,##0.00';

  return wb.xlsx.writeBuffer();
}
