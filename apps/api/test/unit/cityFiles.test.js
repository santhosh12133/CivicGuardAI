const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
require('../helpers/env');
const { CsvError, readCsv } = require('../../src/utils/csvReader');
const { ROWS, RowError, hideContacts, readCategory, readDate, readHeader } = require('../../src/services/cityFiles');

// Files as offices really send them: other separators, odd dates, wrong places.

const write = (content) => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'csv-')), 'file.csv');
  fs.writeFileSync(file, content);
  return file;
};
const rows = async (content) => {
  const all = [];
  for await (const row of readCsv(write(content))) all.push(row);
  return all;
};
const cells = async (content) => (await rows(content)).map((row) => row.cells);

test('CSV: quotes, line breaks, separators and encodings', async () => {
  assert.deepEqual(await cells('a,b\r\n"1, one","say ""hi"""\n'), [['a', 'b'], ['1, one', 'say "hi"']]);
  assert.deepEqual(await cells('a;b\n1;2,5'), [['a', 'b'], ['1', '2,5']]);
  assert.deepEqual(await cells('\uFEFFa\tb\nಗುಂಡಿ\t2'), [['a', 'b'], ['ಗುಂಡಿ', '2']]);
  assert.deepEqual(await cells(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('a\tb\nx\ty', 'utf16le')])), [['a', 'b'], ['x', 'y']]);
  assert.deepEqual(await cells(zlib.gzipSync('a,b\n1,2')), [['a', 'b'], ['1', '2']]);
  assert.deepEqual((await rows('a,b\n"x\ny",1\n\n\nz,2')).map((row) => row.line), [1, 2, 6]);
  assert.deepEqual(await cells(''), []);
});

test('CSV: files that are something else are refused in plain words', async () => {
  await assert.rejects(rows(Buffer.from([0x50, 0x4b, 3, 4, 0, 0])), (error) => error instanceof CsvError && /Excel/.test(error.message));
  await assert.rejects(rows('%PDF-1.4 ...'), /PDF/);
  await assert.rejects(rows(Buffer.from([1, 0, 0, 0, 10, 0, 0])), /not a text file/);
  await assert.rejects(rows('a,b\n"never closed,1\n2,3'), /line 2 is never closed/);
  await assert.rejects(rows(Buffer.concat([zlib.gzipSync(Array.from({ length: 500 }, (_, i) => `${i},${i * 7919}`).join('\n')).subarray(0, 400)])), /damaged/);
});

test('dates: day before month, months in words, nothing impossible', () => {
  assert.equal(readDate('2025-08-29 08:51:51'), '2025-08-29');
  assert.equal(readDate('05/08/2025'), '2025-08-05');
  assert.equal(readDate('5-8-25'), '2025-08-05');
  assert.equal(readDate('29 Aug 2025'), '2025-08-29');
  assert.equal(readDate('29-August-2025 10:00'), '2025-08-29');
  for (const wrong of ['31/02/2025', '2025-13-01', 'yesterday', '', '12/2025', '29 Xyz 2025']) assert.equal(readDate(wrong), null, wrong);
});

const HEADER = ['Complaint ID', 'Category', 'Sub Category', 'Grievance Date', 'Status', 'Closed On', 'Ward Name', 'Latitude', 'Longitude', 'Staff Remarks', 'Staff Name'];
const complaint = (values) => {
  const base = { 'Complaint ID': '1', 'Sub Category': 'Potholes', 'Grievance Date': '2025-08-01', Status: 'Closed', 'Closed On': '2025-08-05', 'Ward Name': 'Bellandur', ...values };
  const { columns } = readHeader('complaints', HEADER);
  return ROWS.complaints((field) => (columns[field] === undefined ? '' : base[HEADER[columns[field]]] || ''), '2026-12-25');
};
const refused = (values, reason) => assert.throws(() => complaint(values), (error) => error instanceof RowError && error.message === reason);

