const test = require('node:test');
const assert = require('node:assert/strict');
const { toCsvRow } = require('../../src/utils/csv');

test('plain values, empty values and numbers', () => {
  assert.equal(toCsvRow(['Pothole', null, undefined, '', 0, 12.5, NaN]), 'Pothole,,,,0,12.5,\r\n');
});

test('commas, quotes and line breaks are quoted', () => {
  assert.equal(toCsvRow(['a,b', 'say "hi"', 'two\nlines']), '"a,b","say ""hi""","two\nlines"\r\n');
});

test('text that a spreadsheet would run as a formula is defused', () => {
  assert.equal(toCsvRow(['=HYPERLINK("http://evil.example")']), `"'=HYPERLINK(""http://evil.example"")"\r\n`);
  for (const text of ['+91 98765', '-1+1', '@SUM(A1)', '\tx']) assert.equal(toCsvRow([text])[0], "'", text);
  assert.equal(toCsvRow([-77.5]), '-77.5\r\n', 'real negative numbers stay numbers');
});
