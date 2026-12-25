const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { startTestServer } = require('../helpers/server');
const { startHelper } = require('../helpers/helperService');
const { makePhoto } = require('../helpers/photos');
const {
  AuditEntry, CityImport, CityRecord, Handover, Issue, IssueUpdate, Photo, Place, RainDay, RepairCheck, RiskCheck, RiskModel, Setting, SiteVisit, Work, sequelize,
} = require('../../src/models');
const imports = require('../../src/services/cityImports');
const { comparisonsDone } = require('../../src/services/comparisons');
const { refreshReasons } = require('../../src/services/checkList');
const { hideInStoredPhotos } = require('../../src/services/privacy');
const { fetchRain, planRainVisits } = require('../../src/services/rain');
const { refreshUrgency } = require('../../src/services/urgency');
const { findPhoto, photoNameFromUrl } = require('../../src/utils/photoStore');
const { pruneOrphanUploads } = require('../../src/utils/orphanUploads');
const risk = require('../../src/services/risk');
require('../../src/services/maintenance'); // what follows from a new file

// The city's own files, and everything that follows from them.

let api;
let admin;
let staff;
let citizen;
let photo;

const DAY = 86_400_000;
const inDays = (days) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
const call = (method, path, who, json) => api.request(method, path, { token: who?.token, json });
const ok = (reply, status = 200) => {
  assert.equal(reply.status, status, JSON.stringify(reply.body).slice(0, 400));
  return reply.body;
};

before(async () => {
  api = await startTestServer();
  admin = await api.createUser('admin');
  staff = await api.createUser('staff');
  citizen = await api.createUser('citizen');
  photo = await makePhoto({ bare: true });
});
after(async () => { await api.close(); });
beforeEach(async () => {
  for (const model of [SiteVisit, Handover, CityRecord, CityImport, Work, Place, RainDay, RiskModel, RiskCheck, Setting, IssueUpdate, Issue, AuditEntry]) await model.destroy({ where: {} });
});

const send = async (kind, content, { who = admin, name = 'file.csv', query = '' } = {}) => {
  const form = new FormData();
  if (content !== null) form.append('file', new Blob([content], { type: 'text/csv' }), name);
  const reply = await api.request('POST', `/api/city/imports?kind=${kind}${query}`, { token: who?.token, form });
  await imports.importsDone();
  return reply;
};
const read = async (kind, content, options) => {
  const job = ok(await send(kind, content, options), 202);
  return ok(await call('GET', `/api/city/imports/${job.id}`, admin));
};
const HEAD = 'Complaint ID,Sub Category,Grievance Date,Status,Closed On,Ward Name,Location,Latitude,Longitude,Remarks,Staff Name,Contractor,Job Code\n';
const line = (ref, fields = {}) => {
  const row = { kind: 'Potholes', filed: inDays(-60), status: 'Closed', closed: inDays(-50), ward: 'Bellandur', place: '5th Main', lat: '12.93', lon: '77.68', note: 'attended', person: 'R Kumar', contractor: '', job: '', ...fields };
  return `${[ref, row.kind, row.filed, row.status, row.closed, row.ward, row.place, row.lat, row.lon, `"${row.note}"`, row.person, row.contractor, row.job].join(',')}\n`;
};
const list = async (query = '', who = staff) => ok(await call('GET', `/api/city/records${query}`, who));
const recordOf = (ref) => CityRecord.findOne({ where: { ref } });
const visit = (id, fields, { who = staff, image = photo } = {}) => {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, String(value));
  if (image) form.append('image', new Blob([image], { type: 'image/jpeg' }), 'visit.jpg');
  return api.request('POST', `/api/city/records/${id}/visits`, { token: who?.token, form });
};

const handover = (id, action, fields = {}, { who = staff, image = null } = {}) => {
  if (action !== 'confirm') return call('POST', `/api/city/records/${id}/handover${action ? `/${action}` : ''}`, who, fields);
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  if (image) form.append('image', new Blob([image], { type: 'image/jpeg' }), 'repaired.jpg');
  return api.request('POST', `/api/city/records/${id}/handover/confirm`, { token: who?.token, form });
};

// ---------------------------------------------------------------- files

test('a complaints file: good rows are kept, wrong ones refused with the reason, names never stored', async () => {
  const job = await read('complaints', HEAD
    + line('1', { note: 'This complaint comes under BWSSB. Call Ravi 9845012345' })
    + line('2', { note: 'will be attended soon' })
    + line('3', { filed: '2048-10-01' })
    + line('4', { lat: '77.68', lon: '12.93' })
    + line('5', { kind: 'Khata transfer' })
    + line('6', { status: 'Registered', closed: '', note: '' }));
  assert.deepEqual([job.status, job.rows_read, job.added, job.skipped, job.refused], ['done', 6, 3, 1, 2]);
  assert.deepEqual(job.refused_reasons, { 'Wrong date of the complaint: in the future': 1, 'Wrong place: latitude and longitude are swapped': 1 });
  assert.deepEqual(job.columns_ignored, ['Staff Name']);
  assert.equal(job.creator.name, admin.user.name);

  const csv = await call('GET', `/api/city/imports/${job.id}/refused.csv`, staff);
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  assert.match(csv.body, /4,3,Wrong date of the complaint: in the future\r\n5,4,Wrong place/);

  const [first, second] = await list();
  assert.deepEqual([first.ref, first.check_reason, second.ref, second.check_reason], ['2', 'still_to_do', '1', 'other_agency']);
  assert.equal(second.note, 'This complaint comes under BWSSB. Call Ravi [number removed]');
  assert.ok(!JSON.stringify(await CityRecord.findAll({ raw: true })).includes('R Kumar'));
  assert.equal(await AuditEntry.count({ where: { action: 'city.file_read' } }), 1);
});

