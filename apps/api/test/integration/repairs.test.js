const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('../helpers/server');
const { makePhoto } = require('../helpers/photos');
const { AuditEntry, Issue, IssueUpdate, Notification, Photo, RepairAnswer, RepairCheck } = require('../../src/models');
const { pruneOrphanUploads } = require('../../src/utils/orphanUploads');

// "Did the repair hold?": visits after a repair, what they lead to, and who may see them.

let api;
let reporter;
let neighbour;
let stranger;
let staff;
let officer;
let admin;
let photo;

const DAY = 24 * 60 * 60 * 1000;
const inDays = (days) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
const SPOT = { latitude: 12.9716, longitude: 77.5946 };

before(async () => {
  api = await startTestServer();
  reporter = await api.createUser('citizen');
  neighbour = await api.createUser('citizen');
  stranger = await api.createUser('citizen');
  staff = await api.createUser('staff');
  officer = await api.createUser('staff');
  admin = await api.createUser('admin');
  photo = await makePhoto({ bare: true });
});
after(async () => { await api.close(); });
beforeEach(async () => {
  await IssueUpdate.destroy({ where: {} });
  await Issue.destroy({ where: {} });
  await AuditEntry.destroy({ where: {} });
});

const call = (method, path, who, json) => api.request(method, path, { token: who?.token, json });
const report = async (fields = {}, who = reporter) => {
  const res = await call('POST', '/api/issues', who, { title: 'Pothole', description: 'Deep', category: 'pothole', ...SPOT, ...fields });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body;
};
const update = async (id, json, who = staff) => {
  const res = await call('PUT', `/api/issues/${id}`, who, json);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
};
const repaired = async (fields) => update((await report(fields)).id, { status: 'Resolved' });
const detail = async (id, who = staff) => (await call('GET', `/api/issues/${id}`, who)).body;
const visit = (checkId, fields, { who = staff, image = photo } = {}) => {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, String(value));
  if (image) form.append('image', new Blob([image], { type: 'image/jpeg' }), 'visit.jpg');
  return api.request('POST', `/api/repair-checks/${checkId}/result`, { token: who?.token, form });
};
const list = (query = '', who = staff) => call('GET', `/api/repair-checks${query}`, who);
const waiting = (issue) => issue.repair_checks.filter((check) => !check.result).map((check) => [check.kind, check.due_on]);
const checkOf = (issue, kind) => issue.repair_checks.find((check) => check.kind === kind && !check.result);
const inbox = async (who) => (await call('GET', '/api/notifications', who)).body.items;

// ---------------- planning ----------------

test('resolving an issue plans a visit after 30 and after 90 days', async () => {
  const issue = await repaired();
  assert.ok(Math.abs(Date.parse(issue.resolved_at) - Date.now()) < 10_000);
  assert.deepEqual(waiting(issue), [['day_30', inDays(30)], ['day_90', inDays(90)]]);

  // Saving something else, or "Resolved" again, plans nothing new.
  assert.equal((await update(issue.id, { status: 'Resolved', note: 'Cleaned up' })).repair_checks.length, 2);
  assert.deepEqual((await list()).body, []);
  const upcoming = await list('?state=upcoming');
  assert.equal(upcoming.headers.get('x-total-count'), '2');
  assert.deepEqual((await call('GET', '/api/repair-checks/counts', staff)).body, { due: 0, upcoming: 2 });
});

test('reopening an issue by hand cancels its visits; the next repair starts again', async () => {
  const issue = await repaired();
  await RepairCheck.update({ due_on: inDays(-3) }, { where: { issue_id: issue.id } });
  const open = await update(issue.id, { status: 'In Progress' });
  assert.equal(open.resolved_at, null);
  assert.deepEqual(open.repair_checks, []);
  assert.deepEqual(waiting(await update(issue.id, { status: 'Resolved' })), [['day_30', inDays(30)], ['day_90', inDays(90)]]);
});