test('a good row', () => {
  const row = complaint({ Latitude: '12.93', Longitude: '77.68', 'Staff Remarks': 'attended' });
  assert.deepEqual([row.ref, row.category, row.closed, row.closed_on, row.latitude, row.note], ['1', 'pothole', true, '2025-08-05', 12.93, 'attended']);
  assert.equal('staff_name' in row, false);
  // An open complaint has no closing note yet.
  assert.deepEqual([complaint({ Status: 'ReOpen' }).closed, complaint({ Status: 'ReOpen', 'Staff Remarks': 'x' }).note], [false, null]);
});

test('rows with a wrong date or place are refused with the reason', () => {
  refused({ 'Complaint ID': '' }, 'No complaint number');
  refused({ 'Grievance Date': '1900-01-01' }, 'Wrong date of the complaint: before 2000');
  refused({ 'Grievance Date': '2048-10-01' }, 'Wrong date of the complaint: in the future');
  refused({ 'Grievance Date': 'soon' }, 'Wrong date of the complaint: not a date');
  refused({ 'Closed On': '2025-07-01' }, 'Wrong closing date: before the complaint');
  refused({ Latitude: '77.68', Longitude: '12.93' }, 'Wrong place: latitude and longitude are swapped');
  refused({ Latitude: '28.6', Longitude: '77.2' }, 'Wrong place: outside the city');
  refused({ Latitude: '12.9', Longitude: 'east' }, 'Wrong place: the position is not two numbers');
  refused({ 'Ward Name': '' }, 'No place: neither ward, address nor position');
});

test('0,0 means unknown, and property papers are not repairs', () => {
  assert.equal(complaint({ Latitude: '0', Longitude: '0.0' }).latitude, null);
  assert.equal(complaint({ 'Sub Category': 'Khata transfer', Category: 'Revenue Department' }), null);
});

test('another city has other limits', () => {
  process.env.CITY_BOUNDS = '18.4,73.7,18.7,74.0';
  assert.equal(complaint({ Latitude: '18.52', Longitude: '73.85' }).latitude, 18.52);
  refused({ Latitude: '12.93', Longitude: '77.68' }, 'Wrong place: outside the city');
  delete process.env.CITY_BOUNDS;
});

test('columns are found by their heading; what is missing is named', () => {
  const { used, ignored } = readHeader('complaints', HEADER);
  assert.equal(used.note, 'Staff Remarks');
  assert.deepEqual(ignored, ['Staff Name']);
  assert.throws(() => readHeader('complaints', ['a', 'b']), /complaint number; date of the complaint; status; category; ward, address or position/);
  assert.throws(() => readHeader('rain', ['Date']), /rain in mm/);
});

test('phone numbers and addresses in notes are not kept', () => {
  assert.equal(hideContacts('call Ravi 98450 12345 or o8023442273'), 'call Ravi [number removed] or [number removed]');
  assert.equal(hideContacts('contact+91-9845012345 a.b@bbmp.gov.in'), 'contact[number removed] [email removed]');
  assert.equal(hideContacts('same as 20693550'), 'same as 20693550');
});

test('kinds of problems', () => {
  assert.equal(readCategory('Street Light Not Working'), 'streetlight');
  assert.equal(readCategory('Road side drains'), 'drainage');
  assert.equal(readCategory('Garbage dump'), 'garbage');
  assert.equal(readCategory('streetlight'), 'streetlight');
  assert.equal(readCategory('Marriage certificate'), null);
});

test('contractor works: the liability from a date or from years', () => {
  const header = ['Job Code', 'Contractor', 'Completion Date', 'DLP years', 'Road'];
  const { columns } = readHeader('works', header);
  const work = (values) => ROWS.works((field) => (columns[field] === undefined ? '' : values[columns[field]] || ''), '2026-12-25');
  assert.equal(work(['J1', 'Example Constructions', '15/06/2025', '2', 'MG Road']).liable_until, '2027-06-15');
  assert.throws(() => work(['J1', 'Example Constructions', '15/06/2025', '200', '']), /years are not a number/);
  assert.throws(() => work(['J1', '', '15/06/2025', '2', '']), /No contractor/);
});
