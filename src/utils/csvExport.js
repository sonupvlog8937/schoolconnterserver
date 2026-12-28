const XLSX = require('xlsx');

function rowsToCsvBuffer(rows, sheetName = 'Export') {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  return XLSX.write(wb, { type: 'buffer', bookType: 'csv' });
}

function rowsToXlsxBuffer(rows, sheetName = 'Export') {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

function parseSpreadsheetBuffer(buffer) {
  const wb = XLSX.read(buffer, { type: 'buffer' });
  const firstSheet = wb.SheetNames[0];
  if (!firstSheet) return [];
  return XLSX.utils.sheet_to_json(wb.Sheets[firstSheet], { defval: '' });
}

module.exports = { rowsToCsvBuffer, rowsToXlsxBuffer, parseSpreadsheetBuffer };