test('two people resolving at the same moment plan one set of visits and one timeline entry', async () => {
  const issue = await report();
  await Promise.all([staff, officer, admin].map((who) => update(issue.id, { status: 'Resolved' }, who)));
  const after = await detail(issue.id);
  assert.equal(after.repair_checks.length, 2);
  assert.equal(after.updates.filter((entry) => entry.to_status === 'Resolved').length, 1);
});

test('a visit is planned a month before the contractor stops being liable', async () => {
  const issue = await repaired();
  const set = (json) => update(issue.id, json);
  const liability = (body) => waiting(body).filter(([kind]) => kind === 'liability').map(([, due]) => due);

  assert.deepEqual(liability(await set({ responsible_type: 'contractor', responsible_name: '  Roadworks   Ltd ', liable_until: inDays(200) })), [inDays(170)]);
  assert.deepEqual(liability(await set({ liable_until: inDays(300) })), [inDays(270)], 'follows the date');
  assert.deepEqual(liability(await set({ liable_until: inDays(10) })), [inDays(0)], 'less than a month left: now');
  assert.deepEqual(liability(await set({ liable_until: inDays(-1) })), [], 'too late');
  await set({ liable_until: inDays(200) });
  const agency = await set({ responsible_type: 'agency', responsible_name: 'BWSSB' });
  assert.deepEqual(liability(agency), [], 'an agency has no liability period');
  assert.deepEqual(agency.responsible, { type: 'agency', name: 'BWSSB', liable_until: null, liable: null });
});

test('the liability can be recorded before the repair', async () => {
  const issue = await report();
  const before = await update(issue.id, { responsible_type: 'contractor', responsible_name: 'Roadworks Ltd', liable_until: inDays(400) });
  assert.deepEqual(before.repair_checks, []);
  assert.deepEqual(before.responsible, { type: 'contractor', name: 'Roadworks Ltd', liable_until: inDays(400), liable: true });
  assert.deepEqual(waiting(await update(issue.id, { status: 'Resolved' })), [
    ['day_30', inDays(30)], ['day_90', inDays(90)], ['liability', inDays(370)],
  ]);
});

test('staff can ask for another look, once at a time', async () => {
  const issue = await repaired();
  const plan = (json, who = staff, id = issue.id) => call('POST', `/api/issues/${id}/repair-checks`, who, json);
  assert.equal((await plan({ due_on: inDays(0), reason: 'Heavy rain' })).status, 201);
  const moved = await plan({ due_on: inDays(5), reason: 'After the festival' });
  assert.deepEqual(moved.body.repair_checks.filter((check) => check.kind === 'manual').map((c) => [c.due_on, c.reason]), [[inDays(5), 'After the festival']]);

  assert.equal((await plan({ due_on: 'soon' })).status, 400);
  assert.equal((await plan({ due_on: '2027-02-31' })).status, 400);
  assert.equal((await plan({ due_on: inDays(1), reason: 'x'.repeat(201) })).status, 400);
  assert.equal((await plan({ due_on: inDays(1) }, reporter)).status, 403);
  assert.equal((await plan({ due_on: inDays(1) }, staff, '00000000-0000-4000-8000-000000000000')).status, 404);
  assert.equal((await plan({ due_on: inDays(1) }, staff, (await report()).id)).status, 409, 'nothing repaired yet');
});

// ---------------- visits ----------------

test('a repair that holds is shown to everyone, and the next visit stays planned', async () => {
  const issue = await repaired({ title: 'Broken slab' });
  await call('POST', `/api/issues/${issue.id}/support`, neighbour);
  // The visit comes late: the public is told the real number of days.
  await RepairCheck.update({ repaired_at: new Date(Date.now() - 62 * DAY) }, { where: { issue_id: issue.id } });
  const res = await visit(checkOf(issue, 'day_30').id, { result: 'holding', note: 'Level and dry', latitude: 12.9719, longitude: 77.5946 });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.status, 'Resolved');
  assert.deepEqual(waiting(res.body), [['day_90', inDays(90)]]);
  const done = res.body.repair_checks.find((check) => check.result);
  assert.equal(done.result, 'holding');
  assert.equal(done.checked_by.name, staff.user.name);
  assert.ok(done.distance_m > 30 && done.distance_m < 37, `${done.distance_m} m`);

  const seen = await detail(issue.id, null);
  const entry = seen.updates.at(-1);
  assert.equal(entry.note, 'Checked 62 days after the repair: the repair is holding. Level and dry');
  assert.equal(entry.to_status, null);
  assert.equal((await fetch(entry.photo_url)).status, 200);
  assert.equal((await inbox(reporter))[0].body, entry.note);
});

