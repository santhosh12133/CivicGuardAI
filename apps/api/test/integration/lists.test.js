const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('../helpers/server');
const { Issue, IssueUpdate, AuditEntry, User } = require('../../src/models');

// Paging, search, sorting, counts, the map, nearby reports and the CSV export.

const SPOT = { latitude: 12.9716, longitude: 77.5946 };
let api;
let citizen;
let other;
let staff;
let admin;

before(async () => {
  api = await startTestServer();
  citizen = await api.createUser('citizen');
  other = await api.createUser('citizen');
  staff = await api.createUser('staff');
  admin = await api.createUser('admin');
});
after(async () => { await api.close(); });
beforeEach(async () => {
  await IssueUpdate.destroy({ where: {} });
  await Issue.destroy({ where: {} });
});

let minute = 0;
// Straight into the database: these tests are about reading. Each is a minute newer.
const add = (overrides = {}) => {
  minute += 1;
  return Issue.create({
    title: 'Pothole', description: 'Deep', category: 'pothole', user_id: citizen.user.id, address: 'MG Road, Bengaluru',
    ...SPOT, created_at: new Date(Date.UTC(2026, 0, 1) + minute * 60_000), ...overrides,
  });
};
const get = (query, who, path = '') => api.request('GET', `/api/issues${path}?${query}`, { token: who?.token });
const titles = async (query, who) => (await get(query, who)).body.map((issue) => issue.title);

// ---------------- paging ----------------