test('the same file again changes nothing; a newer one updates, and keeps what staff decided', async () => {
  const file = HEAD + line('1', { note: 'closed' }) + line('2');
  await read('complaints', file);
  assert.deepEqual([(await read('complaints', file)).added, (await read('complaints', file)).unchanged], [0, 2]);
  const { id } = await recordOf('1');
  ok(await call('POST', `/api/city/records/${id}/decision`, staff, { decision: 'rejected', reason: 'Seen myself: repaired' }));
  const job = await read('complaints', HEAD + line('1', { note: 'work will start soon' }));
  assert.deepEqual([job.added, job.updated], [0, 1]);
  const record = await recordOf('1');
  assert.deepEqual([record.reading, record.decision, record.id], ['still_to_do', 'rejected', id]);
});

test('a file that is not right says so, and leaves nothing behind', async () => {
  const failed = async (content, pattern, name) => {
    const job = await read('complaints', content, { name });
    assert.equal(job.status, 'failed');
    assert.match(job.error, pattern);
  };
  await failed('', /empty/);
  await failed('a,b\n1,2\n', /must name the columns/);
  await failed(Buffer.from('PK\u0003\u0004xxxx'), /Excel file/, 'complaints.xlsx');
  assert.equal((await send('complaints', null)).status, 400);
  assert.equal((await send('something', 'a')).status, 400);
  assert.equal(await CityRecord.count(), 0);
});

test('only admins send files and change rules, staff may look, nobody else', async () => {
  assert.equal((await send('complaints', HEAD, { who: staff })).status, 403);
  assert.equal((await call('PUT', '/api/city/note-rules', staff, { text: '' })).status, 403);
  assert.equal((await call('POST', '/api/city/risk/learn', staff)).status, 403);
  for (const path of ['records', 'summary', 'imports', 'wards', 'contractors', 'rain', 'risk', 'note-rules', 'restore-tests', 'works?latitude=12.9&longitude=77.6']) {
    assert.equal((await call('GET', `/api/city/${path}`)).status, 401, path);
    assert.equal((await call('GET', `/api/city/${path}`, citizen)).status, 403, path);
    assert.equal((await call('GET', `/api/city/${path}`, staff)).status, 200, path);
  }
});

test('one closure in ten is picked at random, always the same ones, and nobody can tell from outside', async () => {
  const refs = Array.from({ length: 2000 }, (_, i) => `R${i}`);
  const picked = refs.filter(imports.isRandomPick);
  assert.ok(picked.length > 150 && picked.length < 250, String(picked.length));
  assert.deepEqual(refs.filter(imports.isRandomPick), picked);
  await read('complaints', HEAD + line(picked[0]) + line(refs.find((ref) => !picked.includes(ref))));
  assert.deepEqual((await list()).map((record) => [record.ref, record.check_reason]), [[picked[0], 'random']]);
});

// ---------------------------------------------------------------- the list

test('the list can be filtered, searched and paged; old closures are left out', async () => {
  await read('complaints', HEAD
    + line('1', { note: 'closed' }) + line('2', { note: 'closed', ward: 'Whitefield' }) + line('3', { note: 'belongs to bda', kind: 'Street Light Not Working' })
    + line('4', { note: 'closed', filed: inDays(-500), closed: inDays(-490) }));
  assert.equal((await list()).length, 3);
  assert.deepEqual((await list('?ward=whitefield')).map((record) => record.ref), ['2']);
  assert.deepEqual((await list('?reason=other_agency')).map((record) => record.ref), ['3']);
  assert.deepEqual((await list('?category=streetlight')).map((record) => record.ref), ['3']);
  assert.deepEqual((await list('?q=bda')).map((record) => record.ref), ['3']);
  assert.deepEqual((await list('?q=2')).map((record) => record.ref), ['2']);
  const reply = await call('GET', '/api/city/records?limit=1&offset=1', staff);
  assert.deepEqual([reply.body.length, reply.headers.get('x-total-count')], [1, '3']);
  assert.equal((await call('GET', '/api/city/records?reason=nonsense', staff)).status, 400);
  const summary = ok(await call('GET', '/api/city/summary', staff));
  assert.deepEqual([summary.waiting, summary.by_reason.no_detail, summary.records, summary.wards], [3, 2, 4, ['Bellandur', 'Whitefield']]);
});

test('a complaint shows the words that decided, both drafts, and who made the road', async () => {
  await read('works', 'Job Code,Contractor,Completion Date,DLP years,Latitude,Longitude,Type\nJ7,Example Constructions,' + inDays(-200) + ',2,12.9301,77.6801,Pothole filling\n');
  await read('complaints', HEAD + line('1', { note: 'This complaint comes under BWSSB' }));
  const { id } = await recordOf('1');
  const detail = ok(await call('GET', `/api/city/records/${id}`, staff));
  assert.deepEqual(detail.marks.map(([a, b]) => detail.note.slice(a, b)), ['comes under', 'BWSSB']);
  assert.match(detail.drafts.en, /belongs to BWSSB/);
  assert.match(detail.drafts.kn, /BWSSB/);
  assert.deepEqual([detail.works[0].contractor, detail.works[0].liable, Number(detail.works[0].distance_m)], ['Example Constructions', true, 16]);
  assert.equal((await call('GET', '/api/city/records/99999999', staff)).status, 404);
  assert.equal((await call('GET', '/api/city/records/abc', staff)).status, 400);
});

test('a draft is approved, or rejected with a reason, once, and it is on record', async () => {
  await read('complaints', HEAD + line('1', { note: 'closed' }) + line('2', { note: 'closed' }));
  const [one, two] = await Promise.all(['1', '2'].map(recordOf));
  const decide = (record, json) => call('POST', `/api/city/records/${record.id}/decision`, staff, json);
  assert.equal((await decide(one, { decision: 'rejected' })).status, 400);
  assert.equal((await decide(one, { decision: 'approved', text: ' ' })).status, 400);
  const answers = await Promise.all([1, 2, 3].map(() => decide(one, { decision: 'approved', text: 'Please send a photo.', lang: 'kn' })));
  assert.deepEqual(answers.map((reply) => reply.status).sort(), [200, 409, 409]);
  ok(await decide(two, { decision: 'rejected', reason: 'I know this place' }));
  const log = await AuditEntry.findAll({ where: { action: ['city.draft_approved', 'city.draft_rejected'] }, order: [['created_at', 'ASC']] });
  assert.deepEqual(log.map((entry) => [entry.action, entry.details.text ?? entry.details.reason, entry.actor_name]), [
    ['city.draft_approved', 'Please send a photo.', staff.user.name], ['city.draft_rejected', 'I know this place', staff.user.name],
  ]);
  assert.equal((await list()).length, 0);
  assert.equal((await list('?list=handled')).length, 2);
});