test('a repair that failed opens the issue again and tells the people who follow it', async () => {
  const issue = await repaired({ title: 'Sunken trench' });
  const { resolved_photo_url: none } = issue;
  assert.equal(none, null);
  const res = await visit(checkOf(issue, 'day_90').id, { result: 'failed' });
  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'Open');
  assert.equal(res.body.resolved_at, null);
  assert.deepEqual(waiting(res.body), [], 'the other visit has nothing left to check');
  const entry = res.body.updates.at(-1);
  assert.deepEqual([entry.from_status, entry.to_status, entry.note], ['Resolved', 'Open', 'Checked on the day of the repair: the damage is back.']);
  const [message] = await inbox(reporter);
  assert.equal(message.title, 'Reopened: Sunken trench');
  assert.equal(message.issue.status, 'Open');

  const logged = await AuditEntry.findOne({ where: { action: 'repair.checked' } });
  assert.deepEqual(logged.details, { kind: 'day_90', result: 'failed', distance_m: null });
  // Resolved again: watched again, and the failed visit stays on record.
  const again = await update(issue.id, { status: 'Resolved' });
  assert.equal(again.repair_checks.length, 3);
});

test('the photo of a repair that failed is no longer shown as the resolution', async () => {
  const issue = await report();
  const form = new FormData();
  form.append('status', 'Resolved');
  form.append('image', new Blob([photo], { type: 'image/jpeg' }), 'done.jpg');
  const resolved = (await api.request('PUT', `/api/issues/${issue.id}`, { token: staff.token, form })).body;
  assert.ok(resolved.resolved_photo_url);
  const failed = (await visit(checkOf(resolved, 'day_30').id, { result: 'failed' })).body;
  assert.equal(failed.resolved_photo_url, null);
  assert.ok(failed.updates.some((entry) => entry.photo_url === resolved.resolved_photo_url), 'still in the timeline');
  assert.equal((await update(issue.id, { status: 'Resolved' })).resolved_photo_url, null, 'an old photo is no proof of a new repair');
});

test('"cannot tell" and "not found" need no photo and change nothing for the public', async () => {
  const issue = await repaired();
  const before = (await detail(issue.id, null)).updates.length;
  assert.equal((await visit(checkOf(issue, 'day_30').id, { result: 'unclear', note: 'Under water' }, { image: null })).status, 200);
  const res = await visit(checkOf(issue, 'day_90').id, { result: 'not_found' }, { image: null });
  assert.equal(res.body.status, 'Resolved');
  assert.equal(res.body.updates.length, before);
  assert.equal(res.body.repair_checks.filter((check) => check.result).length, 2);
});

test('what cannot be recorded, and by whom', async () => {
  const issue = await repaired();
  const { id } = checkOf(issue, 'day_30');
  const photosBefore = await Photo.count();
  assert.equal((await visit(id, { result: 'holding' }, { image: null })).status, 400, 'a finding needs a photo');
  assert.equal((await visit(id, { result: 'fine' })).status, 400);
  assert.equal((await visit(id, { result: 'holding', latitude: 200, longitude: 0 })).status, 400);
  assert.equal((await visit(id, { result: 'holding', note: 'x'.repeat(901) })).status, 400);
  assert.equal((await visit('nope', { result: 'holding' })).status, 400);
  assert.equal((await visit('00000000-0000-4000-8000-000000000000', { result: 'holding' })).status, 404);
  assert.equal((await visit(id, { result: 'holding' }, { image: Buffer.from('not a photo') })).status, 400);
  assert.equal((await visit(id, { result: 'failed' }, { who: reporter })).status, 403);
  assert.equal((await visit(id, { result: 'failed' }, { who: null })).status, 401);
  assert.equal(await Photo.count(), photosBefore, 'no photo of a refused visit is kept');
  assert.equal((await visit(id, { result: 'holding' })).status, 200);
  assert.equal((await visit(id, { result: 'failed' })).status, 409, 'already recorded');
  assert.equal((await detail(issue.id)).status, 'Resolved');
});