test('pages follow each other without gaps or repeats, and say how many there are', async () => {
  // Same time for all of them: the order must still be stable.
  const created_at = new Date();
  for (let i = 0; i < 25; i += 1) await add({ title: `Issue ${i}`, created_at });

  const seen = [];
  for (const offset of [0, 10, 20, 30]) {
    const res = await get(`limit=10&offset=${offset}`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-total-count'), '25');
    seen.push(...res.body.map((issue) => issue.id));
  }
  assert.equal(seen.length, 25);
  assert.equal(new Set(seen).size, 25);
});

test('older apps that ask without a limit still get a plain list', async () => {
  await add();
  const res = await get('');
  assert.ok(Array.isArray(res.body));
  assert.equal(res.body.length, 1);
});

test('the browser may read the total', async () => {
  const res = await api.request('GET', '/api/issues?limit=1', { headers: { Origin: 'http://admin.test' } });
  assert.match(res.headers.get('access-control-expose-headers'), /X-Total-Count/);
});

test('bad paging, sorting and search values are refused', async () => {
  for (const query of ['limit=0', 'limit=101', 'limit=ten', 'offset=-1', 'sort=random', `q=${'x'.repeat(101)}`, 'unresolved=yes',
    'q=a&q=b', 'limit=1&limit=2', 'status=Open&status=Resolved', 'sort=newest&sort=oldest', 'priority=high&priority=low']) {
    assert.equal((await get(query)).status, 400, query);
  }
});

// ---------------- search ----------------

test('search finds every word in any order, in the title, description, address or category', async () => {
  await add({ title: 'Broken signal', description: 'Near the bus stop', category: 'traffic_signal', address: 'Residency Road' });
  await add({ title: 'Overflowing drain', description: 'Smells', category: 'drainage', address: 'Church Street' });

  assert.deepEqual(await titles('q=BUS%20signal'), ['Broken signal']);
  assert.deepEqual(await titles('q=church'), ['Overflowing drain']);
  assert.deepEqual(await titles('q=traffic%20signal'), ['Broken signal']);
  assert.deepEqual(await titles('q=signal%20church'), []);
  assert.deepEqual(await titles('q=%20%20'), ['Overflowing drain', 'Broken signal'], 'blank search shows everything');
});

test('search treats % and _ and quotes as ordinary characters', async () => {
  await add({ title: '50% of the road is gone' });
  await add({ title: "O'Brien_lane light" });
  assert.deepEqual(await titles('q=50%25'), ['50% of the road is gone']);
  assert.deepEqual(await titles('q=%25'), ['50% of the road is gone']);
  assert.deepEqual(await titles("q=o'brien_lane"), ["O'Brien_lane light"]);
  assert.deepEqual(await titles("q='%20OR%201=1--"), []);
});

test('only staff can search by the name of the person who reported', async () => {
  await add();
  const name = encodeURIComponent(citizen.user.name);
  assert.equal((await titles(`q=${name}`, staff)).length, 1);
  assert.equal((await titles(`q=${name}`, other)).length, 0);
  assert.equal((await titles(`q=${name}`)).length, 0);
  // The totals must not give it away either.
  assert.equal((await get(`q=${name}&limit=5`)).headers.get('x-total-count'), '0');
  assert.equal((await get(`q=${name}&limit=5`, staff)).headers.get('x-total-count'), '1');
  assert.equal((await get(`q=${name}`, undefined, '/counts')).body.total, 0);
  assert.equal((await get(`q=${name}`, undefined, '/map')).body.length, 0);
});

// ---------------- sorting ----------------

test('sorting: newest, oldest, most supported; priority and due date for staff', async () => {
  await add({ title: 'A', support_count: 2, priority: 'low', due_date: '2026-03-01' });
  await add({ title: 'B', support_count: 9, priority: 'urgent' });
  await add({ title: 'C', support_count: 0, priority: 'high', due_date: '2026-02-01' });
  assert.deepEqual(await titles('sort=newest'), ['C', 'B', 'A']);
  assert.deepEqual(await titles('sort=oldest'), ['A', 'B', 'C']);
  assert.deepEqual(await titles('sort=supported'), ['B', 'A', 'C']);
  assert.deepEqual(await titles('sort=priority&limit=10', staff), ['B', 'C', 'A']);
  assert.deepEqual(await titles('sort=due&limit=10', staff), ['C', 'A', 'B']);
  for (const sort of ['priority', 'due']) assert.equal((await get(`sort=${sort}`, citizen)).status, 403);
});

// ---------------- counts and map ----------------

test('counts per status follow the same filters as the list', async () => {
  await add();
  await add({ status: 'Resolved' });
  await add({ category: 'garbage', user_id: other.user.id });
  assert.deepEqual((await get('', undefined, '/counts')).body, { total: 3, byStatus: { Open: 2, 'In Progress': 0, Resolved: 1 } });
  assert.equal((await get('mine=true', other, '/counts')).body.total, 1);
  assert.equal((await get('category=pothole', undefined, '/counts')).body.total, 2);
  assert.equal((await get('unresolved=true', staff, '/counts')).body.total, 2);
  assert.equal((await get('mine=true', undefined, '/counts')).status, 401);
});

test('the map gets only what a dot needs, and priorities only for staff', async () => {
  await add({ priority: 'urgent' });
  const [dot] = (await get('', undefined, '/map')).body;
  assert.deepEqual(Object.keys(dot).sort(), ['address', 'category', 'id', 'latitude', 'longitude', 'status', 'title']);
  assert.equal(dot.latitude, SPOT.latitude);
  assert.equal((await get('unresolved=true', staff, '/map')).body[0].priority, 'urgent');
});

// ---------------- nearby ----------------

test('nearby: unresolved reports within the radius, nearest first, without private fields', async () => {
  const north = (metres) => ({ latitude: SPOT.latitude + metres / 111_320 });
  await add({ title: '80 m', ...north(80) });
  await add({ title: '10 m', ...north(10) });
  await add({ title: '120 m', ...north(120) });
  await add({ title: 'Fixed', status: 'Resolved' });
  await add({ title: 'Light', category: 'streetlight', ...north(5) });

  const at = `latitude=${SPOT.latitude}&longitude=${SPOT.longitude}`;
  const res = await get(at, other, '/nearby');
  assert.deepEqual(res.body.map((issue) => issue.title), ['Light', '10 m', '80 m']);
  assert.ok(Math.abs(res.body[1].distance_m - 10) <= 1);
  assert.equal(res.body[0].supported_by_me, false);
  assert.equal(res.body[0].reporter, undefined);
  assert.deepEqual((await get(`${at}&category=pothole&radius=200`, undefined, '/nearby')).body.map((i) => i.title), ['10 m', '80 m', '120 m']);
  for (const bad of ['latitude=91&longitude=1', 'latitude=12', `${at}&radius=5000`]) {
    assert.equal((await get(bad, undefined, '/nearby')).status, 400, bad);
  }
});

// ---------------- export ----------------

const parseCsv = (text) => text.replace(/^\uFEFF/, '').trimEnd().split('\r\n');

test('staff export the filtered list; the public and citizens cannot', async () => {
  await add({
    title: 'Fixed "quickly", see note', status: 'Resolved', description: '=1+1', resolved_at: new Date('2026-02-03T04:05:06Z'),
    responsible_type: 'contractor', responsible_name: 'Roadworks & Sons', liable_until: '2027-02-03',
  });
  await add({ title: 'ರಸ್ತೆ ಗುಂಡಿ', assigned_to: staff.user.id });
  await add({ title: 'Garbage', category: 'garbage' });

  const res = await get('category=pothole', staff, '/export.csv');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/csv/);
  assert.match(res.headers.get('content-disposition'), /attachment; filename="civicfix-issues-\d{4}-\d\d-\d\d\.csv"/);
  const lines = parseCsv(res.body);
  assert.equal(lines.length, 3);
  assert.match(lines[0], /^Report ID,Title,Description,Category,Status/);
  assert.match(lines[1], /ರಸ್ತೆ ಗುಂಡಿ/);
  assert.match(lines[1], new RegExp(staff.user.name));
  assert.match(lines[2], /"Fixed ""quickly"", see note",'=1\+1,Pothole,Resolved/);
  assert.match(lines[2], /2026-02-03T04:05:06.000Z,Roadworks & Sons,2027-02-03$/);
  assert.ok(!res.body.includes(citizen.email) && !res.body.includes(citizen.user.name), 'no reporter in the file');

  assert.equal((await get('', citizen, '/export.csv')).status, 403);
  assert.equal((await get('', undefined, '/export.csv')).status, 401);
});

test('an export longer than one batch has every issue once', async () => {
  const created_at = new Date();
  await Issue.bulkCreate(Array.from({ length: 1203 }, (_, i) => ({
    title: `Bulk ${i}`, description: 'x', ...SPOT, created_at: i % 3 ? created_at : new Date(created_at.getTime() - i),
  })));
  const res = await get('', admin, '/export.csv');
  const ids = parseCsv(res.body).slice(1).map((line) => line.split(',')[0]);
  assert.equal(ids.length, 1203);
  assert.equal(new Set(ids).size, 1203);
  const entry = await AuditEntry.findOne({ where: { action: 'issues.exported' }, order: [['created_at', 'DESC']] });
  assert.equal(entry.actor_id, admin.user.id);
  assert.equal(entry.details.rows, 1203);
});

// ---------------- report number ----------------

test('search finds a report by the number people quote', async () => {
  const wanted = await add({ title: 'Wanted' });
  await add({ title: 'Other' });
  const number = wanted.id.slice(0, 8);
  for (const typed of [`CF-${number.toUpperCase()}`, `cf-${number}`, number, ` CF-${number} `]) {
    assert.deepEqual(await titles(`q=${encodeURIComponent(typed)}`, staff), ['Wanted'], typed);
  }
  assert.deepEqual(await titles('q=CF-', staff), []);
  assert.deepEqual(await titles(`q=CF-${number.slice(0, 4)}`, staff), []);
});
