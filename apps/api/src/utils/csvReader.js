const fs = require('fs');
const zlib = require('zlib');
const { pipeline } = require('stream');

// Reads a CSV file of any size row by row: quotes, line breaks inside quotes,
// comma, semicolon or tab, UTF-8 or UTF-16 (Excel's "Unicode text"), also as .gz.

// Whole letters are pasted into some notes (64,000 characters in Bengaluru's file).
const MAX_CELL = 1_000_000;
const MAX_COLUMNS = 200;

class CsvError extends Error {}

const startOf = async (file) => {
  const handle = await fs.promises.open(file);
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(4), 0, 4, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
};

const separatorOf = (line) => {
  const bare = line.replace(/"[^"]*"/g, '');
  const count = (character) => bare.split(character).length;
  return [',', ';', '\t'].reduce((best, item) => (count(item) > count(best) ? item : best), ',');
};

/** Yields { line, cells } for each row that is not empty. `line` is the line it starts on. */
async function* readCsv(file) {
  const start = await startOf(file);
  if (start[0] === 0x50 && start[1] === 0x4b) throw new CsvError('This is an Excel file (.xlsx). Open it and save it as CSV.');
  if (start[0] === 0xd0 && start[1] === 0xcf) throw new CsvError('This is an old Excel file (.xls). Open it and save it as CSV.');
  if (start[0] === 0x25 && start[1] === 0x50) throw new CsvError('This is a PDF. A CSV file is needed.');

  let stream = fs.createReadStream(file, { highWaterMark: 256 * 1024 });
  if (start[0] === 0x1f && start[1] === 0x8b) {
    const source = stream;
    stream = zlib.createGunzip();
    pipeline(source, stream, () => {}); // a broken file surfaces while reading below
  }
  const decoder = new TextDecoder(start[0] === 0xff && start[1] === 0xfe ? 'utf-16le' : 'utf-8');

  let separator = null;
  let head = '';
  let cells = [];
  let cell = '';
  let quoted = false; // inside quotes
  let quoteSeen = false; // a quote inside quotes: the end, or the first of two
  let line = 1;
  let rowLine = 1;
  const rows = [];

  const endCell = () => {
    cells.push(cell.trim());
    cell = '';
    if (cells.length > MAX_COLUMNS) throw new CsvError(`Line ${rowLine} has more than ${MAX_COLUMNS} columns. Is this a CSV file?`);
  };
  const endRow = () => {
    endCell();
    if (cells.some((value) => value !== '')) rows.push({ line: rowLine, cells });
    cells = [];
  };
  const take = (text) => {
    for (let i = 0; i < text.length; i += 1) {
      const character = text[i];
      if (quoted) {
        if (quoteSeen) {
          quoteSeen = false;
          if (character === '"') {
            cell += '"';
            continue;
          }
          quoted = false; // and handle this character below
        } else if (character === '"') {
          quoteSeen = true;
          continue;
        } else {
          if (character === '\n') line += 1;
          cell += character;
          if (cell.length > MAX_CELL) throw new CsvError(`A quotation mark on line ${rowLine} is never closed.`);
          continue;
        }
      }
      if (character === '"' && cell.trim() === '') {
        quoted = true;
        cell = '';
      } else if (character === separator) endCell();
      else if (character === '\n') {
        endRow();
        line += 1;
        rowLine = line;
      } else if (character !== '\r') cell += character;
    }
  };

  try {
    for await (const chunk of stream) {
      let text = decoder.decode(chunk, { stream: true });
      if (separator === null) {
        head += text;
        if (!head.includes('\n') && head.length < 100_000) continue;
        head = head.replace(/^\uFEFF/, '');
        if (head.includes('\u0000')) throw new CsvError('This is not a text file. A CSV file is needed.');
        separator = separatorOf(head.split('\n')[0]);
        text = head;
        head = '';
      }
      take(text);
      while (rows.length) yield rows.shift();
    }
  } catch (error) {
    if (['Z_DATA_ERROR', 'Z_BUF_ERROR', 'ERR_STREAM_PREMATURE_CLOSE'].includes(error.code)) throw new CsvError('The file is damaged. Download it again.');
    throw error;
  }
  const rest = (separator === null ? head.replace(/^\uFEFF/, '') : '') + decoder.decode();
  if (separator === null) separator = separatorOf(rest.split('\n')[0]);
  take(rest);
  if (quoted && !quoteSeen) throw new CsvError(`A quotation mark on line ${rowLine} is never closed.`);
  if (cell || cells.length) endRow();
  yield* rows;
}

module.exports = { CsvError, readCsv };