test('when two people record the same visit at once, one wins and nothing is left over', async () => {
  const issue = await repaired();
  const { id } = checkOf(issue, 'day_30');
  const photosBefore = await Photo.count();
  const results = await Promise.all([
    visit(id, { result: 'holding' }, { who: staff }),
    visit(id, { result: 'failed' }, { who: officer }),
    visit(id, { result: 'holding' }, { who: admin }),
  ]);
  assert.deepEqual(results.map((res) => res.status).sort(), [200, 409, 409]);
  assert.equal(await RepairCheck.count({ where: { id, result: ['holding', 'failed'] } }), 1);
  assert.equal(await AuditEntry.count({ where: { action: 'repair.checked' } }), 1);
  // The losers' photos are removed after their answers were sent.
  for (let i = 0; i < 40 && (await Photo.count()) !== photosBefore + 1; i += 1) await new Promise((resolve) => { setTimeout(resolve, 25); });
  assert.equal(await Photo.count(), photosBefore + 1);
});

test('a visit to an issue that was reopened meanwhile is refused', async () => {
  const issue = await repaired();
  const { id } = checkOf(issue, 'day_30');
  await update(issue.id, { status: 'Open' });
  const res = await visit(id, { result: 'holding' });
  assert.equal(res.status, 404);
  assert.match(res.body.message, /reopened/);
});

test('photos of visits survive the clean-up and go with the issue', async () => {
  const issue = await repaired();
  const { photo_url: url } = (await visit(checkOf(issue, 'day_30').id, { result: 'unclear' })).body.repair_checks.find((check) => check.result);
  const name = url.split('/').pop();
  const { orphanRows } = await pruneOrphanUploads({ dryRun: true, minAgeMs: -1000 });
  assert.ok(!orphanRows.includes(name));
  assert.equal((await call('DELETE', `/api/issues/${issue.id}`, admin)).status, 204);
  assert.equal(await Photo.count({ where: { name } }), 0);
  assert.equal(await RepairCheck.count({ where: { issue_id: issue.id } }), 0);
});

// ---------------- the list ----------------

test('the list says why a visit is due, what happened there before, and who is responsible', async () => {
  const far = { latitude: 13.01, longitude: 77.61 };
  const first = await repaired({ title: 'First time' });
  const old = await repaired({ title: 'Last year' });
  await Issue.update({ created_at: new Date(Date.now() - 100 * DAY) }, { where: { id: first.id } });
  await Issue.update({ created_at: new Date(Date.now() - 500 * DAY) }, { where: { id: old.id } });
  const elsewhere = await repaired({ title: 'Elsewhere', ...far });
  const light = await repaired({ title: 'Lamp here', category: 'streetlight' });
  const now = await repaired({ title: 'Same spot', latitude: 12.97189 });
  await update(now.id, { responsible_type: 'contractor', responsible_name: 'Roadworks Ltd', liable_until: inDays(500) });
  const due = (id, days) => RepairCheck.update({ due_on: inDays(days) }, { where: { issue_id: id, kind: 'day_30' } });
  await due(now.id, -2);
  await due(elsewhere.id, -9);
  await due(light.id, 0);
  await call('POST', `/api/issues/${light.id}/support`, neighbour);

  const res = await list();
  assert.deepEqual(res.body.map((row) => row.issue.title), ['Elsewhere', 'Same spot', 'Lamp here'], 'longest overdue first');
  assert.deepEqual(res.body.map((row) => row.earlier_reports), [0, 1, 0], 'same category, within 50 m, in the year before');
  assert.deepEqual(res.body[1].issue.responsible, { type: 'contractor', name: 'Roadworks Ltd', liable_until: inDays(500), liable: true });

  // A resident's doubt comes first.
  await call('POST', `/api/issues/${light.id}/repair-answer`, reporter, { fixed: false });
  const [top] = (await list('?limit=1')).body;
  assert.deepEqual([top.kind, top.issue.title, top.reason], ['resident', 'Lamp here', 'A resident says it is not fixed']);
  assert.equal((await list('?category=streetlight')).headers.get('x-total-count'), '2');
  assert.equal((await list('?limit=1&offset=1')).body[0].issue.title, 'Elsewhere');

  for (const query of ['?state=late', '?category=ufo', '?limit=0', '?limit=101', '?offset=-1']) assert.equal((await list(query)).status, 400, query);
  assert.equal((await list('', reporter)).status, 403);
  assert.equal((await list('', null)).status, 401);
  assert.equal((await call('GET', '/api/repair-checks/counts', reporter)).status, 403);
});

