const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('../helpers/server');
const { Issue, IssueSupport, Photo, RepairCheck, User } = require('../../src/models');
const { DOMAIN, addDemo, countReal, isDemo, removeDemo } = require('../../src/services/demo');

// Invented reports for showing CivicFix (npm run demo-data). They must be easy
// to recognise, and must come out again without touching anything real.

let api;
let citizen;
let admin;
let real;

before(async () => {
  api = await startTestServer();
  citizen = await api.createUser('citizen');
  admin = await api.createUser('admin');
  real = await Issue.create({ title: 'A real pothole', description: 'Deep', category: 'pothole', latitude: 12.9716, longitude: 77.5946, user_id: citizen.user.id });
});
after(async () => { await api.close(); });

const add = () => addDemo({ baseUrl: api.baseUrl });
const providers = async () => (await api.request('GET', '/api/auth/providers')).body;
const demoIssues = async () => {
  const people = await User.findAll({ where: {} });
  const ids = people.filter((person) => person.email?.endsWith(DOMAIN)).map((person) => person.id);
  return (await Issue.findAll()).filter((issue) => ids.includes(issue.user_id));
};

test('without demo data nothing says demonstration, and every report counts as real', async () => {
  assert.equal(await isDemo(), false);
  assert.equal((await providers()).demo, false);
  assert.equal(await countReal(), 1);
});

test('demo data fills the list, and the apps can tell that it is there', async () => {
  const { reports } = await add();
  assert.equal((await demoIssues()).length, reports);
  assert.equal(await countReal(), 1);
  assert.equal((await providers()).demo, true);

  const list = await api.request('GET', '/api/issues?limit=100', { token: admin.token });
  assert.equal(list.body.length, reports + 1);
  assert.deepEqual([...new Set(list.body.map((issue) => issue.status))].sort(), ['In Progress', 'Open', 'Resolved']);
});

test('its dates fit together: nothing lies in the future or happens before the report', async () => {
  const soon = Date.now() + 1000;
  for (const issue of await demoIssues()) {
    const detail = (await api.request('GET', `/api/issues/${issue.id}`, { token: admin.token })).body;
    const times = detail.updates.map((update) => new Date(update.created_at).getTime());
    assert.deepEqual(times, [...times].sort((a, b) => a - b), `${issue.title}: updates in order`);
    assert.ok(times.every((time) => time <= soon), `${issue.title}: nothing in the future`);
    if (issue.resolved_at) assert.ok(issue.resolved_at > issue.created_at, `${issue.title}: repaired after the report`);
  }
});

test('every picture it uses can be opened', async () => {
  const urls = new Set((await demoIssues()).flatMap((issue) => [issue.photo_url, issue.resolved_photo_url]).filter(Boolean));
  assert.ok(urls.size > 20);
  for (const url of urls) {
    const res = await fetch(url);
    assert.equal(res.status, 200, url);
    assert.match(res.headers.get('content-type'), /^image\/jpeg/);
    await res.arrayBuffer();
  }
});

test('nobody can sign in as an invented person', async () => {
  const person = (await User.findAll()).find((user) => user.email?.endsWith(DOMAIN));
  assert.equal(person.password, null);
  for (const password of ['', 'password', 'null']) {
    const res = await api.request('POST', '/api/auth/login', { json: { email: person.email, password } });
    assert.ok([400, 401].includes(res.status), String(res.status));
  }
});

test('running it again replaces the reports instead of doubling them', async () => {
  const before = (await demoIssues()).map((issue) => issue.id);
  await add();
  const now = (await demoIssues()).map((issue) => issue.id);
  assert.equal(now.length, before.length);
  assert.ok(!now.some((id) => before.includes(id)));
});

test('removing it leaves real reports and people as they were', async () => {
  // During a demonstration, real people touch invented reports and the other way round.
  const [invented] = await demoIssues();
  const officer = (await User.findAll({ where: { role: 'staff' } })).find((user) => user.email.endsWith(DOMAIN));
  await api.request('POST', `/api/issues/${invented.id}/support`, { token: citizen.token });
  assert.equal((await api.request('PUT', `/api/issues/${real.id}`, { token: admin.token, json: { assigned_to: officer.id } })).status, 200);

  assert.ok((await removeDemo()) > 40);

  assert.equal(await isDemo(), false);
  assert.equal((await providers()).demo, false);
  const left = await Issue.findAll();
  assert.deepEqual(left.map((issue) => issue.title), ['A real pothole']);
  assert.equal(left[0].assigned_to, null);
  assert.equal(await User.count(), 2);
  assert.equal(await Photo.count(), 0);
  assert.equal(await IssueSupport.count(), 0);
  assert.equal(await RepairCheck.count(), 0);
  assert.equal(await removeDemo(), 0);
});
