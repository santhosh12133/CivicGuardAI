// CSV that opens correctly, and safely, in Excel, Google Sheets and LibreOffice.

// Tells Excel the file is UTF-8, so Kannada, Hindi and ₹ survive.
const CSV_BOM = '\uFEFF';

// Reports are written by the public. Text that starts like a formula would be
// run by a spreadsheet, so it gets a leading apostrophe.
const FORMULA_START = /^[=+\-@\t\r]/;

const toCell = (value) => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  let text = String(value);
  if (FORMULA_START.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

const toCsvRow = (values) => `${values.map(toCell).join(',')}\r\n`;

module.exports = { CSV_BOM, toCsvRow };