test('a new report shows staff the repairs made at that spot before', async () => {
  const old = await repaired({ title: 'Repaired in spring' });
  await update(old.id, { responsible_type: 'contractor', responsible_name: 'Roadworks Ltd', liable_until: inDays(100) });
  await Issue.update({ resolved_at: new Date(Date.now() - 45 * DAY), created_at: new Date(Date.now() - 60 * DAY) }, { where: { id: old.id } });
  const ancient = await repaired({ title: 'Three years ago' });
  await Issue.update({ resolved_at: new Date(Date.now() - 1100 * DAY) }, { where: { id: ancient.id } });
  await repaired({ title: 'Lamp', category: 'streetlight' });

  const issue = await report({ title: 'Back again', latitude: 12.97178 });
  const { earlier_repairs: earlier } = await detail(issue.id);
  assert.deepEqual(earlier.map((row) => row.title), ['Repaired in spring']);
  assert.equal(earlier[0].days_before, 45);
  assert.ok(earlier[0].distance_m >= 19 && earlier[0].distance_m <= 21);
  assert.equal(earlier[0].responsible.liable, true);
  assert.deepEqual((await call('GET', '/api/repair-checks/parties', staff)).body, [{ type: 'contractor', name: 'Roadworks Ltd' }]);
});

// ---------------- residents ----------------

test('people who reported or support an issue can say whether it is fixed', async () => {
  const issue = await report({ title: 'Dark lamp' });
  const answer = (who, fixed, id = issue.id) => call('POST', `/api/issues/${id}/repair-answer`, who, { fixed });
  await call('POST', `/api/issues/${issue.id}/support`, neighbour);
  await update(issue.id, { assigned_to: officer.user.id });
  assert.equal((await answer(reporter, true)).status, 409, 'not resolved yet');
  await update(issue.id, { status: 'Resolved' });

  const seen = await detail(issue.id, reporter);
  assert.equal(seen.can_confirm_repair, true);
  assert.equal(seen.my_repair_answer, null);
  assert.equal((await detail(issue.id, stranger)).can_confirm_repair, false);
  assert.equal((await answer(stranger, false)).status, 403);
  assert.equal((await answer(undefined, false)).status, 401);
  assert.equal((await answer(reporter, 'no')).status, 400);
  assert.equal((await answer(reporter, false, '00000000-0000-4000-8000-000000000000')).status, 404);

  assert.deepEqual((await answer(reporter, false)).body, { my_repair_answer: false });
  assert.equal((await answer(reporter, false)).status, 200);
  assert.equal((await answer(neighbour, false)).status, 200);
  let staffView = await detail(issue.id);
  assert.deepEqual(staffView.repair_answers, { fixed: 0, not_fixed: 2 });
  assert.deepEqual(waiting(staffView).filter(([kind]) => kind === 'resident'), [['resident', inDays(0)]], 'one visit, however many say so');
  const told = (await inbox(officer)).filter((item) => item.title.startsWith('Not fixed'));
  assert.equal(told.length, 2, 'once per person, not per tap');

  // One changes their mind: the visit stays for the other. Then both have.
  await answer(neighbour, true);
  assert.ok(checkOf(await detail(issue.id), 'resident'));
  await answer(reporter, true);
  staffView = await detail(issue.id);
  assert.equal(checkOf(staffView, 'resident'), undefined);
  assert.deepEqual(staffView.repair_answers, { fixed: 2, not_fixed: 0 });
  assert.equal((await detail(issue.id, reporter)).my_repair_answer, true);
});

