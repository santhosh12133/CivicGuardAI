const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('../helpers/server');
const { makePhoto } = require('../helpers/photos');
const { Issue, IssueSupport, IssueUpdate, Notification } = require('../../src/models');
const { cleanUp } = require('../../src/services/maintenance');

// "I see this too" and notifications.

let api;
let reporter;
let neighbour;
let staff;
let officer;

before(async () => {
  api = await startTestServer();
  reporter = await api.createUser('citizen');
  neighbour = await api.createUser('citizen');
  staff = await api.createUser('staff');
  officer = await api.createUser('staff');
});
after(async () => { await api.close(); });
beforeEach(async () => {
  await IssueUpdate.destroy({ where: {} });
  await Issue.destroy({ where: {} });
});

const report = async (title = 'Broken light') => {
  const res = await api.request('POST', '/api/issues', {
    token: reporter.token,
    json: { title, description: 'Dark', category: 'streetlight', latitude: 12.97, longitude: 77.59 },
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body;
};
const support = (who, id, method = 'POST') => api.request(method, `/api/issues/${id}/support`, { token: who?.token });
const update = (who, id, json) => api.request('PUT', `/api/issues/${id}`, { token: who.token, json });
const inbox = async (who, query = '') => (await api.request('GET', `/api/notifications${query}`, { token: who.token })).body;

// ---------------- I see this too ----------------

test('supporting an issue counts each person once and can be taken back', async () => {
  const issue = await report();
  assert.equal(issue.support_count, 0);
  assert.equal(issue.supported_by_me, false);

  assert.deepEqual((await support(neighbour, issue.id)).body, { support_count: 1, supported_by_me: true });
  assert.deepEqual((await support(neighbour, issue.id)).body, { support_count: 1, supported_by_me: true });
  assert.equal((await support(staff, issue.id)).body.support_count, 2);

  const seen = async (who) => (await api.request('GET', `/api/issues/${issue.id}`, { token: who?.token })).body;
  assert.equal((await seen(neighbour)).supported_by_me, true);
  assert.equal((await seen(reporter)).supported_by_me, false);
  assert.equal((await seen(undefined)).support_count, 2);
  const list = (await api.request('GET', '/api/issues?limit=5', { token: neighbour.token })).body;
  assert.equal(list[0].supported_by_me, true);

  assert.deepEqual((await support(neighbour, issue.id, 'DELETE')).body, { support_count: 1, supported_by_me: false });
  assert.deepEqual((await support(neighbour, issue.id, 'DELETE')).body, { support_count: 1, supported_by_me: false });
});

test('the count is right when many people press the button at the same moment', async () => {
  const issue = await report();
  const crowd = await Promise.all(Array.from({ length: 8 }, () => api.createUser('citizen')));
  await Promise.all(crowd.flatMap((person) => [support(person, issue.id), support(person, issue.id)]));
  await Promise.all(crowd.slice(0, 3).map((person) => support(person, issue.id, 'DELETE')));
  const row = await Issue.findByPk(issue.id);
  assert.equal(row.support_count, 5);
  assert.equal(await IssueSupport.count({ where: { issue_id: issue.id } }), 5);
});

test('who cannot support, and what', async () => {
  const issue = await report();
  assert.equal((await support(undefined, issue.id)).status, 401);
  assert.equal((await support(reporter, issue.id)).status, 400, 'their own report');
  assert.equal((await support(neighbour, 'nope')).status, 400);
  assert.equal((await support(neighbour, '00000000-0000-4000-8000-000000000000')).status, 404);
  await support(neighbour, issue.id);
  await update(staff, issue.id, { status: 'Resolved' });
  assert.equal((await support(officer, issue.id)).status, 409, 'already fixed');
  assert.equal((await support(neighbour, issue.id, 'DELETE')).status, 200, 'taking it back always works');
});

// ---------------- notifications ----------------

test('the reporter and supporters hear about status changes, notes and photos', async () => {
  const issue = await report('Dark corner');
  await support(neighbour, issue.id);
  await update(staff, issue.id, { status: 'In Progress', note: 'Crew on Monday' });

  for (const who of [reporter, neighbour]) {
    const { unread, items } = await inbox(who, '?limit=1');
    assert.ok(unread >= 1);
    assert.equal(items[0].title, 'Work has started: Dark corner');
    assert.equal(items[0].body, 'Crew on Monday');
    assert.equal(items[0].type, 'status');
    assert.equal(items[0].issue.id, issue.id);
    assert.equal(items[0].issue.status, 'In Progress');
    assert.equal(items[0].read, false);
  }

  await update(staff, issue.id, { note: 'Parts have arrived' });
  assert.equal((await inbox(reporter)).items[0].title, 'Update: Dark corner');

  const form = new FormData();
  form.append('status', 'Resolved');
  form.append('image', new Blob([await makePhoto()], { type: 'image/jpeg' }), 'fixed.jpg');
  await api.request('PUT', `/api/issues/${issue.id}`, { token: staff.token, form });
  const [fixed] = (await inbox(reporter)).items;
  assert.equal(fixed.title, 'Fixed: Dark corner');
  assert.match(fixed.body, /resolved/);
});

test('nobody is told about their own change, or about internal changes', async () => {
  const issue = await report();
  await support(staff, issue.id);
  const before = [(await inbox(staff)).items.length, (await inbox(reporter)).items.length];
  await update(staff, issue.id, { status: 'In Progress' });
  await update(staff, issue.id, { priority: 'high', due_date: '2027-01-01', needs_review: false });
  await update(staff, issue.id, { status: 'In Progress' });
  assert.equal((await inbox(staff)).items.length, before[0]);
  assert.equal((await inbox(reporter)).items.length, before[1] + 1);
});

test('a staff member hears when someone else assigns them an issue', async () => {
  const issue = await report('Assigned one');
  await update(staff, issue.id, { assigned_to: officer.user.id });
  const [item] = (await inbox(officer)).items;
  assert.equal(item.type, 'assigned');
  assert.equal(item.title, 'Assigned to you: Assigned one');

  const count = (await inbox(officer)).items.length;
  await update(staff, issue.id, { assigned_to: officer.user.id, priority: 'high' });
  assert.equal((await inbox(officer)).items.length, count, 'not again for the same person');
  const mine = (await inbox(staff)).items.length;
  await update(staff, issue.id, { assigned_to: staff.user.id });
  assert.equal((await inbox(staff)).items.length, mine, 'not when you take it yourself');
});

test('reading: some, then all; never someone else\'s', async () => {
  const person = await api.createUser('citizen');
  const issue = await report();
  await support(person, issue.id);
  for (const note of ['one', 'two', 'three']) await update(staff, issue.id, { note });

  const { unread, items } = await inbox(person);
  assert.equal(unread, 3);
  assert.deepEqual(items.map((item) => item.body), ['three', 'two', 'one']);
  const read = (who, json) => api.request('POST', '/api/notifications/read', { token: who.token, json });
  assert.deepEqual((await read(neighbour, { ids: [items[0].id] })).status, 200);
  assert.equal((await inbox(person)).unread, 3, 'another person cannot mark it');
  assert.equal((await read(person, { ids: [items[0].id] })).body.unread, 2);
  assert.equal((await inbox(person)).items[0].read, true);
  assert.equal((await read(person, {})).body.unread, 0);
  assert.deepEqual((await api.request('GET', '/api/notifications/unread', { token: person.token })).body, { unread: 0 });

  assert.equal((await read(person, { ids: ['x'] })).status, 400);
  assert.equal((await read(person, { ids: 'all' })).status, 400);
  assert.equal((await api.request('GET', '/api/notifications')).status, 401);
  assert.equal((await inbox(person, '?limit=1&offset=1')).items[0].body, 'two');
});

test('deleting an issue removes its supports and notifications', async () => {
  const admin = await api.createUser('admin');
  const issue = await report();
  await support(neighbour, issue.id);
  await update(staff, issue.id, { note: 'soon gone' });
  assert.equal((await api.request('DELETE', `/api/issues/${issue.id}`, { token: admin.token })).status, 204);
  assert.equal(await IssueSupport.count({ where: { issue_id: issue.id } }), 0);
  assert.equal(await Notification.count({ where: { issue_id: issue.id } }), 0);
});

test('old notifications are cleaned up, recent ones stay', async () => {
  const issue = await report();
  await update(staff, issue.id, { note: 'recent' });
  await update(staff, issue.id, { note: 'old' });
  await Notification.update(
    { created_at: new Date(Date.now() - 91 * 24 * 60 * 60 * 1000) },
    { where: { issue_id: issue.id, body: 'old' }, silent: true }
  );
  assert.equal((await cleanUp()).notifications, 1);
  assert.deepEqual((await Notification.findAll({ where: { issue_id: issue.id } })).map((row) => row.body), ['recent']);
});