// ---------------------------------------------------------------- visits

test('damage found on a visit opens an issue with the photo and who is responsible', async () => {
  await read('complaints', HEAD + line('1', { note: 'closed', contractor: 'Example Constructions', job: 'J7' }));
  const { id } = await recordOf('1');
  assert.equal((await visit(id, { result: 'damage' }, { image: null })).status, 400);
  const ref = 'aaaaaaaa-0000-4000-8000-000000000001';
  const detail = ok(await visit(id, { result: 'damage', latitude: 12.9302, longitude: 77.68, photo_no: 'P-17', note: 'Open again', client_ref: ref }), 201);
  assert.deepEqual([detail.visits[0].result, detail.visits[0].photo_no, detail.visits[0].distance_m], ['damage', 'P-17', 22]);
  const issue = ok(await call('GET', `/api/issues/${detail.issue_id}`, staff));
  assert.deepEqual([issue.status, issue.category, issue.responsible.name, issue.latitude], ['Open', 'pothole', 'Example Constructions', '12.930200']);
  assert.match(issue.updates[0].note, /Open again/);
  // The phone sends it again after a lost reply: still one visit and one issue.
  ok(await visit(id, { result: 'damage', latitude: 12.9302, longitude: 77.68, client_ref: ref }));
  assert.deepEqual([await SiteVisit.count(), await Issue.count()], [1, 1]);
  // Nothing about the city's file is public.
  const open = ok(await call('GET', `/api/issues/${detail.issue_id}`));
  for (const field of ['responsible', 'responsible_name', 'urgency', 'urgency_reasons', 'risk', 'works', 'handovers']) assert.equal(field in open, false, field);
  assert.deepEqual(ok(await call('GET', `/api/issues/${detail.issue_id}/notice`, staff)).to, 'Example Constructions');
});