test('many people answering at the same moment do not block each other', async () => {
  const issue = await report();
  const crowd = await Promise.all(Array.from({ length: 24 }, () => api.createUser('citizen')));
  for (const person of crowd) assert.equal((await call('POST', `/api/issues/${issue.id}/support`, person)).status, 200);
  await update(issue.id, { status: 'Resolved' });
  const startedAt = Date.now();
  const results = await Promise.all(crowd.map((person, i) => call('POST', `/api/issues/${issue.id}/repair-answer`, person, { fixed: i % 2 === 0 })));
  assert.deepEqual([...new Set(results.map((res) => res.status))], [200]);
  assert.ok(Date.now() - startedAt < 5000, `took ${Date.now() - startedAt} ms`);
  assert.deepEqual((await detail(issue.id)).repair_answers, { fixed: 12, not_fixed: 12 });
});

test('a visit answers the resident; a new repair asks again', async () => {
  const issue = await repaired();
  await call('POST', `/api/issues/${issue.id}/repair-answer`, reporter, { fixed: false });
  const view = await detail(issue.id);
  const after = (await visit(checkOf(view, 'day_30').id, { result: 'holding' })).body;
  assert.equal(checkOf(after, 'resident'), undefined, 'the same visit settles both');
  await update(issue.id, { status: 'Open' });
  assert.equal(await RepairAnswer.count(), 0);
  await update(issue.id, { status: 'Resolved' });
  assert.equal((await detail(issue.id, reporter)).my_repair_answer, null);
});

test('answers are in "download my data" and go with the account', async () => {
  const issue = await repaired({ title: 'Mine' });
  const leaving = await api.createUser('citizen');
  await Issue.update({ user_id: leaving.user.id }, { where: { id: issue.id } });
  await call('POST', `/api/issues/${issue.id}/repair-answer`, leaving, { fixed: false });
  const { body } = await call('GET', '/api/account/export', leaving);
  assert.deepEqual(body.repair_answers.map((row) => [row.title, row.fixed]), [['Mine', false]]);
  assert.equal((await call('DELETE', '/api/account', leaving, { password: api.PASSWORD })).status, 200);
  assert.equal(await RepairAnswer.count(), 0);
  assert.ok(checkOf(await detail(issue.id), 'resident'), 'the visit is still wanted');
});

// ---------------- who sees what ----------------

test('citizens and the public do not see contractors, visits, answers or drafts', async () => {
  const issue = await repaired();
  await update(issue.id, { responsible_type: 'contractor', responsible_name: 'Roadworks Ltd', liable_until: inDays(100) });
  for (const who of [reporter, stranger, null]) {
    const seen = await detail(issue.id, who);
    for (const field of ['responsible', 'responsible_type', 'responsible_name', 'liable_until', 'repair_checks', 'repair_answers', 'earlier_repairs']) {
      assert.ok(!(field in seen), `${field} for ${who ? 'a citizen' : 'the public'}`);
    }
    assert.ok(!JSON.stringify(seen).includes('Roadworks'));
    assert.ok(!JSON.stringify((await call('GET', '/api/issues', who)).body).includes('Roadworks'));
    assert.equal((await call('GET', `/api/issues/${issue.id}/notice`, who)).status, who ? 403 : 401);
    assert.equal((await call('GET', '/api/repair-checks/parties', who)).status, who ? 403 : 401);
  }
});

test('the responsible party is checked and its changes are recorded', async () => {
  const issue = await report();
  const put = (json) => call('PUT', `/api/issues/${issue.id}`, staff, json);
  assert.equal((await put({ responsible_type: 'mayor' })).status, 400);
  assert.equal((await put({ responsible_name: 'x'.repeat(121) })).status, 400);
  assert.equal((await put({ liable_until: 'next year' })).status, 400);
  await update(issue.id, { responsible_type: 'contractor', responsible_name: 'Roadworks Ltd', liable_until: '2027-06-30' });
  const entry = await AuditEntry.findOne({ where: { action: 'issue.triaged' } });
  assert.deepEqual(entry.details, {
    responsible_type: { from: null, to: 'contractor' },
    responsible_name: { from: null, to: 'Roadworks Ltd' },
    liable_until: { from: null, to: '2027-06-30' },
  });
  const cleared = await update(issue.id, { responsible_type: '', responsible_name: '', liable_until: '' });
  assert.equal(cleared.responsible, null);
  assert.equal(cleared.updates.length, 1, 'internal: nothing in the public timeline');
});

