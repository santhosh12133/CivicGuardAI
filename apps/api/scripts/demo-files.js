#!/usr/bin/env node
// Writes sample files to show CivicFix with (docs/product/demo.md). Everything
// in them is invented, and marked "Sample". The dates end today, so make them
// on the day of the demo:
//
//   npm run demo-files -- /path/to/folder
const fs = require('fs');
const path = require('path');

const DAY = 86_400_000;
const today = new Date().toISOString().slice(0, 10);
const daysAgo = (n) => new Date(Date.parse(today) - Math.round(n) * DAY).toISOString().slice(0, 10);

// The same files for the same day, whoever makes them.
let state = 20261225;
const random = () => {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (list) => list[Math.floor(random() * list.length)];
const csv = (rows) => `${rows.map((row) => row.map((cell) => (/[",\n]/.test(String(cell)) ? `"${String(cell).replace(/"/g, '""')}"` : cell)).join(',')).join('\r\n')}\r\n`;

const WARDS = ['Sample Ward A', 'Sample Ward B', 'Sample Ward C', 'Sample Ward D', 'Sample Ward E'];
const CONTRACTORS = ['Sample Constructions', 'Example Roadworks', 'Demo Infra'];
const NOTES = [
  'Pothole filled with cold mix and levelled', 'attended and repaired', 'work completed', 'ಕೆಲಸ ಪೂರ್ಣಗೊಂಡಿದೆ', 'closed', '.', 'Action will be taken',
  'Tender under process', 'ಕೆಲಸ ಪ್ರಗತಿಯಲ್ಲಿದೆ', 'This comes under BWSSB', 'Forwarded to BESCOM', 'location not found',
];

const HEAD = ['Complaint ID', 'Sub Category', 'Grievance Date', 'Status', 'Closed On', 'Ward Name', 'Location', 'Latitude', 'Longitude', 'Remarks', 'Staff Name', 'Contractor', 'Job Code'];
const complaints = [];
let number = 900000;
const spots = Array.from({ length: 420 }, (_, n) => ({
  n, kind: random() < 0.75 ? 'Potholes' : 'Storm water drain', ward: WARDS[Math.floor((n * WARDS.length) / 420)],
  lat: 12.9 + Math.floor(n / 21) * 0.0025, lon: 77.58 + (n % 21) * 0.0025, weak: random() ** 2.5, contractor: pick(CONTRACTORS),
}));
for (const spot of spots) {
  // A weak spot is reported again and again, most of all in the rainy months.
  let age = 1700 + random() * 60;
  while (age > 0) {
    const filed = daysAgo(age);
    const month = Number(filed.slice(5, 7));
    const took = 3 + random() * 12;
    if (age - took < 1) break;
    complaints.push([
      `SAMPLE-${(number += 1)}`, spot.kind, filed, 'Closed', daysAgo(age - took), spot.ward, `Sample Road ${spot.n + 1}`, spot.lat.toFixed(6), spot.lon.toFixed(6),
      pick(NOTES), 'Sample Name', random() < 0.6 ? spot.contractor : '', random() < 0.6 ? `SAMPLE-JOB-${spot.n + 1}` : '',
    ]);
    const wet = month >= 6 && month <= 10 ? 0.5 : 1;
    age -= took + (random() < 0.15 + 0.75 * spot.weak ? 10 + random() * 75 * wet : 120 + random() * 260);
  }
}
// The cases of the walk-through, easy to find by their number.
const show = (id, note, more = {}) => {
  const row = { kind: 'Potholes', filed: 24, closed: 20, ward: WARDS[0], place: 'Sample Main Road', lat: 12.8921, lon: 77.5921, contractor: '', job: '', ...more };
  complaints.push([`SAMPLE-${id}`, row.kind, daysAgo(row.filed), 'Closed', daysAgo(row.closed), row.ward, row.place, row.lat, row.lon, note, 'Sample Name', row.contractor, row.job]);
};
show('1', 'Tender in process, work will start soon');
show('2', 'This complaint comes under BWSSB. Call 9845012345', { kind: 'Storm water drain', place: 'Sample Market Road', lat: 12.8925, lon: 77.594 });
show('3', 'ಸದರಿ ದೂರು ನಮ್ಮ ವ್ಯಾಪ್ತಿಗೆ ಒಳಪಡುವುದಿಲ್ಲ', { place: 'Sample Temple Road', lat: 12.8929, lon: 77.596 });
show('4', 'attended and repaired', { place: 'Sample School Road', lat: 12.8933, lon: 77.598, contractor: 'Sample Constructions', job: 'SAMPLE-JOB-SCHOOL' });
show('4-BEFORE', 'attended and repaired', { place: 'Sample School Road', lat: 12.8933, lon: 77.598, contractor: 'Sample Constructions', filed: 190, closed: 182 });
// Rows that must be refused.
complaints.push(['SAMPLE-WRONG-DATE', 'Potholes', '2048-01-10', 'Closed', '', WARDS[0], 'Sample Road', 12.9, 77.6, 'closed', '', '', '']);
complaints.push(['SAMPLE-WRONG-PLACE', 'Potholes', daysAgo(30), 'Closed', daysAgo(25), WARDS[0], 'Sample Road', 77.6, 12.9, 'closed', '', '', '']);

const works = [['Job Code', 'Contractor', 'Work', 'Ward', 'Location', 'Latitude', 'Longitude', 'Completed on', 'Liable until']];
works.push(['SAMPLE-JOB-SCHOOL', 'Sample Constructions', 'Road asphalting', WARDS[0], 'Sample School Road', 12.8933, 77.598, daysAgo(400), daysAgo(-330)]);
for (const spot of spots.filter((item) => item.n % 3 === 0)) {
  const done = 200 + random() * 700;
  works.push([`SAMPLE-JOB-${spot.n + 1}`, spot.contractor, 'Road asphalting', spot.ward, `Sample Road ${spot.n + 1}`, spot.lat.toFixed(6), spot.lon.toFixed(6), daysAgo(done), daysAgo(done - 730)]);
}

const FILES = {
  'SAMPLE-1-complaints.csv': [HEAD, ...complaints.sort((a, b) => (a[2] < b[2] ? -1 : 1))],
  'SAMPLE-2-contractor-works.csv': works,
  'SAMPLE-3-residents-answers.csv': [['Complaint No', 'Is it fixed', 'Called on'], ['SAMPLE-4', 'No', daysAgo(2)]],
  'SAMPLE-4-schools.csv': [['Name', 'Latitude', 'Longitude'], ['Sample Government School', 12.8936, 77.5983], ['Sample Primary School', 12.9102, 77.6004]],
};

const folder = process.argv[2];
if (!folder) {
  console.error('Name a folder: npm run demo-files -- /path/to/folder');
  process.exit(1);
}
fs.mkdirSync(folder, { recursive: true });
for (const [name, rows] of Object.entries(FILES)) {
  fs.writeFileSync(path.join(folder, name), `\uFEFF${csv(rows)}`);
  console.log(`${name}: ${rows.length - 1} rows`);
}