test("the letter after a visit says what happened, and takes the liability from the contractor's file", async () => {
  await read('works', `Job Code,Contractor,Completed on,Liable until\nJ-1,Example Constructions,${inDays(-300)},${inDays(200)}\nJ-2,Other Builders,${inDays(-300)},${inDays(200)}\n`);
  await read('complaints', HEAD
    + line('1', { contractor: 'example constructions', job: 'J-1' }) // the same company, no date in this file
    + line('2', { contractor: 'Example Constructions', job: 'J-2' }) // somebody else's job
    + line('3', { job: 'J-1' }));
  const letterFor = async (ref) => {
    const { issue_id: issueId } = ok(await visit((await recordOf(ref)).id, { result: 'damage' }), 201);
    const issue = await Issue.findByPk(issueId);
    return { issue, letter: ok(await call('GET', `/api/issues/${issueId}/notice`, staff)), kannada: ok(await call('GET', `/api/issues/${issueId}/notice?lang=kn`, staff)) };
  };
  const one = await letterFor('1');
  assert.deepEqual([one.issue.responsible_name, one.issue.liable_until], ['example constructions', inDays(200)]);
  assert.match(one.letter.body, /Complaint 1 was closed on .*When the place was visited on .*the damage was there\. According to our record you are liable/);
  assert.doesNotMatch(one.letter.body, /reported by a resident|Pothole\. Pothole|\[Add/);
  assert.match(one.letter.body, /Photo of the visit: http/);
  assert.match(one.kannada.body, /ದೂರು ಸಂಖ್ಯೆ 1/);
  assert.equal((await letterFor('2')).issue.liable_until, null);
  assert.deepEqual([(await letterFor('3')).issue].map((issue) => [issue.responsible_name, issue.liable_until]), [['Example Constructions', inDays(200)]]);
});

test('no damage closes the case; without any position damage can not be recorded', async () => {
  await read('complaints', HEAD + line('1', { note: 'closed' }) + line('2', { note: 'closed', lat: '', lon: '' }));
  const [one, two] = await Promise.all(['1', '2'].map(recordOf));
  ok(await visit(one.id, { result: 'no_damage' }), 201);
  assert.equal(await Issue.count(), 0);
  const photos = await Photo.count();
  const refused = await visit(two.id, { result: 'damage' });
  assert.equal(refused.status, 400);
  assert.match(refused.body.message, /no position/);
  assert.equal(await Photo.count(), photos); // the refused photo is not kept
  ok(await visit(two.id, { result: 'site_not_found' }, { image: null }), 201);
  assert.equal((await list()).length, 0);
});

// ---------------------------------------------------------------- the rules

test('admins change the rules in plain text, and all notes are read again', async () => {
  await read('complaints', HEAD + line('1', { note: 'khatam' }));
  assert.equal((await recordOf('1')).reading, 'no_detail');
  const { text, own } = ok(await call('GET', '/api/city/note-rules', staff));
  assert.equal(own, false);
  const wrong = await call('PUT', '/api/city/note-rules', admin, { text: 'resolved' });
  assert.deepEqual([wrong.status, wrong.body.line], [400, 1]);
  const better = text.replace('[Work done]', '[Work done]\nkhatam');
  assert.equal(ok(await call('POST', '/api/city/note-rules/try', staff, { note: 'khatam', rules: better })).reading, 'done');
  assert.equal(ok(await call('POST', '/api/city/note-rules/try', staff, { note: 'khatam' })).reading, 'no_detail');
  ok(await call('PUT', '/api/city/note-rules', admin, { text: better }));
  for (let i = 0; i < 50 && (await recordOf('1')).reading !== 'done'; i += 1) await new Promise((resolve) => { setTimeout(resolve, 50); });
  assert.equal((await recordOf('1')).reading, 'done');
  assert.equal(ok(await call('PUT', '/api/city/note-rules', admin, { text: '' })).own, false); // back to the first version
  assert.equal(await AuditEntry.count({ where: { action: 'settings.note_rules' } }), 2);
});

// ---------------------------------------------------------------- rain

const issueWith = (fields = {}) =>
  Issue.create({ title: 'Hole', description: 'x', category: 'pothole', latitude: 12.95, longitude: 77.6, status: 'Resolved', resolved_at: new Date(Date.now() - 40 * DAY), ...fields });

test('heavy rain plans a visit to finished road and drain repairs, once', async () => {
  const road = await issueWith();
  await issueWith({ category: 'streetlight' });
  await issueWith({ status: 'Open', resolved_at: null });
  await issueWith({ resolved_at: new Date(Date.now() - 500 * DAY) });
  await read('complaints', HEAD + line('1', { note: 'attended' }));
  await CityRecord.update({ random_pick: false }, { where: {} });
  await refreshReasons();
  assert.equal(ok(await call('POST', '/api/city/rain', staff, { day: inDays(-1), mm: 14 }), 201).planned, 0);
  assert.equal(ok(await call('POST', '/api/city/rain', staff, { day: inDays(-1), mm: 31.4 }), 201).planned, 1);
  assert.equal(ok(await call('POST', '/api/city/rain', staff, { day: inDays(-1), mm: 31.4 }), 201).planned, 0);
  const [check] = await RepairCheck.findAll();
  assert.deepEqual([check.issue_id, check.kind, check.reason, check.due_on], [road.id, 'rain', `After 31 mm of rain on ${inDays(-1)}`, inDays(0)]);
  const [record] = await list();
  assert.equal(record.check_reason, 'heavy_rain');
  assert.match(ok(await call('GET', `/api/city/records/${record.id}`, staff)).drafts.en, /31 mm/);
  assert.equal((await call('POST', '/api/city/rain', staff, { day: inDays(3), mm: 20 })).status, 400);
  assert.equal((await call('POST', '/api/city/rain', staff, { day: '2026-02-31x', mm: 20 })).status, 400);
});

test('rain from a file and from a weather service; what a person entered stays', async () => {
  await read('rain', `Date,Rainfall (mm)\n${inDays(-3)},22.5\n${inDays(-2)},0\n${inDays(-1)},abc\n`);
  assert.equal((await RainDay.findByPk(inDays(-3))).source, 'file');
  ok(await call('POST', '/api/city/rain', staff, { day: inDays(-2), mm: 3 }), 201);
  const weather = await startHelper({ [`/v1/forecast?lat=13.000&lon=77.600`]: () => ({ json: { daily: { time: [inDays(-2), inDays(-1), inDays(0)], precipitation_sum: [55, 18, 99] } } }) });
  process.env.RAIN_URL = `${process.env.HELPER_URL}/v1/forecast?lat={lat}&lon={lon}`;
  try {
    assert.equal(await fetchRain(), 2);
    assert.deepEqual([(await RainDay.findByPk(inDays(-2))).mm, (await RainDay.findByPk(inDays(-1))).mm, await RainDay.findByPk(inDays(0))], [3, 18, null]);
    await issueWith();
    assert.equal(await planRainVisits(), 1);
  } finally {
    delete process.env.RAIN_URL;
    await weather.close();
  }
});

// ---------------------------------------------------------------- urgency

test('schools, hospitals and bus stops from files raise the urgency of issues close by', async () => {
  const near = await issueWith({ status: 'Open', resolved_at: null });
  const far = await issueWith({ status: 'Open', resolved_at: null, latitude: 12.99 });
  await refreshUrgency();
  const before = (await near.reload()).urgency;
  assert.deepEqual([before, (await far.reload()).urgency], [15, 15]);
  const job = await read('places', 'Name,Latitude,Longitude\nGovt Primary School,12.9504,77.6\nNowhere,0,0\n', { query: '&place_kind=school' });
  assert.deepEqual([job.added, job.refused], [1, 1]);
  await read('places', 'stop_name,stop_lat,stop_lon,type\nTown Hall,12.9498,77.6,Bus stop\n');
  await near.reload();
  assert.deepEqual(near.urgency_reasons.map((reason) => reason.text), ['45 m from a school: Govt Primary School', 'A pothole can throw riders', '22 m from a bus stop: Town Hall']);
  assert.equal(near.urgency, 45);
  assert.equal((await far.reload()).urgency, 15);
  const sorted = ok(await call('GET', '/api/issues?sort=urgency&limit=5', staff));
  assert.deepEqual(sorted.map((issue) => issue.id), [near.id, far.id]);
  assert.equal(ok(await call('GET', `/api/issues/${near.id}`, staff)).suggested_priority, 'high');
  assert.equal((await call('GET', '/api/issues?sort=urgency', citizen)).status, 403);
  // A resolved issue is no longer urgent.
  ok(await call('PUT', `/api/issues/${near.id}`, staff, { status: 'Resolved' }));
  assert.equal((await near.reload()).urgency, null);
});

// ---------------------------------------------------------------- wards

test('wards are ranked by what is to be expected, and the ranking is tested on the last three months', async () => {
  const rows = [];
  for (let ward = 1; ward <= 20; ward += 1) {
    for (let i = 0; i < ward * 3; i += 1) rows.push(line(`${ward}-${i}`, { ward: `Ward ${ward}`, filed: inDays(-3 - ((i * 37) % 420)), closed: '', status: 'Registered', note: '' }));
  }
  rows.push(line('new', { ward: 'WARD 20', filed: inDays(0), closed: '', status: 'Registered', note: '' }));
  await read('complaints', HEAD + rows.join(''));
  const { wards, tested, day, window } = ok(await call('GET', '/api/city/wards', staff));
  assert.deepEqual([day, window], [inDays(0), 365]);
  assert.equal(wards.length, 20);
  assert.equal(wards[0].ward, 'Ward 20'); // one ward, whatever the capitals
  assert.ok(wards[0].expected > wards[10].expected && wards[10].expected >= wards[19].expected);
  assert.deepEqual([tested.wards, tested.days], [20, 90]);
  assert.ok(tested.found > 0.25 && tested.found <= tested.possible);
  assert.deepEqual(ok(await call('GET', '/api/city/wards?category=streetlight', staff)).wards, []);
});

test('after the wards were redrawn only the time since then counts', async () => {
  const rows = [];
  const add = (ward, from, to, n) => { for (let i = 0; i < n; i += 1) rows.push({ ref: `${ward}-${from}-${i}`, category: 'pothole', ward, filed_on: inDays(-from - Math.floor((i * (to - from)) / n)) }); };
  for (let i = 0; i < 15; i += 1) add(`Old ${i}`, 70, 360, 60 + i);
  for (let i = 0; i < 15; i += 1) add(`New ${i}`, 0, 70, 30 + 2 * i);
  await CityRecord.bulkCreate(rows);
  const { wards, tested, window } = ok(await call('GET', '/api/city/wards', staff));
  assert.equal(window, 60);
  assert.ok(wards.length === 15 && wards.every((ward) => ward.ward.startsWith('New')));
  assert.equal(wards[0].ward, 'New 14');
  assert.equal(tested.days, 30);
});

// ---------------------------------------------------------------- prediction

const MODEL = { features: ['x'], booster: 'tree', steps: [[0.5, 0.5]], metrics: { auc: 0.75, high: 0.6, repeat_rate: 0.3 } };
const learned = async () => {
  ok(await call('POST', '/api/city/risk/learn', admin), 202);
  await risk.learn();
  for (let i = 0; i < 100; i += 1) {
    const state = ok(await call('GET', '/api/city/risk', staff));
    if (state.job?.status !== 'running') return state;
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
  throw new Error('still learning');
};

test('the prediction learns from closures with a position, scores new ones and says why', async () => {
  assert.equal((await call('POST', '/api/city/risk/learn', admin)).status, 503);
  await read('complaints', HEAD + line('1') + line('2', { lat: '', lon: '' }) + line('3', { status: 'Registered', closed: '' }));
  await CityRecord.update({ random_pick: false }, { where: {} });
  const helper = await startHelper({
    '/v1/risk/train': (body) => {
      const columns = JSON.parse(body);
      assert.deepEqual(columns.closed.map((day) => day === null), [false, true]); // two with a position, one of them open
      assert.deepEqual(Object.values(columns).map((values) => values.length), [2, 2, 2, 2, 2]);
      return { json: MODEL };
    },
    '/v1/risk/score': (body) => {
      const { model, wanted } = JSON.parse(body);
      assert.equal(model.booster, 'tree');
      return { json: { rows: wanted, risk: wanted.map(() => 0.71), reasons: wanted.map(() => ['4 earlier complaints within 50 m in the last year']) } };
    },
  });
  try {
    const state = await learned();
    assert.deepEqual([state.job.status, state.model.metrics.auc, state.available], ['done', 0.75, true]);
    assert.equal(state.model.payload, undefined);
    assert.equal(helper.asked[0].key, 'Bearer helper-key-for-the-tests-only');
    const [record] = await list();
    assert.deepEqual([record.ref, record.check_reason, record.risk_reasons], ['1', 'high_risk', ['4 earlier complaints within 50 m in the last year']]);
  } finally {
    await helper.close();
  }
});

test('too few records: the reason is shown, nothing breaks', async () => {
  const helper = await startHelper({ '/v1/risk/train': () => ({ status: 422, json: { detail: 'Needs at least 2000 closed complaints', code: 'not_enough' } }) });
  try {
    const { job, model } = await learned();
    assert.deepEqual([job.status, job.message, model], ['failed', 'Needs at least 2000 closed complaints', null]);
  } finally {
    await helper.close();
  }
});

test('every month: a prediction that no longer works is switched off', async () => {
  const model = await RiskModel.create({ payload: {}, metrics: MODEL.metrics });
  const day = (days) => inDays(days);
  // 300 closures, all scored; the ones with a high score are not the ones that came back.
  const rows = [];
  for (let i = 0; i < 300; i += 1) {
    const place = { latitude: 12.7 + i * 0.002, longitude: 77.5, category: 'pothole', ward: 'A' };
    rows.push({ ...place, ref: `a${i}`, filed_on: day(-160), closed: true, closed_on: day(-150), reading: 'done', risk: i / 300, risk_on: day(-150) });
    if (i < 100) rows.push({ ...place, ref: `b${i}`, filed_on: day(-120), closed: false });
  }
  rows.push({ ref: 'newest', category: 'garbage', ward: 'A', filed_on: day(0), closed: false });
  await CityRecord.bulkCreate(rows);
  await refreshReasons({ high: 0.6 });
  assert.equal(await CityRecord.count({ where: { check_reason: 'high_risk' } }), 120);
  assert.equal(await risk.checkMonth(), false);
  const check = await RiskCheck.findOne();
  assert.deepEqual([check.closures, Math.round(check.repeat_rate * 100), check.top_rate, check.ok], [300, 33, 0, false]);
  await model.reload();
  assert.ok(model.paused_at);
  assert.equal(await CityRecord.count({ where: { check_reason: 'high_risk' } }), 0); // staff decide by hand again
  assert.match(ok(await call('GET', '/api/city/risk', staff)).model.paused_reason, /no longer/);
});

// ---------------------------------------------------------------- photos

const plain = (colour) => sharp({ create: { width: 640, height: 480, channels: 3, background: colour } }).jpeg().toBuffer();
test('faces and plates are hidden before a photo is stored, also in its small copy', async () => {
  const red = await plain('#d00000');
  const helper = await startHelper({ '/v1/photos/hide': () => ({ data: red, headers: { 'X-Faces': '1', 'X-Plates': '0' } }) });
  try {
    await read('complaints', HEAD + line('1', { note: 'closed' }));
    const detail = ok(await visit((await recordOf('1')).id, { result: 'no_damage' }), 201);
    const name = photoNameFromUrl(detail.visits[0].photo_url);
    assert.ok((await findPhoto(name)).data.equals(red));
    const { channels } = await sharp((await Photo.findByPk(name)).thumb).stats();
    assert.ok(channels[0].mean > 180 && channels[1].mean < 30);
    assert.ok((await Photo.findByPk(name)).hidden_at);
  } finally {
    await helper.close();
  }
});

test('without the helper photos are still taken, and looked at later', async () => {
  await Photo.destroy({ where: {} });
  await read('complaints', HEAD + line('1', { note: 'closed' }) + line('2', { note: 'closed' }));
  for (const ref of ['1', '2']) ok(await visit((await recordOf(ref)).id, { result: 'no_damage' }), 201);
  assert.equal(await Photo.count({ where: { hidden_at: null } }), 2);
  assert.deepEqual(await hideInStoredPhotos(), { looked: 0, hidden: 0 });
  const blue = await plain('#0000d0');
  let n = 0;
  const helper = await startHelper({ '/v1/photos/hide': () => { n += 1; return n === 1 ? { data: blue, headers: { 'X-Faces': '2' } } : { status: 422, json: { detail: 'The file is not a photo that can be read.' } }; } });
  try {
    assert.deepEqual(await hideInStoredPhotos(), { looked: 1, hidden: 1 });
    assert.equal(await Photo.count({ where: { hidden_at: null } }), 0);
  } finally {
    await helper.close();
  }
  process.env.HELPER_URL = 'http://127.0.0.1:9';
  process.env.HELPER_KEY = 'x';
  try {
    ok(await visit((await recordOf('1')).id, { result: 'no_damage' }), 201); // the service is down: the visit still counts
    await assert.rejects(hideInStoredPhotos(), /can't be reached/);
  } finally {
    delete process.env.HELPER_URL;
    delete process.env.HELPER_KEY;
  }
});

test('the photo of a visit is compared with the one of the repair', async () => {
  const issue = await issueWith({ status: 'Open', resolved_at: null });
  const answer = { same_place: true, matches: 80, shared: 0.9, changes: [[0.1, 0.2, 0.3, 0.2]], changed_share: 0.06 };
  const helper = await startHelper({ '/v1/photos/hide': () => ({ status: 204 }), '/v1/photos/compare': () => ({ json: answer }) });
  try {
    const form = new FormData();
    form.append('status', 'Resolved');
    form.append('image', new Blob([photo], { type: 'image/jpeg' }), 'done.jpg');
    const resolved = ok(await api.request('PUT', `/api/issues/${issue.id}`, { token: staff.token, form }));
    const seen = new FormData();
    seen.append('result', 'failed');
    seen.append('image', new Blob([photo], { type: 'image/jpeg' }), 'now.jpg');
    ok(await api.request('POST', `/api/repair-checks/${resolved.repair_checks[0].id}/result`, { token: staff.token, form: seen }));
    await comparisonsDone();
    const detail = ok(await call('GET', `/api/issues/${issue.id}`, staff));
    const check = detail.repair_checks.find((item) => item.result === 'failed');
    assert.deepEqual([check.comparison.changes, check.comparison.older], [answer.changes, resolved.resolved_photo_url]);
    assert.ok(detail.urgency_reasons.some((reason) => /has grown/.test(reason.text)));
    const again = ok(await call('POST', '/api/issues/compare-photos', staff, { older: resolved.resolved_photo_url, newer: check.photo_url }));
    assert.equal(again.same_place, true);
    assert.equal((await call('POST', '/api/issues/compare-photos', staff, { older: 'http://evil.test/x.jpg', newer: check.photo_url })).status, 404);
    assert.equal((await call('POST', '/api/issues/compare-photos', citizen, { older: 'a', newer: 'b' })).status, 403);
  } finally {
    await helper.close();
  }
  assert.equal((await call('POST', '/api/issues/compare-photos', staff, { older: 'a', newer: 'b' })).status, 503);
});

test('one repair in ten is looked at early, at random', async () => {
  process.env.RANDOM_CHECK_ONE_IN = '1';
  try {
    const issue = await issueWith({ status: 'Open', resolved_at: null });
    const detail = ok(await call('PUT', `/api/issues/${issue.id}`, staff, { status: 'Resolved' }));
    const random = detail.repair_checks.find((check) => check.kind === 'random');
    assert.ok(random.due_on >= inDays(3) && random.due_on <= inDays(21), random.due_on);
  } finally {
    process.env.RANDOM_CHECK_ONE_IN = '0';
  }
});

test('contractors get no score before 100 checked repairs', async () => {
  const issue = await issueWith();
  const checks = Array.from({ length: 100 }, (_, i) => ({
    issue_id: issue.id, kind: 'manual', due_on: inDays(-1), repaired_at: new Date(Date.now() - (i + 2) * DAY), result: i < 30 ? 'failed' : 'holding',
    checked_at: new Date(), responsible_type: 'contractor', responsible_name: 'Example Constructions',
  }));
  await RepairCheck.bulkCreate(checks.slice(1));
  const scores = async () => ok(await call('GET', '/api/city/contractors', staff)).contractors;
  assert.deepEqual((await scores()).map((line_) => [line_.checked, line_.score]), [[99, null]]);
  await RepairCheck.bulkCreate(checks.slice(0, 1));
  const [line_] = await scores();
  assert.deepEqual([line_.checked, line_.failed, line_.score], [100, 30, 50]); // alone, it is its own average
});

test('a file that was being read when the server stopped is given up', async () => {
  const job = await CityImport.create({ kind: 'rain', filename: 'x.csv', status: 'running' });
  await imports.failInterrupted();
  assert.equal((await job.reload()).status, 'running'); // it may still be read
  await sequelize.query(`UPDATE city_imports SET updated_at = now() - interval '1 hour'`);
  await imports.failInterrupted();
  assert.match((await job.reload()).error, /Upload it again/);
});

// ---------------------------------------------------------------- what residents say, other agencies, lists for the crew

test("the helpline's answers: a resident who says no puts the complaint on top, and nothing about them is kept", async () => {
  await read('complaints', HEAD + line('1', { note: 'work will start soon' }) + line('2', { note: 'attended and repaired' }) + line('3', { note: 'attended and repaired' }));
  assert.equal((await list()).length, 1);
  const file = `Complaint No,Is it fixed,Called on,Phone\n2,No,${inDays(-3)},9845012345\n3,Yes,${inDays(-3)},9845012346\n9,No,${inDays(-3)},1\n1,maybe,${inDays(-3)},1\n1,no,2048-01-01,1\n`;
  const job = await read('answers', file);
  assert.deepEqual([job.rows_read, job.updated, job.refused, job.columns_ignored], [5, 2, 3, ['Phone']]);
  assert.deepEqual(job.refused_reasons, {
    'This complaint is not in the records': 1, 'The answer is neither yes nor no': 1, 'Wrong date of the answer: in the future': 1,
  });
  const csv = await call('GET', `/api/city/imports/${job.id}/refused.csv`, staff);
  assert.match(csv.body, /4,9,This complaint is not in the records/);
  const rows = await list();
  assert.deepEqual(rows.map((row) => [row.ref, row.check_reason]), [['2', 'resident'], ['1', 'still_to_do']]);
  assert.deepEqual([rows[0].resident_fixed, rows[0].resident_on], [false, inDays(-3)]);
  assert.ok(!JSON.stringify(await CityRecord.findAll({ raw: true })).includes('98450'));
  const detail = ok(await call('GET', `/api/city/records/${rows[0].id}`, staff));
  assert.match(detail.drafts.en, /not fixed/);

  // An older answer does not replace a newer one; a newer one does.
  assert.equal((await read('answers', `Complaint No,Answer,Date\n2,yes,${inDays(-9)}\n`)).unchanged, 1);
  assert.equal((await read('answers', `Complaint No,Answer,Date\n2,yes,${inDays(-1)}\n`)).updated, 1);
  assert.deepEqual((await list()).map((row) => row.ref), ['1']);
});

test('a complaint goes to another agency without a new complaint, and stays open until they confirm', async () => {
  await read('complaints', HEAD + line('1', { note: 'comes under BWSSB' }) + line('2', { note: 'comes under BWSSB', lat: '', lon: '' }));
  const { id } = await recordOf('1');
  assert.equal((await handover(id, '', { agency: 'BWSSB' }, { who: citizen })).status, 403);
  assert.equal((await handover(id, '', { agency: ' ' })).status, 400);
  assert.equal((await handover(id, '', { agency: 'BWSSB', sent_on: inDays(2) })).status, 400);
  assert.equal((await handover(id, 'return')).status, 409); // nobody has it
  const [one, two] = await Promise.all([handover(id, '', { agency: 'BWSSB', reference: 'W-1' }), handover(id, '', { agency: 'BWSSB' })]);
  assert.deepEqual([one.status, two.status].sort(), [201, 409]);
  assert.deepEqual((await list()).map((row) => row.ref), ['2']);
  assert.deepEqual((await list('?list=agency')).map((row) => [row.ref, row.handed_over]), [['1', 'open']]);
  assert.equal(ok(await call('GET', '/api/city/summary', staff)).with_agencies, 1);
  ok(await call('PUT', `/api/city/records/${id}/handover`, staff, { reference: 'W-77' }));

  // Someone looks meanwhile: the damage is known and theirs, so no second case.
  ok(await visit(id, { result: 'damage' }), 201);
  assert.equal(await Issue.count(), 0);

  // They send it back. Somebody has to repair the damage that was seen: the city.
  const back = ok(await handover(id, 'return', { note: 'Not our pipe' }));
  assert.deepEqual([back.handed_over, back.handovers[0].outcome, back.handovers[0].reference], [null, 'returned', 'W-77']);
  const left = await Issue.findByPk(back.issue_id);
  assert.deepEqual([left.status, left.responsible_name, left.photo_url], ['Open', null, back.visits[0].photo_url]);
  assert.equal((await handover(id, '', { agency: 'BWSSB' })).status, 409); // from now on the issue is passed on
  await left.destroy();
  await CityRecord.update({ issue_id: null }, { where: { id } });

  // Sent back without any damage seen: on the list again. Then it is theirs after all, and they show the repair.
  await SiteVisit.destroy({ where: { record_id: id } });
  await CityRecord.update({ visited_at: null, visit_result: null }, { where: { id } });
  ok(await handover(id, '', { agency: 'BWSSB' }), 201);
  assert.equal(ok(await handover(id, 'return')).issue_id, null);
  assert.equal((await list()).length, 2);
  ok(await handover(id, '', { agency: 'BWSSB' }), 201);
  assert.equal((await handover(id, 'confirm', { note: 'Done' })).status, 400); // no photo
  const done = ok(await handover(id, 'confirm', { note: 'Pipe replaced' }, { image: photo }));
  assert.equal(done.handed_over, 'confirmed');
  const issue = await Issue.findByPk(done.issue_id);
  assert.deepEqual([issue.status, issue.responsible_type, issue.responsible_name], ['Resolved', 'agency', 'BWSSB']);
  assert.deepEqual((await RepairCheck.findAll({ where: { issue_id: issue.id }, order: [['due_on', 'ASC']] })).map((row) => row.kind), ['day_30', 'day_90']);
  assert.deepEqual((await list('?list=handled')).map((row) => row.ref), ['1']);
  assert.equal((await handover(id, 'confirm', {}, { image: photo })).status, 409);
  assert.equal((await handover(id, '', { agency: 'BDA' })).status, 409); // the issue goes on

  // Without a position nobody finds the place again: recorded, not watched.
  const other = (await recordOf('2')).id;
  ok(await handover(other, '', { agency: 'BWSSB' }), 201);
  assert.equal(ok(await handover(other, 'confirm', {}, { image: photo })).issue_id, null);
  const actions = (await AuditEntry.findAll({ where: { target_type: 'city_record' }, raw: true })).map((row) => row.action);
  for (const action of ['handover.sent', 'handover.updated', 'handover.returned', 'handover.confirmed']) assert.ok(actions.includes(action), action);
});

test('photos stay as long as anything shows them, and go when nothing does', async () => {
  await read('complaints', HEAD + line('1') + line('2', { note: 'comes under BWSSB' }));
  const seen = ok(await visit((await recordOf('1')).id, { result: 'damage' }), 201);
  const issue = await Issue.findByPk(seen.issue_id);
  assert.equal(issue.photo_url, seen.visits[0].photo_url);
  assert.ok(issue.urgency > 0); // worked out at once, not tonight
  ok(await call('DELETE', `/api/issues/${issue.id}`, admin), 204);
  const shared = photoNameFromUrl(issue.photo_url);
  assert.ok(await findPhoto(shared)); // still the proof of the visit

  const passed = await Issue.create({ title: 'Pipe', description: 'Water on the road', category: 'pothole', latitude: 12.9, longitude: 77.6, address: 'x', status: 'Open' });
  ok(await call('POST', `/api/issues/${passed.id}/handover`, staff, { agency: 'BWSSB' }), 201);
  const form = new FormData();
  form.append('image', new Blob([photo], { type: 'image/jpeg' }), 'done.jpg');
  ok(await api.request('POST', `/api/issues/${passed.id}/handover/confirm`, { token: staff.token, form }));
  const theirs = photoNameFromUrl((await Handover.findOne({ where: { issue_id: passed.id } })).photo_url);
  await IssueUpdate.update({ photo_url: null }, { where: { issue_id: passed.id } });
  await Issue.update({ resolved_photo_url: null }, { where: { id: passed.id } });
  const { orphanRows } = await pruneOrphanUploads({ dryRun: true, minAgeMs: -1000 });
  assert.ok(!orphanRows.includes(shared) && !orphanRows.includes(theirs));
  ok(await call('DELETE', `/api/issues/${passed.id}`, admin), 204);
  assert.equal(await findPhoto(theirs), null);
});

test('the list as a spreadsheet, the page for the visitor, and a warning about an earlier repair', async () => {
  await read('complaints', HEAD
    + line('1', { note: '=work will start soon', place: '"5th Main, ""A"""' })
    + line('2', { note: 'attended and repaired', filed: inDays(-200), closed: inDays(-190), contractor: 'Example Constructions', lat: '12.93010' })
    + line('3', { note: 'attended and repaired', filed: inDays(-900), closed: inDays(-890) })
    + line('4', { kind: 'Street Light', note: 'attended and repaired', filed: inDays(-200), closed: inDays(-190) }));
  const { id } = await recordOf('1');
  const csv = await call('GET', '/api/city/records.csv?reason=still_to_do', staff);
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  assert.match(csv.headers.get('content-disposition'), /places-to-check-\d{4}-\d\d-\d\d\.csv/);
  const lines = csv.body.trim().split('\r\n');
  assert.equal(lines.length, 2);
  assert.match(lines[1], /^1,Work still to do,Potholes,Bellandur,"5th Main, ""A""",12\.93/);
  assert.match(lines[1], /'=work will start soon/); // never run by a spreadsheet
  assert.equal((await call('GET', '/api/city/records.csv', citizen)).status, 403);
  assert.equal(await AuditEntry.count({ where: { action: 'city.exported' } }), 1);

  const detail = ok(await call('GET', `/api/city/records/${id}`, staff));
  assert.deepEqual(detail.earlier_closures.map((row) => [row.ref, row.days_before, row.contractor]), [['2', 130, 'Example Constructions']]);

  // Whoever goes there is not told what CivicFix thinks.
  const place = ok(await call('GET', `/api/city/records/${id}/place`, staff));
  assert.deepEqual(Object.keys(place).sort(), ['address', 'category', 'id', 'kind_text', 'latitude', 'longitude', 'visited', 'ward']);
  assert.equal((await call('GET', '/api/city/records/999999/place', staff)).status, 404);
});

test('how long it takes until a report is given to somebody', async () => {
  const make = (hours) => Issue.create({ title: 'x', description: 'y', category: 'pothole', latitude: 12.9, longitude: 77.6, address: 'x', status: 'Open', created_at: new Date(Date.now() - hours * 3_600_000) });
  for (const hours of [2, 10, 30]) {
    const { id } = await make(hours);
    ok(await call('PUT', `/api/issues/${id}`, admin, { assigned_to: staff.user.id }));
    ok(await call('PUT', `/api/issues/${id}`, admin, { assigned_to: admin.user.id })); // only the first one counts
  }
  await make(50); // nobody yet
  const { repairs } = ok(await call('GET', '/api/issues/stats', staff));
  assert.deepEqual(repairs.assigned, { total: 3, medianHours: 10 });
});

test('a file sent by mistake can be taken back; what people have worked on stays', async () => {
  const wrong = await read('complaints', HEAD + ['1', '2', '3', '4'].map((ref) => line(ref, { note: 'work will start soon' })).join(''));
  await read('complaints', HEAD + line('9', { note: 'work will start soon' }));
  ok(await visit((await recordOf('1')).id, { result: 'no_damage' }), 201);
  ok(await call('POST', `/api/city/records/${(await recordOf('2')).id}/decision`, staff, { decision: 'rejected', reason: 'Seen myself' }));
  ok(await handover((await recordOf('3')).id, '', { agency: 'BDA' }), 201);
  const remove = (id, who = admin) => call('DELETE', `/api/city/imports/${id}`, who);
  assert.equal((await remove(wrong.id, staff)).status, 403);
  assert.equal((await remove('00000000-0000-4000-8000-000000000000')).status, 404);
  assert.deepEqual(ok(await remove(wrong.id)), { removed: 1, kept: 3 });
  assert.equal((await remove(wrong.id)).status, 409);
  assert.deepEqual((await CityRecord.findAll({ order: [['ref', 'ASC']] })).map((row) => row.ref), ['1', '2', '3', '9']);
  assert.equal(ok(await call('GET', `/api/city/imports/${wrong.id}`, staff)).status, 'removed');
  assert.deepEqual((await AuditEntry.findOne({ where: { action: 'city.file_removed' } })).details, { kind: 'complaints', removed: 1, kept: 3 });

  const places = await read('places', 'Name,Latitude,Longitude\nSchool,12.93,77.68\n', { query: '&place_kind=school' });
  assert.deepEqual(ok(await remove(places.id)), { removed: 1, kept: 0 });
  assert.equal(await Place.count(), 0);
  const rain = await read('rain', `Date,Rain\n${inDays(-3)},20\n`);
  assert.equal((await remove(rain.id)).status, 409);
});