// ---------------- the letter ----------------

test('the draft uses the failed visit, and sending it is recorded', async () => {
  const issue = await repaired({ title: 'Trench' });
  await update(issue.id, { responsible_type: 'contractor', responsible_name: 'Roadworks Ltd', liable_until: inDays(100) });
  const draft = async () => (await call('GET', `/api/issues/${issue.id}/notice`, staff)).body;
  assert.doesNotMatch((await draft()).body, /found again/);
  await visit(checkOf(await detail(issue.id), 'day_30').id, { result: 'failed', note: 'Sunken 8 cm' });
  const notice = await draft();
  assert.equal(notice.kind, 'contractor');
  assert.match(notice.body, /found again/);
  assert.match(notice.body, /Sunken 8 cm/);
  await update(issue.id, { status: 'Resolved' });
  assert.doesNotMatch((await draft()).body, /found again/, 'repaired since');

  const send = (json, who = staff) => call('POST', `/api/issues/${issue.id}/notice`, who, json);
  assert.equal((await send({ kind: 'contractor', to: 'Roadworks Ltd', text: 'Please repair it.' })).status, 201);
  const { details, target_label: label } = await AuditEntry.findOne({ where: { action: 'notice.sent' } });
  assert.deepEqual([details, label], [{ kind: 'contractor', to: 'Roadworks Ltd', text: 'Please repair it.' }, 'Trench']);
  assert.equal((await send({ kind: 'contractor', to: ' ', text: 'x' })).status, 400);
  assert.equal((await send({ kind: 'mayor', to: 'x', text: 'x' })).status, 400);
  assert.equal((await send({ kind: 'city', to: 'x', text: 'x'.repeat(5001) })).status, 400);
  assert.equal((await send({ kind: 'city', to: 'x', text: 'x' }, reporter)).status, 403);
});

// ---------------- statistics ----------------

test('the overview counts visits, proof and what each contractor made', async () => {
  const make = async (fields, party) => {
    const issue = await report(fields);
    if (party) await update(issue.id, party);
    return update(issue.id, { status: 'Resolved' });
  };
  const roadworks = { responsible_type: 'contractor', responsible_name: 'Roadworks Ltd' };
  const a = await make({}, roadworks);
  const b = await make({}, { ...roadworks, responsible_name: 'roadworks ltd' });
  const c = await make({}, { responsible_type: 'city' });
  await visit(checkOf(a, 'day_30').id, { result: 'holding' });
  await visit(checkOf(a, 'day_90').id, { result: 'failed' });
  await visit(checkOf(b, 'day_30').id, { result: 'holding' });
  await visit(checkOf(c, 'day_30').id, { result: 'unclear' }, { image: null });
  await call('POST', `/api/issues/${c.id}/repair-answer`, reporter, { fixed: true });

  const { body } = await call('GET', '/api/issues/stats', staff);
  assert.deepEqual(body.repairs, {
    due: 0,
    upcoming: 2,
    visited: { holding: 2, failed: 1, unclear: 1, not_found: 0 },
    after30Days: { holding: 2, failed: 0 },
    after90Days: { holding: 0, failed: 1 },
    residents: { fixed: 1, notFixed: 0 },
    closures: { total: 2, withPhoto: 0 },
    assigned: { total: 0, medianHours: null },
    byResponsible: [{ type: 'contractor', name: 'Roadworks Ltd', holding: 2, failed: 1 }],
  });
  const past = await call('GET', '/api/issues/stats?from=2020-01-01&to=2020-01-31', staff);
  assert.equal(past.body.repairs.visited.holding, 0);
});
